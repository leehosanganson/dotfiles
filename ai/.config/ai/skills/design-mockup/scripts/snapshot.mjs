#!/usr/bin/env node
// snapshot.mjs <address> <out.html> [width]x[height]
// Or, for a page that needs a sign-in or some steps first: import { snapshot } from this file in a Playwright script.
// Needs Playwright in the folder it is started from, or PLAYWRIGHT_DIR.
//
// snapshot(page) returns the page a browser shows now as one self-contained HTML file that a design tool can import.
// It works with any web app, because it asks the browser which styles apply instead of reading the app's source.
//
// A design tool does not know the size of the window or of a container, a native checkbox, or a CSS mask. So the rules
// of @media, @supports and @container are kept only where they apply now, viewport units become pixels, and those parts
// become small pictures.
import { realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function snapshot(page) {
  const view = page.viewportSize();
  await page.evaluate(() => {
    window.__marks = [];
    let count = 0;
    const flat = (rules, name) => [...rules].flatMap((rule) => {
      if (rule instanceof CSSMediaRule) return matchMedia(rule.conditionText).matches ? flat(rule.cssRules, name) : [];
      if (rule instanceof CSSSupportsRule) return CSS.supports(rule.conditionText) ? flat(rule.cssRules, name) : [];
      if (window.CSSLayerBlockRule && rule instanceof CSSLayerBlockRule) return flat(rule.cssRules, name);
      if (window.CSSContainerRule && rule instanceof CSSContainerRule) return flat(rule.cssRules, true);
      if (!(rule instanceof CSSStyleRule)) return rule instanceof CSSKeyframesRule ? [] : [rule.cssText];
      if (!name) return [rule.cssText];
      // Only the browser knows whether a container rule applies, so each one sets a property that is read back.
      const probe = '--in-container-' + count++;
      try { CSS.registerProperty({ name: probe, syntax: '*', inherits: false }); } catch { /* registered before */ }
      const text = rule.cssText;
      rule.style.setProperty(probe, '1');
      let on = [];
      try { on = [...document.querySelectorAll(rule.selectorText)].filter((node) => getComputedStyle(node).getPropertyValue(probe)); } catch { /* a pseudo-element */ }
      rule.style.removeProperty(probe);
      if (!on.length) return [];
      on.forEach((node) => node.setAttribute('data-' + probe.slice(2), ''));
      window.__marks.push('data-' + probe.slice(2));
      const mark = '[data-' + probe.slice(2) + ']';
      return [text.replace(rule.selectorText, `:is(${rule.selectorText})${mark}`)];
    });
    const sheets = [...document.styleSheets, ...document.adoptedStyleSheets];
    window.__css = sheets.flatMap((sheet) => { try { return flat(sheet.cssRules, false); } catch { return []; } }).join('\n');
    document.querySelectorAll('input').forEach((box) => {
      if (box.type !== 'checkbox' && box.type !== 'radio') return;
      box.setAttribute('data-picture', box.checked ? 'on' : 'off');
    });
    // A shape cut from a ::before or ::after becomes a real element first, so that it can be photographed as well.
    window.__added = [];
    const quiet = new CSSStyleSheet();
    quiet.replaceSync('[data-cut-before]::before,[data-cut-after]::after{display:none!important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, quiet];
    document.querySelectorAll('body *').forEach((node) => ['before', 'after'].forEach((side) => {
      const style = getComputedStyle(node, '::' + side);
      const cut = style.clipPath !== 'none' || (style.maskImage && style.maskImage !== 'none');
      if (style.content === 'none' || !cut || !node.getClientRects().length) return;
      const span = document.createElement('span');
      for (const property of style) span.style.setProperty(property, style.getPropertyValue(property));
      node[side === 'before' ? 'prepend' : 'append'](span);
      node.setAttribute('data-cut-' + side, '');
      window.__added.push([span, node, 'data-cut-' + side]);
    }));
    document.querySelectorAll('body *').forEach((node) => {
      const style = getComputedStyle(node);
      const mask = style.maskImage || style.webkitMaskImage;
      if (((mask && mask !== 'none') || style.clipPath !== 'none') && node.getBoundingClientRect().width > 4 && node.getClientRects().length && node.offsetWidth < 200) node.setAttribute('data-picture', 'mask');
    });
  });
  const pictures = [];
  for (const part of await page.locator('[data-picture]').all()) {
    const box = await part.boundingBox();
    pictures.push(box && box.width && await part.screenshot({ scale: 'device', timeout: 5000 }).then((data) => ({ width: box.width, height: box.height, data: data.toString('base64') }), () => null));
  }
  return page.evaluate(({ view, pictures }) => {
    const root = document.documentElement.cloneNode(true);
    root.querySelectorAll('[data-picture]').forEach((node, index) => {
      const picture = pictures[index];
      if (!picture) return;
      const image = document.createElement('img');
      image.src = 'data:image/png;base64,' + picture.data;
      image.className = 'picture';
      image.setAttribute('style', `width:${picture.width}px;height:${picture.height}px;flex-shrink:0;display:block`);
      node.replaceWith(image);
    });
    const live = document.querySelectorAll('input,textarea');
    root.querySelectorAll('script,link,style,noscript,template').forEach((node) => node.remove());
    live.forEach((field) => { if (field.id) root.querySelector('#' + CSS.escape(field.id))?.setAttribute('value', field.value); });
    const css = (window.__css + '\n[data-cut-before]::before,[data-cut-after]::after{display:none!important}').replace(/(-?[\d.]+)[dsl]?v([hw])\b/g, (_, size, side) => (size / 100) * (side === 'h' ? view.height : view.width) + 'px');
    window.__marks.forEach((mark) => document.querySelectorAll(`[${mark}]`).forEach((node) => node.removeAttribute(mark)));
    document.querySelectorAll('[data-picture]').forEach((node) => node.removeAttribute('data-picture'));
    window.__added.forEach(([span, node, mark]) => { span.remove(); node.removeAttribute(mark); });
    const size = `html,body{width:${view.width}px;height:${view.height}px;margin:0;overflow:hidden}`;
    return `<!doctype html>${root.outerHTML.replace('</head>', () => `<style>${css}\n${size}</style></head>`)}`;
  }, { view, pictures });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [address, out, size = '1180x820'] = process.argv.slice(2);
  if (!address || !out) { console.error('usage: snapshot.mjs <address> <out.html> [width]x[height]'); process.exit(2); }
  const [width, height] = size.split('x').map(Number);
  const load = createRequire(join(resolve(process.env.PLAYWRIGHT_DIR ?? '.'), 'package.json'));
  const { chromium } = (() => { try { return load('playwright'); } catch { return load('@playwright/test'); } })();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    await page.goto(address, { waitUntil: 'networkidle' });
    writeFileSync(out, await snapshot(page));
    console.log(out);
  } finally { await browser.close(); }
}
