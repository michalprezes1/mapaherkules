#!/usr/bin/env node
/**
 * Builds the clean web bundle into ./www for Capacitor Android packaging,
 * copying only the runtime web assets (excluding android/, node_modules/, scripts/, etc.).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');

const copyEntries = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'css',
  'js',
  'vendor',
  'icons',
  'data'
];

fs.rmSync(wwwDir, { recursive: true, force: true });
fs.mkdirSync(wwwDir, { recursive: true });

for (const entry of copyEntries) {
  const src = path.join(rootDir, entry);
  const dst = path.join(wwwDir, entry);
  if (!fs.existsSync(src)) {
    console.warn(`Warning: missing web asset "${entry}", skipping.`);
    continue;
  }
  fs.cpSync(src, dst, { recursive: true });
}

console.log(`Web bundle built into ${path.relative(rootDir, wwwDir)}/`);
