#!/usr/bin/env node
/**
 * Extracts embedded bathymetric DATA from a single-file HTML export
 * into modular binary PNGs, per-zone depth grids, and data/manifest.json.
 *
 * Usage:
 *   node scripts/extract-from-export.mjs [path/to/export.html]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const inputPath = process.argv[2]
  ? path.resolve(process.cwd(), process.argv[2])
  : path.join(rootDir, 'index.html');

if (!fs.existsSync(inputPath)) {
  console.error(`Input file not found: ${inputPath}`);
  process.exit(1);
}

const html = fs.readFileSync(inputPath, 'utf8');
const marker = 'const DATA = ';
const startIdx = html.indexOf(marker);
if (startIdx === -1) {
  console.error('Could not find "const DATA = " in input HTML.');
  process.exit(1);
}

const jsonStart = startIdx + marker.length;
const lineEndIdx = html.indexOf('\n', jsonStart);
let rawJson = (lineEndIdx === -1 ? html.slice(jsonStart) : html.slice(jsonStart, lineEndIdx)).trim();
if (rawJson.endsWith(';')) {
  rawJson = rawJson.slice(0, -1);
}

const data = JSON.parse(rawJson);
const dataDir = path.join(rootDir, 'data');
const zonesDir = path.join(dataDir, 'zones');

fs.rmSync(zonesDir, { recursive: true, force: true });
fs.mkdirSync(zonesDir, { recursive: true });

const manifestZones = [];
const assetFiles = ['./data/manifest.json'];

for (const zone of data.zones || []) {
  const zoneId = String(zone.id);
  const zoneDir = path.join(zonesDir, zoneId);
  fs.mkdirSync(zoneDir, { recursive: true });

  // Write depthGrid as compact JSON
  const depthGridRel = `./data/zones/${zoneId}/depth-grid.json`;
  fs.writeFileSync(
    path.join(zoneDir, 'depth-grid.json'),
    JSON.stringify(zone.depthGrid),
    'utf8'
  );
  assetFiles.push(depthGridRel);

  // Decode bathymetry PNGs
  const pngMap = {};
  for (const [stepKey, b64] of Object.entries(zone.pngs || {})) {
    if (!b64) continue;
    const filename = `bathy-${stepKey}.png`;
    const relPath = `./data/zones/${zoneId}/${filename}`;
    fs.writeFileSync(path.join(zoneDir, filename), Buffer.from(b64, 'base64'));
    pngMap[stepKey] = relPath;
    assetFiles.push(relPath);
  }

  // Decode hillshade PNGs
  const hsMap = {};
  for (const [stepKey, b64] of Object.entries(zone.hillshadePngs || {})) {
    if (!b64) continue;
    const filename = `hillshade-${stepKey}.png`;
    const relPath = `./data/zones/${zoneId}/${filename}`;
    fs.writeFileSync(path.join(zoneDir, filename), Buffer.from(b64, 'base64'));
    hsMap[stepKey] = relPath;
    assetFiles.push(relPath);
  }

  manifestZones.push({
    id: zone.id,
    name: zone.name,
    xMin: zone.xMin,
    xMax: zone.xMax,
    yMin: zone.yMin,
    yMax: zone.yMax,
    bounds: zone.bounds,
    depthMin: zone.depthMin,
    depthMax: zone.depthMax,
    depthGridUrl: depthGridRel,
    pngs: pngMap,
    hillshadePngs: hsMap
  });
}

const manifest = {
  version: Date.now(),
  initAlpha: data.initAlpha,
  initHillshade: data.initHillshade,
  hillshadeStrength: data.hillshadeStrength,
  defaultStepKey: data.defaultStepKey,
  stepOrder: data.stepOrder,
  steps: data.steps,
  defaultBasemap: data.defaultBasemap,
  basemapList: data.basemapList,
  zones: manifestZones,
  offlineAssets: assetFiles
};

fs.writeFileSync(
  path.join(dataDir, 'manifest.json'),
  JSON.stringify(manifest, null, 2) + '\n',
  'utf8'
);

console.log(
  `Extracted ${manifestZones.length} zones (${assetFiles.length} data files) into ${path.relative(rootDir, dataDir)}/`
);
