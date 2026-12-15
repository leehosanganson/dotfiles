#!/usr/bin/env node
// Fill a Medium draft in a real Chrome window; the user only signs in.
//
// Usage: node medium_browser.mjs <post.json> [--shots DIR] [--login-timeout SEC]
// <post.json> comes from: medium_draft.py <note> --json <post.json>
//
// Opens Chrome with a dedicated profile (the sign-in is remembered), goes to
// Medium's sign-in page with a redirect to the new-story editor, waits for the
// user to sign in, pastes the post, inserts each image at its marker, adds
// captions, and waits for Medium to save. It never clicks Publish.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PW_VERSION = '1.65.2';
const DATA = join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'medium-publish');
const PROFILE = join(DATA, 'chrome-profile');
const PW_DIR = join(DATA, 'node');
const LOGIN_URL = 'https://medium.com/m/signin?redirect=https%3A%2F%2Fmedium.com%2Fnew-story';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const postFile = args.find((a, i) => !a.startsWith('--') && !['--shots', '--login-timeout'].includes(args[i - 1]));
if (!postFile) { console.error('usage: node medium_browser.mjs <post.json> [--shots DIR] [--login-timeout SEC]'); process.exit(2); }
const post = JSON.parse(readFileSync(postFile, 'utf8'));
const shotsDir = opt('--shots');
const loginTimeout = Number(opt('--login-timeout', 600)) * 1000;

if (!existsSync(join(PW_DIR, 'node_modules/playwright-core'))) {
  console.log(`installing playwright-core@${PW_VERSION} into ${PW_DIR} (first run only)`);
  mkdirSync(PW_DIR, { recursive: true });
  execFileSync('npm', ['install', '--silent', '--no-audit', '--no-fund', '--prefix', PW_DIR, `playwright-core@${PW_VERSION}`], { stdio: 'inherit' });
}
const { chromium } = createRequire(join(PW_DIR, 'package.json'))('playwright-core');

const which = (cmd) => { try { return execFileSync('which', [cmd], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; } };
const chrome = ['google-chrome-stable', 'google-chrome', 'chromium'].map(which).find(Boolean);
if (!chrome) { console.error('no Chrome or Chromium found'); process.exit(1); }

mkdirSync(PROFILE, { recursive: true });
const ctx = await chromium.launchPersistentContext(PROFILE, {
  headless: false, executablePath: chrome, viewport: null,
  ignoreDefaultArgs: ['--enable-automation'], args: ['--disable-blink-features=AutomationControlled'],
});
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://medium.com' });
let page = ctx.pages()[0] || await ctx.newPage();
let closed = false;
ctx.on('close', () => { closed = true; });
let shotN = 0;
const shot = async (name) => {
  if (!shotsDir) return;
  mkdirSync(shotsDir, { recursive: true });
  await page.screenshot({ path: join(shotsDir, `${++shotN}-${name}.png`) }).catch(() => {});
};

const writeClipboard = (mime, payload) => page.evaluate(async ([mime, payload]) => {
  const items = {};
  if (mime === 'text/html') {
    items['text/html'] = new Blob([payload], { type: 'text/html' });
    const d = document.createElement('div'); d.innerHTML = payload;
    items['text/plain'] = new Blob([d.innerText], { type: 'text/plain' });
  } else {
    items[mime] = new Blob([Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))], { type: mime });
  }
  await navigator.clipboard.write([new ClipboardItem(items)]);
}, [mime, payload]);

const selectParagraph = (text) => page.evaluate((text) => {
  const el = [...document.querySelectorAll('[contenteditable="true"] p, [contenteditable="true"] h3, [contenteditable="true"] h4')]
    .find((p) => p.textContent.trim() === text);
  if (!el) return false;
  el.scrollIntoView({ block: 'center' });
  const r = document.createRange(); r.selectNodeContents(el);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  return true;
}, text);

const paste = () => page.keyboard.press('Control+V');

try {
  await page.goto(LOGIN_URL);
  console.log('Sign in to Medium in the Chrome window. Waiting...');
  const editorUrl = /medium\.com\/(new-story|p\/[^/]+\/edit)/;
  const deadline = Date.now() + loginTimeout;
  for (;;) {
    if (closed || ctx.pages().length === 0) throw new Error('the Chrome window was closed before sign-in finished');
    const hit = ctx.pages().find((p) => editorUrl.test(p.url()));
    if (hit) { page = hit; await page.bringToFront(); break; }
    if (Date.now() > deadline) throw new Error('timed out waiting for sign-in');
    await sleep(1000);
  }
  const editor = page.locator('[contenteditable="true"]').first();
  await editor.waitFor({ timeout: 60000 });
  await sleep(2000);
  console.log('Signed in; filling the draft.');
  await shot('editor');

  await editor.click();
  await writeClipboard('text/html', post.html);
  await paste();
  await sleep(3000);
  await shot('pasted');

  for (const [n, img] of post.images.entries()) {
    const name = img.path.split('/').pop();
    if (!img.path.toLowerCase().endsWith('.png')) { console.error(`${name}: only PNG can be pasted; insert it by hand at ${img.marker}`); continue; }
    if (!(await selectParagraph(img.marker))) { console.error(`${name}: marker not found; insert it by hand`); continue; }
    await page.keyboard.press('Backspace');
    const before = await page.locator('figure img').count();
    await writeClipboard('image/png', readFileSync(img.path).toString('base64'));
    await paste();
    await page.waitForFunction((b) => document.querySelectorAll('figure img').length > b, before, { timeout: 60000 });
    await sleep(3000);
    if (img.caption) {
      const cap = page.locator('figure figcaption').nth(before);
      if (await cap.count()) { await cap.click(); await page.keyboard.type(img.caption); }
      else console.error(`${name}: no caption field found; add the caption by hand: ${img.caption}`);
    }
    console.log(`inserted ${name}${img.alt ? ' (alt text to add in Medium: ' + img.alt + ')' : ''}`);
  }
  await shot('images');

  let saved = false;
  for (let i = 0; i < 60 && !saved; i++) { saved = (await page.getByText(/^Saved$/).count()) > 0; if (!saved) await sleep(1000); }
  await shot('saved');
  console.log(`draft ${saved ? 'saved' : 'NOT confirmed saved'}: ${page.url()}`);
  if (post.tags?.length) console.log(`tags to add when you publish: ${post.tags.join(', ')}`);
  console.log('Nothing was published. Close the Chrome window when you are done.');
  await new Promise((r) => ctx.on('close', r));
} catch (e) {
  await shot('error');
  console.error(`stopped: ${e.message.split('\n')[0]}`);
  if (!closed && ctx.pages().length) {
    console.error('The Chrome window stays open so you can finish by hand. Close it when done.');
    await new Promise((r) => ctx.on('close', r));
  }
  process.exitCode = 1;
} finally {
  await ctx.close().catch(() => {});
}
