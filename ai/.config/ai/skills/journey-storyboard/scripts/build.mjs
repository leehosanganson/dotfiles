#!/usr/bin/env node
// Build a single-file storyboard page from journeys.json.
// Usage: node build.mjs <journeys.json> <out.html>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: node build.mjs <journeys.json> <out.html>");
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const template = readFileSync(join(here, "../assets/storyboard-template.html"), "utf8");
const base = dirname(resolve(input));
const data = JSON.parse(readFileSync(input, "utf8"));
const warnings = [];
const errors = [];
const mime = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };
const states = new Set(["happy", "first-run", "empty", "loading", "error", "returning", "edge"]);

if (!data.app) errors.push("missing top-level \"app\"");
if (!Array.isArray(data.journeys) || !data.journeys.length) errors.push("\"journeys\" must be a non-empty array");
const personaIds = new Set((data.personas || []).map((p) => p.id));
const journeyIds = new Set();
let frames = 0;
let assumed = 0;

for (const j of data.journeys || []) {
  const where = `journey "${j.id ?? "?"}"`;
  if (!j.id || !j.title) errors.push(`${where}: needs "id" and "title"`);
  if (journeyIds.has(j.id)) errors.push(`${where}: duplicate id`);
  journeyIds.add(j.id);
  if (j.persona && !personaIds.has(j.persona)) warnings.push(`${where}: persona "${j.persona}" is not in "personas"`);
  if (!Array.isArray(j.frames) || !j.frames.length) { errors.push(`${where}: needs at least one frame`); continue; }
  const frameIds = new Set();
  j.frames.forEach((f, i) => {
    const at = `${j.id}/${f.id ?? i}`;
    frames++;
    if (!f.id || !f.title || !f.caption) errors.push(`${at}: needs "id", "title" and "caption"`);
    if (frameIds.has(f.id)) errors.push(`${at}: duplicate frame id`);
    frameIds.add(f.id);
    if (f.state && !states.has(f.state)) warnings.push(`${at}: unknown state "${f.state}"`);
    if (!f.action && i < j.frames.length - 1) warnings.push(`${at}: no "action" leading to the next frame`);
    if (f.assumed) assumed++;
    if (!f.image) {
      if (!f.assumed) warnings.push(`${at}: no image; mark it "assumed": true or add a screenshot`);
      return;
    }
    if (/^(data:|https?:)/.test(f.image)) return;
    const file = resolve(base, f.image);
    if (!existsSync(file)) {
      warnings.push(`${at}: image not found: ${f.image}`);
      f.missing = true;
      return;
    }
    const type = mime[extname(file).toLowerCase()];
    if (!type) { warnings.push(`${at}: unsupported image type: ${f.image}`); f.missing = true; return; }
    f.image = `data:${type};base64,${readFileSync(file).toString("base64")}`;
  });
}

if (errors.length) {
  for (const e of errors) console.error("error:", e);
  process.exit(1);
}

const json = JSON.stringify(data).replace(/</g, "\\u003c");
const title = String(data.app).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]) + " journeys";
const html = template.replace("__TITLE__", () => title).replace("__DATA__", () => json);
writeFileSync(output, html);

const mb = Buffer.byteLength(html) / 1024 / 1024;
if (mb > 12) warnings.push(`page is ${mb.toFixed(1)} MB; shrink screenshots or capture fewer states (many hosts cap single pages near 16 MB)`);
for (const w of warnings) console.warn("warning:", w);
console.log(`wrote ${output}: ${data.journeys.length} journeys, ${frames} frames (${assumed} assumed), ${mb.toFixed(2)} MB`);
