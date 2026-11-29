#!/usr/bin/env node
// Builds a Firefox package from the OFFICIAL release zip, so you do not need the
// Rust/Emscripten WebAssembly toolchains. Result: dist-firefox/
//
// Run from the repo root:   node scripts/firefox-from-release.mjs
//
// What it does:
//   1. downloads the release zip and checks its SHA-256 (stops on mismatch)
//   2. unpacks it into dist/
//   3. runs the project's own build-firefox.mjs and verify-firefox.mjs
//   4. then edits dist-firefox/manifest.json: your add-on ID, the Mozilla
//      data-collection declaration, and (optionally) a build number.
//
// It does NOT sign or upload anything. Signing is a separate, manual step.
//
// NOTE: the compiled engine inside the zip is the author's binary. Upgrading to
// a newer release means changing RELEASE and SHA256 below (the hash is published
// next to the zip on the GitHub release page).

import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { unzipSync } from 'fflate';

// ---------------------------------------------------------------- settings --
const RELEASE = '1.0.105';
const SHA256 = '3c5b2e51d1d380a48f87909f74e64250df7b903e794bc8e4f91934c04b828292';

// YOUR add-on ID. Created once; NEVER change it after your first upload, or
// Firefox treats the next build as a different add-on with its own empty vault.
const ADDON_ID = '{cc51a01a-6dc9-4d27-817d-ec2f9dee1b62}';

// 0 keeps the release version (1.0.105). Mozilla rejects an upload whose version
// it has already seen for this ID, so bump this for every re-upload:
// 1 -> 1.0.105.1, 2 -> 1.0.105.2, ...
const BUILD = 0;

// Your declaration to Mozilla. required ["none"] = nothing is sent anywhere unless
// you turn on a sync feature. optional = what WOULD leave your computer then.
// Check that this matches how you actually use the extension.
const DATA_COLLECTION = {
  required: ['none'],
  optional: ['authenticationInfo', 'personallyIdentifyingInfo', 'financialAndPaymentInfo'],
};
// ----------------------------------------------------------------------------

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const url = `https://github.com/Monica-Pass/Monica-for-Extension/releases/download/v${RELEASE}/monica-extension-${RELEASE}.zip`;
const die = (msg) => { console.error(`ERROR: ${msg}`); process.exit(1); };

if (!/^(\{[0-9a-fA-F-]{36}\}|[A-Za-z0-9._-]+@[A-Za-z0-9._-]+)$/.test(ADDON_ID)) die(`Invalid ADDON_ID: ${ADDON_ID}`);
if (ADDON_ID === 'monica@monica-pass.github.io') die('ADDON_ID is the author\'s ID. Use your own.');
if (!Number.isInteger(BUILD) || BUILD < 0) die('BUILD must be a whole number, 0 or higher.');

console.log(`==> Downloading release v${RELEASE}`);
const res = await fetch(url, { redirect: 'follow' });
if (!res.ok) die(`Download failed: HTTP ${res.status}`);
const zip = new Uint8Array(await res.arrayBuffer());

const actual = createHash('sha256').update(zip).digest('hex');
if (actual !== SHA256) die(`Checksum mismatch.\n  expected: ${SHA256}\n  actual:   ${actual}\nRefusing to continue.`);
console.log('==> Checksum OK');

console.log('==> Unpacking into dist/');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const [name, data] of Object.entries(unzipSync(zip))) {
  const target = resolve(dist, name);
  if (target !== dist && !target.startsWith(dist + sep)) die(`Unsafe path in zip: ${name}`);
  if (name.endsWith('/')) { mkdirSync(target, { recursive: true }); continue; }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
}

for (const script of ['scripts/build-firefox.mjs', 'scripts/verify-firefox.mjs']) {
  console.log(`==> node ${script}`);
  const r = spawnSync(process.execPath, [script], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) die(`${script} failed.`);
}

// The project's verifier expects the original manifest, so edit only after it ran.
console.log('==> Editing dist-firefox/manifest.json');
const manifestPath = join(root, 'dist-firefox', 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const gecko = manifest.browser_specific_settings.gecko;
gecko.id = ADDON_ID;
gecko.data_collection_permissions = DATA_COLLECTION;
if (BUILD > 0) manifest.version = `${manifest.version}.${BUILD}`;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

console.log(`    id      : ${gecko.id}`);
console.log(`    version : ${manifest.version}`);
console.log(`    data    : ${JSON.stringify(gecko.data_collection_permissions)}`);
console.log(`\nDone: ${join(root, 'dist-firefox')}`);
console.log('Try it: about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> dist-firefox/manifest.json');