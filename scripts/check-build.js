#!/usr/bin/env node
'use strict';

// Fails when the committed build (static/app/, the worker's precache list or
// its cache fingerprint) is not exactly what `npm run build` produces now.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const committed = path.join(root, 'static/app');

function tree(dir, base = dir, out = new Map()) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) tree(full, base, out);
    else out.set(path.relative(base, full).split(path.sep).join('/'), fs.readFileSync(full));
  }
  return out;
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'room-finder-build-'));
try {
  execFileSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'frontend/vite.config.js',
    '--outDir', temp, '--emptyOutDir', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
  const fresh = tree(temp), saved = fs.existsSync(committed) ? tree(committed) : new Map();
  const problems = [];
  for (const [name, bytes] of fresh) {
    if (!saved.has(name)) problems.push(`missing ${name}`);
    else if (!saved.get(name).equals(bytes)) problems.push(`changed ${name}`);
  }
  for (const name of saved.keys()) if (!fresh.has(name)) problems.push(`stale ${name}`);
  if (problems.length) {
    console.error(`static/app is not the current build:\n  ${problems.join('\n  ')}\nRun npm run build and commit the result.`);
    process.exitCode = 1;
  } else {
    execFileSync(process.execPath, [path.join(__dirname, 'sync-precache.js'), '--check'], { cwd: root, stdio: 'inherit' });
    execFileSync(process.execPath, [path.join(__dirname, 'cache-fingerprint.js'), '--check'], { cwd: root, stdio: 'inherit' });
    console.log('Committed build is current.');
  }
} catch (error) {
  if (error.status === undefined) console.error(error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
