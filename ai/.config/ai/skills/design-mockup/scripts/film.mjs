#!/usr/bin/env node
// film.mjs <film.json> <out folder>
// Makes a short film from the states in a design file: one top-level frame per state, made by copying the frame of the
// state before, so that the same layer has the same place in the layer tree. Layers that differ move from one state to
// the next, and a pointer shows what the person presses.
//
// film.json: { "file": "x.fig", "name": "folding", "fps": 25, "touch": false,
//   "fonts": { "Inter": "fonts/Inter.woff2" },                    font files the design uses, when they are not installed
//   "steps": [
//   { "frame": "1 Both open", "hold": 1.2, "press": [26, 751] },   where the pointer presses at the end of the hold
//   { "frame": "2 Folded", "hold": 1.2, "move": 0.32 } ] }          "move" is the time of the change into this state
// Needs on PATH: openpencil, ffmpeg. Needs Playwright in the folder it is started from, or PLAYWRIGHT_DIR.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const [plan, out = '.'] = process.argv.slice(2);
if (!plan) { console.error('usage: film.mjs <film.json> <out folder>'); process.exit(2); }
const film = JSON.parse(readFileSync(plan, 'utf8'));
const file = resolve(dirname(plan), film.file), fps = film.fps ?? 25, scale = film.scale ?? 1;
const load = createRequire(join(resolve(process.env.PLAYWRIGHT_DIR ?? '.'), 'package.json'));
const { chromium } = (() => { try { return load('playwright'); } catch { return load('@playwright/test'); } })();
const pencil = (...args) => execFileSync('openpencil', args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });
const fonts = Object.entries(film.fonts ?? {}).map(([family, path]) => `@font-face{font-family:'${family}';font-weight:100 900;src:url(data:font/woff2;base64,${readFileSync(resolve(dirname(plan), path)).toString('base64')})}`).join('');
const work = mkdtempSync(join(tmpdir(), 'film-'));

// Every layer gets a key from its place in the tree, so that the copies of one layer find each other.
const layers = JSON.parse(pencil('eval', file, '--json', '-c', `
  const list = figma.currentPage.children.map((frame) => { const keys = {}; const walk = (node, key) => { keys[node.id] = key; (node.children || []).forEach((child, i) => walk(child, key + '-' + i)); }; walk(frame, 'l'); return { name: frame.name, id: frame.id, width: frame.width, height: frame.height, keys }; });
  JSON.stringify(list)`));
const frames = typeof layers === 'string' ? JSON.parse(layers) : layers;
const states = film.steps.map((step) => {
  const frame = frames.find(({ name }) => name === step.frame);
  if (!frame) throw new Error(`no top-level frame "${step.frame}"; there are: ${frames.map(({ name }) => name).join(', ')}`);
  const html = join(work, frame.id.replace(/\W/g, '_') + '.html');
  pencil('export', file, '--node', frame.id, '-f', 'html', '--html', 'standalone', '-o', html);
  const text = readFileSync(html, 'utf8');
  return { frame, css: [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n'), body: text.replace(/^[\s\S]*?<body[^>]*>/, '').replace(/<\/body>[\s\S]*$/, '') };
});
const { width, height } = states[0].frame;

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
try {
  const page = await browser.newPage({ viewport: { width: Math.round(width), height: Math.round(height) }, deviceScaleFactor: scale });
  await page.setContent(`<!doctype html><style>${fonts}
    body{margin:0;overflow:hidden}#stage{position:relative;width:${width}px;height:${height}px;overflow:hidden}
    #pointer{position:fixed;left:0;top:0;z-index:9;pointer-events:none;view-transition-name:pointer}
    #pointer i{position:absolute;left:-16px;top:-16px;width:32px;height:32px;border-radius:50%;background:#3956c455;opacity:0}
    ::view-transition-group(*){animation-timing-function:cubic-bezier(.2,.8,.2,1)}
    ::view-transition-old(*),::view-transition-new(*){height:100%;object-fit:none;object-position:0 0}
    ::view-transition-old(.stretch),::view-transition-new(.stretch){width:100%;object-fit:fill}
    ::view-transition-group(pointer){z-index:9}</style><style id="state"></style><div id="stage"></div>
    <div id="pointer"><i></i>${film.touch ? '' : '<svg width="20" height="24" viewBox="0 0 20 24" style="position:absolute;left:-2px;top:-1px"><path d="M2 1.5v17l4.6-4.2 3 7 3.2-1.4-3-6.8h6.2z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>'}</div>`);
  await page.evaluate(() => {
    window.show = (state) => {
      document.querySelector('#state').textContent = state.css;
      document.querySelector('#stage').innerHTML = state.body;
      window.keys = new Map([...document.querySelectorAll('[data-open-pencil-node-id]')].map((node) => [state.frame.keys[node.dataset.openPencilNodeId], node]).filter(([key]) => key));
    };
    const box = (node) => { const r = node.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n)); };
    const look = (node) => { const s = getComputedStyle(node); return s.opacity + s.backgroundColor + (node.checkVisibility({ opacityProperty: true }) ? '' : 'x'); };
    // A layer moves on its own when it does something else than the frame around it. Then nothing is shown twice.
    window.names = (from, to) => {
      const read = (state) => { window.show(state); return new Map([...window.keys].map(([key, node]) => [key, { box: box(node), look: look(node), text: node.childElementCount === 0 }])); };
      const before = read(from), after = read(to);
      const shift = (key) => { const a = before.get(key), b = after.get(key); return !a || !b ? 'new' : [...b.box.map((n, i) => n - a.box[i]), a.look === b.look].join(); };
      const sized = (key) => { const a = before.get(key), b = after.get(key); return !!a && !!b && (a.box[2] !== b.box[2] || a.box[3] !== b.box[3]); };
      const tiny = (key) => [before.get(key), after.get(key)].some((layer) => layer && (layer.box[2] <= 2 || layer.box[3] <= 2));
      const names = [];
      for (const key of new Set([...before.keys(), ...after.keys()])) {
        const up = key.slice(0, key.lastIndexOf('-'));
        if (key === 'l') continue;
        let hidden = false;
        for (let over = up; over && over !== 'l'; over = over.slice(0, over.lastIndexOf('-'))) hidden ||= tiny(over);
        if (!hidden && (sized(up) || shift(key) !== shift(up))) names.push([key, sized(key) && !(before.get(key).text)]);
      }
      return names;
    };
    window.mark = (names) => names.forEach(([key, stretch]) => { const node = window.keys.get(key); if (node && node.checkVisibility({ opacityProperty: true })) { node.style.viewTransitionName = key; node.style.viewTransitionClass = stretch ? 'stretch' : ''; } });
  });
  let count = 0, at = film.steps.find(({ press }) => press)?.press ?? [width / 2, height / 2];
  at = [Math.min(width - 60, at[0] + 180), Math.max(60, at[1] - 140)];
  const shot = () => page.screenshot({ path: join(work, String(count++).padStart(5, '0') + '.png') });
  const point = (x, y, ring = 0) => page.evaluate(([x, y, ring]) => { const p = document.querySelector('#pointer'); p.style.transform = `translate(${x}px,${y}px)`; const i = p.querySelector('i'); i.style.opacity = ring; i.style.scale = 0.5 + ring / 2; }, [x, y, ring]);
  for (const [index, step] of film.steps.entries()) {
    const state = states[index];
    if (index) {
      const names = await page.evaluate(([a, b]) => { const names = window.names(a, b); window.show(a); window.mark(names); return names; }, [states[index - 1], state]);
      const time = (step.move ?? 0.32) * 1000;
      await page.evaluate(async ([to, names, time]) => {
        const change = document.startViewTransition(() => { window.show(to); window.mark(names); });
        await change.ready;
        window.moving = document.getAnimations().filter((a) => a.effect?.pseudoElement?.startsWith('::view-transition'));
        window.moving.forEach((a) => { a.pause(); a.effect.updateTiming({ duration: time }); });
        window.change = change;
      }, [state, names, time]);
      const last = Math.round(time / 1000 * fps);
      for (let i = 1; i < last; i++) { await page.evaluate((t) => window.moving.forEach((a) => { a.currentTime = t; }), i * time / last); await shot(); }
      await page.evaluate(async () => { window.moving.forEach((a) => a.finish()); window.change.skipTransition(); await window.change.finished; document.querySelectorAll('#stage *').forEach((n) => { n.style.viewTransitionName = ''; }); });
    } else await page.evaluate((s) => window.show(s), state);
    await page.evaluate(() => Promise.all([...document.fonts].map((font) => font.load())));
    const total = Math.round((step.hold ?? 1) * fps), press = step.press, travel = Math.min(total - 5, Math.round(0.6 * fps));
    for (let i = 1; i <= total; i++) {
      let [x, y] = at, ring = 0;
      if (press) {
        const go = Math.min(1, Math.max(0, (i - (total - 5 - travel)) / travel)), ease = go * go * (3 - 2 * go);
        x += (press[0] - x) * ease; y += (press[1] - y) * ease; ring = i > total - 5 ? (i - total + 5) / 5 : 0;
      } else if (i === 1) ring = 0;
      await point(x, y, ring); await shot();
    }
    if (press) at = press;
    await point(...at, 0);
  }
  mkdirSync(out, { recursive: true });
  const target = join(resolve(out), film.name ?? 'film'), input = ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', join(work, '%05d.png')];
  execFileSync('ffmpeg', [...input, '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', target + '.mp4'], { stdio: 'inherit' });
  execFileSync('ffmpeg', [...input, '-c:v', 'libwebp_anim', '-quality', '82', '-loop', '0', target + '.webp'], { stdio: 'inherit' });
  console.log(`${count} pictures, ${(count / fps).toFixed(1)} s: ${target}.mp4, ${target}.webp`);
} finally { await browser.close(); rmSync(work, { recursive: true, force: true }); }
