#!/usr/bin/env node
/**
 * Copies Leaflet CSS/JS/images from node_modules/leaflet/dist into ./vendor/leaflet
 * so both GitHub Pages PWA and Android APK work 100% offline with zero CDN dependency.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'node_modules', 'leaflet', 'dist');
const dstDir = path.join(rootDir, 'vendor', 'leaflet');

if (!fs.existsSync(srcDir)) {
  console.error('node_modules/leaflet/dist not found. Run "npm install" first.');
  process.exit(1);
}

fs.rmSync(dstDir, { recursive: true, force: true });
fs.mkdirSync(dstDir, { recursive: true });

for (const item of ['leaflet.css', 'leaflet.js', 'images']) {
  const src = path.join(srcDir, item);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(dstDir, item), { recursive: true });
  }
}

console.log('Copied Leaflet assets to vendor/leaflet/');
