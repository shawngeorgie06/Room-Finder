#!/usr/bin/env node
'use strict';

// Keep the service worker's PRECACHE in step with the Vite build: every file
// the built entry needs (static/app/...) replaces the previous build's entries,
// directly after '/'. Other entries keep their place. --check only verifies.
// Lazily imported chunks (the MapLibre map and its worker) are left out on
// purpose: the map's tiles are third-party and never cached, so it cannot draw
// offline anyway, and the offline app is the lists. Installing stays small.
const fs = require('node:fs');
const path = require('node:path');

const PREFIX = '/static/app/';

function builtFiles(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'static/app/manifest.json'), 'utf8'));
  const files = new Set();
  const visit = key => {
    const chunk = manifest[key];
    if (!chunk || chunk.__seen) return;
    chunk.__seen = true;
    files.add(chunk.file);
    for (const list of [chunk.css, chunk.assets]) for (const file of list || []) files.add(file);
    for (const next of chunk.imports || []) visit(next);
  };
  for (const [key, chunk] of Object.entries(manifest)) if (chunk.isEntry) visit(key);
  if (!files.size) throw new Error('The Vite manifest has no entry. Run npm run build.');
  return [...files].sort().map(file => PREFIX + file);
}

function expectedWorker(root) {
  const filename = path.join(root, 'static/sw.js');
  const raw = fs.readFileSync(filename, 'utf8');
  // A checkout with core.autocrlf has CRLF endings: match on LF, write back as found.
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const source = raw.replace(/\r\n/g, '\n');
  const matches = [...source.matchAll(/^const PRECACHE = \[\n([\s\S]*?)\n\];$/gm)];
  if (matches.length !== 1) throw new Error('Expected exactly one multi-line PRECACHE declaration in static/sw.js');
  const current = matches[0][1].split('\n').map(line => /^\s*'([^']+)',\s*$/.exec(line)?.[1]);
  if (current.some(entry => !entry)) throw new Error('PRECACHE entries must be one quoted path per line');
  const kept = current.filter(entry => !entry.startsWith(PREFIX));
  const home = kept.indexOf('/');
  if (home !== 0) throw new Error("PRECACHE must start with '/'");
  const next = ['/', ...builtFiles(root), ...kept.slice(1)];
  const block = `const PRECACHE = [\n${next.map(entry => `  '${entry}',`).join('\n')}\n];`;
  const text = source.slice(0, matches[0].index) + block + source.slice(matches[0].index + matches[0][0].length);
  return { filename, source: raw, text: eol === '\n' ? text : text.replace(/\n/g, eol) };
}

function main(args) {
  const check = args.includes('--check');
  const rootIndex = args.indexOf('--root');
  const root = path.resolve(rootIndex >= 0 ? args[rootIndex + 1] : path.join(__dirname, '..'));
  const { filename, source, text } = expectedWorker(root);
  if (text === source) { console.log('Service-worker precache matches the build.'); return; }
  if (check) throw new Error('static/sw.js PRECACHE does not match the build. Run npm run build.');
  fs.writeFileSync(filename, text);
  console.log('Updated the service-worker precache for the new build.');
}

try { main(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
