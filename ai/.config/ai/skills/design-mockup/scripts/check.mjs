#!/usr/bin/env node
// Checks a design file against the product, and gives a builder its exact values.
//   check.mjs feature.fig --tokens app.css [--new "#aabbcc,20px"] [--values frame-name] [--sizes frame-name --parts "Card,Title"]
// Exit code 1: the drawing uses no shared parts, or a color or text size that the product does not name.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: options, positionals: [file] } = parseArgs({
  allowPositionals: true,
  options: { tokens: { type: 'string', multiple: true }, new: { type: 'string', default: '' }, values: { type: 'string' }, sizes: { type: 'string' }, parts: { type: 'string' } },
});
if (!file || !options.tokens || !options.sizes !== !options.parts) {
  console.error('Use: check.mjs <file.fig> --tokens <file.css> [--new "#aabbcc,20px"] [--values <frame name>] [--sizes <frame name> --parts "<layer name or text>,..."]');
  process.exit(2);
}

// Every custom property with a color, and every text size, by value.
const names = new Map();
const add = (value, name) => names.set(value, [...new Set([...(names.get(value) ?? []), name])]);
const long = hex => (hex.length === 4 ? '#' + [...hex.slice(1)].map(c => c + c).join('') : hex).toLowerCase();
for (const path of options.tokens) {
  for (const [, name, value] of readFileSync(path, 'utf8').matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) {
    const colors = value.trim().match(/^(?:light-dark\(\s*)?(#[\da-f]{3,6})(?:\s*,\s*(#[\da-f]{3,6})\s*\))?$/i);
    if (colors) for (const color of colors.slice(1)) if (color) add(long(color), name);
    const size = value.match(/^(?:[\d.]+\s+)?([\d.]+)(rem|px)(?:\/|\s*$)/);
    if (size && /text|type|font|meta/.test(name)) add(`${+(size[1] * (size[2] === 'rem' ? 16 : 1)).toFixed(2)}px`, name);
  }
}

const read = `
const paint = list => { const p = Array.isArray(list) && list.find(p => p.type === 'SOLID' && p.visible !== false);
  return p ? '#' + ['r', 'g', 'b'].map(k => Math.round(p.color[k] * 255).toString(16).padStart(2, '0')).join('') : undefined; };
const out = [];
const walk = (node, frame, x, y, depth) => {
  if (node.visible === false || node.opacity === 0) return;
  const here = { frame, depth, type: node.type, name: node.name, x: Math.round(x), y: Math.round(y), w: Math.round(node.width), h: Math.round(node.height),
    fill: paint(node.fills), line: paint(node.strokes), radius: node.cornerRadius || undefined,
    layout: node.layoutMode && node.layoutMode !== 'NONE' ? node.layoutMode.toLowerCase() + ' gap ' + node.itemSpacing : undefined,
    inside: node.layoutMode && node.layoutMode !== 'NONE' ? [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft].join(' ') + ', gap ' + node.itemSpacing : undefined };
  if (node.type === 'TEXT') Object.assign(here, { text: node.characters.slice(0, 60), size: node.fontSize + 'px', weight: node.fontName?.style });
  out.push(here);
  if (node.type !== 'INSTANCE') for (const child of node.children ?? []) walk(child, frame, x + child.x, y + child.y, depth + 1);
};
for (const page of figma.root.children) for (const frame of page.children) if (frame.type !== 'COMPONENT') walk(frame, frame.name, 0, 0, 0);
JSON.stringify(out)`;
let layers = JSON.parse(execFileSync('openpencil', ['eval', file, '--json', '--stdin'], { input: read, encoding: 'utf8', maxBuffer: 2 ** 28 }));
if (typeof layers === 'string') layers = JSON.parse(layers);

const label = value => value && (names.has(value) ? `${names.get(value).join(' or ')} (${value})` : `${value} NOT NAMED`);
if (options.values || options.sizes) {
  const wanted = layers.filter(layer => layer.frame === (options.values ?? options.sizes));
  if (!wanted.length) {
    console.error(`No frame "${options.values ?? options.sizes}". Frames: ${[...new Set(layers.map(layer => layer.frame))].join(', ')}`);
    process.exit(2);
  }
  if (options.sizes) {
    const rows = options.parts.split(',').map(name => name.trim()).map(name => {
      const layer = wanted.find(layer => layer.name === name || layer.text === name);
      if (!layer) {
        console.error(`No part "${name}" in "${options.sizes}"`);
        process.exit(2);
      }
      return layer;
    });
    console.log('| Part | Width x height | Inside | Corner | Text | Space to the next row |\n| --- | --- | --- | --- | --- | --- |');
    rows.forEach((layer, i) => {
      const next = rows[i + 1];
      const space = next && Math.max(next.x - layer.x - layer.w, next.y - layer.y - layer.h);
      // The width of a text box in a drawing is not a size: the words decide it.
      const cells = [layer.text ?? layer.name, layer.size ? `by its words x ${layer.h}` : `${layer.w} x ${layer.h}`, layer.inside, layer.radius, layer.size && label(layer.size), space >= 0 ? space : undefined];
      console.log(`| ${cells.map(cell => cell ?? '-').join(' | ')} |`);
    });
    process.exit(0);
  }
  for (const layer of wanted) {
    console.log(['  '.repeat(layer.depth) + (layer.text ? JSON.stringify(layer.text) : `${layer.type === 'INSTANCE' ? 'PART ' : ''}${layer.name}`),
      `at ${layer.x},${layer.y}`, `${layer.w}x${layer.h}`, layer.size && `${label(layer.size)} ${layer.weight}`,
      layer.fill && `fill ${label(layer.fill)}`, layer.line && `line ${label(layer.line)}`, layer.radius && `radius ${layer.radius}`, layer.layout].filter(Boolean).join(' | '));
  }
  process.exit(0);
}

const agreed = new Set(options.new.split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
const unknown = new Map();
for (const layer of layers) {
  for (const value of [layer.fill, layer.line, layer.size]) {
    if (value && !names.has(value) && !agreed.has(value)) unknown.set(value, [...(unknown.get(value) ?? []), `${layer.frame} > ${layer.text ?? layer.name}`]);
  }
}
const parts = layers.filter(layer => layer.type === 'INSTANCE').length;
console.log(`${parts} shared parts, ${layers.length - parts} other layers`);
if (!parts) console.log('FAIL no shared parts: place them from the product\'s library');
for (const [value, places] of [...unknown].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`FAIL ${value} is not a named value of the product, ${places.length} times, first at ${places[0]}`);
}
process.exit(parts && !unknown.size ? 0 : 1);
