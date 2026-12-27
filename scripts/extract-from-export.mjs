#!/usr/bin/env node
/**
 * Extracts embedded bathymetric DATA from a single-file HTML export
 * into modular binary PNGs, per-zone depth grids, and data/manifest.json
 * with deterministic SHA-256 hashes for fast differential OTA updates.
 *
 * Usage:
 *   node scripts/extract-from-export.mjs <path/to/export.html> [--append]
 *   node scripts/extract-from-export.mjs --reindex
 *
 * Options:
 *   --append   Keep existing zones in data/ and add/update zones from the export HTML
 *              (matching existing zones by name or id).
 *   --reindex  Recompute SHA-256 hashes and offlineAssets for existing data/ without
 *              requiring a source HTML export.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const zonesDir = path.join(dataDir, 'zones');
const manifestPath = path.join(dataDir, 'manifest.json');
const swPath = path.join(rootDir, 'sw.js');

const args = process.argv.slice(2);
const appendMode = args.includes('--append');
const reindexMode = args.includes('--reindex');
const positional = args.filter((a) => !a.startsWith('--'));

function sha256Short(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex').slice(0, 12);
}

function updateSwCacheVersion(dataHash) {
  if (!fs.existsSync(swPath)) return;
  const sw = fs.readFileSync(swPath, 'utf8');
  const next = sw.replace(
    /const SHELL_CACHE = '[^']+';/,
    `const SHELL_CACHE = 'pzw-katowice-bathy-${dataHash}';`
  );
  if (next !== sw) {
    fs.writeFileSync(swPath, next, 'utf8');
    console.log(`Updated sw.js SHELL_CACHE -> pzw-katowice-bathy-${dataHash}`);
  }
}

function finalizeManifest(manifest) {
  const fileHashes = {};
  const offlineAssets = ['./data/manifest.json'];
  const hashBuilder = crypto.createHash('sha256');

  // Include top-level config in dataset hash
  hashBuilder.update(
    JSON.stringify({
      initAlpha: manifest.initAlpha,
      initHillshade: manifest.initHillshade,
      hillshadeStrength: manifest.hillshadeStrength,
      defaultStepKey: manifest.defaultStepKey,
      stepOrder: manifest.stepOrder,
      steps: manifest.steps,
      defaultBasemap: manifest.defaultBasemap,
      basemapList: manifest.basemapList
    })
  );

  for (const z of manifest.zones) {
    hashBuilder.update(
      JSON.stringify({
        id: z.id,
        name: z.name,
        xMin: z.xMin,
        xMax: z.xMax,
        yMin: z.yMin,
        yMax: z.yMax,
        bounds: z.bounds,
        depthMin: z.depthMin,
        depthMax: z.depthMax
      })
    );

    const zoneFiles = [
      z.depthGridUrl,
      ...Object.values(z.pngs || {}),
      ...Object.values(z.hillshadePngs || {})
    ].filter(Boolean);

    for (const relPath of zoneFiles) {
      const absPath = path.join(rootDir, relPath.replace(/^\.\//, ''));
      if (!fs.existsSync(absPath)) {
        throw new Error(`Missing extracted file: ${relPath}`);
      }
      const bytes = fs.readFileSync(absPath);
      const fh = sha256Short(bytes);
      fileHashes[relPath] = fh;
      offlineAssets.push(relPath);
      hashBuilder.update(`${relPath}:${fh};`);
    }
  }

  const dataHash = hashBuilder.digest('hex').slice(0, 12);
  const generatedAt = Date.now();

  const finalManifest = {
    version: dataHash,
    dataHash,
    generatedAt,
    initAlpha: manifest.initAlpha,
    initHillshade: manifest.initHillshade,
    hillshadeStrength: manifest.hillshadeStrength,
    defaultStepKey: manifest.defaultStepKey,
    stepOrder: manifest.stepOrder,
    steps: manifest.steps,
    defaultBasemap: manifest.defaultBasemap,
    basemapList: manifest.basemapList,
    zones: manifest.zones,
    offlineAssets,
    fileHashes
  };

  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(finalManifest, null, 2) + '\n', 'utf8');
  updateSwCacheVersion(dataHash);

  console.log(
    `Saved data/manifest.json: ${finalManifest.zones.length} zones, ${offlineAssets.length} assets, dataHash=${dataHash}`
  );
  return finalManifest;
}

if (reindexMode) {
  if (!fs.existsSync(manifestPath)) {
    console.error('data/manifest.json not found for --reindex.');
    process.exit(1);
  }
  const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  finalizeManifest(existing);
  process.exit(0);
}

const inputPath = positional[0]
  ? path.resolve(process.cwd(), positional[0])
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

const importedData = JSON.parse(rawJson);

let existingManifest = null;
if (appendMode && fs.existsSync(manifestPath)) {
  existingManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} else {
  fs.rmSync(zonesDir, { recursive: true, force: true });
}
fs.mkdirSync(zonesDir, { recursive: true });

const manifestZones = existingManifest ? [...(existingManifest.zones || [])] : [];
let maxId = manifestZones.reduce((acc, z) => Math.max(acc, Number(z.id) || 0), 0);

for (const zone of importedData.zones || []) {
  let targetIdx = -1;
  if (appendMode) {
    const normName = String(zone.name || '').trim().toLowerCase();
    targetIdx = manifestZones.findIndex(
      (z) => String(z.name || '').trim().toLowerCase() === normName
    );
  }

  let zoneId;
  if (targetIdx >= 0) {
    zoneId = manifestZones[targetIdx].id;
  } else if (appendMode) {
    const candidateId = Number(zone.id);
    const idTaken = manifestZones.some((z) => Number(z.id) === candidateId);
    zoneId = candidateId && !idTaken ? candidateId : ++maxId;
    maxId = Math.max(maxId, Number(zoneId) || 0);
  } else {
    zoneId = zone.id;
  }

  const zoneIdStr = String(zoneId);
  const zoneDir = path.join(zonesDir, zoneIdStr);
  fs.rmSync(zoneDir, { recursive: true, force: true });
  fs.mkdirSync(zoneDir, { recursive: true });

  // Write depthGrid as compact JSON
  const depthGridRel = `./data/zones/${zoneIdStr}/depth-grid.json`;
  fs.writeFileSync(
    path.join(zoneDir, 'depth-grid.json'),
    JSON.stringify(zone.depthGrid),
    'utf8'
  );

  // Decode bathymetry PNGs
  const pngMap = {};
  for (const [stepKey, b64] of Object.entries(zone.pngs || {})) {
    if (!b64) continue;
    const filename = `bathy-${stepKey}.png`;
    const relPath = `./data/zones/${zoneIdStr}/${filename}`;
    fs.writeFileSync(path.join(zoneDir, filename), Buffer.from(b64, 'base64'));
    pngMap[stepKey] = relPath;
  }

  // Decode hillshade PNGs
  const hsMap = {};
  for (const [stepKey, b64] of Object.entries(zone.hillshadePngs || {})) {
    if (!b64) continue;
    const filename = `hillshade-${stepKey}.png`;
    const relPath = `./data/zones/${zoneIdStr}/${filename}`;
    fs.writeFileSync(path.join(zoneDir, filename), Buffer.from(b64, 'base64'));
    hsMap[stepKey] = relPath;
  }

  const zoneEntry = {
    id: zoneId,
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
  };

  if (targetIdx >= 0) {
    manifestZones[targetIdx] = zoneEntry;
  } else {
    manifestZones.push(zoneEntry);
  }
}

const baseConfig = existingManifest && appendMode ? existingManifest : importedData;

finalizeManifest({
  initAlpha: baseConfig.initAlpha,
  initHillshade: baseConfig.initHillshade,
  hillshadeStrength: baseConfig.hillshadeStrength,
  defaultStepKey: baseConfig.defaultStepKey,
  stepOrder: baseConfig.stepOrder,
  steps: baseConfig.steps,
  defaultBasemap: baseConfig.defaultBasemap,
  basemapList: baseConfig.basemapList,
  zones: manifestZones
});
