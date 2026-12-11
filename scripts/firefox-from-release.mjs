#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync, readFileSync, cpSync } from 'node:fs';
import { dirname, join, posix, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { unzipSync } from 'fflate';

const REPO = 'Monica-Pass/Monica-for-Extension';

// Never change this after your first upload: a new ID means a new add-on with an empty vault.
const ADDON_ID = '{cc51a01a-6dc9-4d27-817d-ec2f9dee1b62}';

// Bump when re-uploading the same release (1.0.106 -> 1.0.106.1).
const BUILD = 0;

// Your declaration to Mozilla. Make sure it matches how you use the extension.
const DATA_COLLECTION = {
  required: ['none'],
  optional: ['authenticationInfo', 'personallyIdentifyingInfo', 'financialAndPaymentInfo'],
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const die = (msg) => { console.error(`ERROR: ${msg}`); process.exit(1); };

if (!/^(\{[0-9a-fA-F-]{36}\}|[A-Za-z0-9._-]+@[A-Za-z0-9._-]+)$/.test(ADDON_ID)) die(`Invalid ADDON_ID: ${ADDON_ID}`);
if (ADDON_ID === 'monica@monica-pass.github.io') die('ADDON_ID is the author\'s ID. Use your own.');
if (!Number.isInteger(BUILD) || BUILD < 0) die('BUILD must be a whole number, 0 or higher.');

let release = (process.env.MONICA_RELEASE ?? '').replace(/^v/i, '');
if (!release) {
  console.log('==> Looking up the latest release');
  const r = await fetch(`https://github.com/${REPO}/releases/latest`, { redirect: 'manual' });
  const location = r.headers.get('location') ?? '';
  const m = location.match(/\/releases\/tag\/v?(\d+\.\d+\.\d+)$/i);
  if (!m) die(`Could not read the latest release version (HTTP ${r.status}, location: ${location || 'none'}).`);
  release = m[1];
}
if (!/^\d+\.\d+\.\d+$/.test(release)) die(`Unexpected release version: ${release}`);
console.log(`==> Release v${release}`);

const base = `https://github.com/${REPO}/releases/download/v${release}/monica-extension-${release}.zip`;

console.log('==> Downloading zip and published checksum');
const [zipRes, sumRes] = await Promise.all([fetch(base, { redirect: 'follow' }), fetch(`${base}.sha256`, { redirect: 'follow' })]);
if (!zipRes.ok) die(`Zip download failed: HTTP ${zipRes.status}`);
if (!sumRes.ok) die(`Checksum download failed: HTTP ${sumRes.status}`);
const zip = new Uint8Array(await zipRes.arrayBuffer());
const expected = (await sumRes.text()).trim().match(/^([0-9a-f]{64})\b/i)?.[1]?.toLowerCase();
if (!expected) die('Could not read a SHA-256 from the published checksum file.');

const actual = createHash('sha256').update(zip).digest('hex');
if (actual !== expected) die(`Checksum mismatch.\n  expected: ${expected}\n  actual:   ${actual}\nRefusing to continue.`);
console.log(`==> Checksum OK (${actual.slice(0, 16)}...)`);

const work = join(root, '.tmp', 'release-src');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

console.log(`==> Fetching the project's Firefox scripts from tag v${release}`);
const pending = ['scripts/build-firefox.mjs', 'scripts/verify-firefox.mjs', 'package.json', 'public/manifest.json'];
const fetched = new Set();
while (pending.length) {
  const file = pending.pop();
  if (fetched.has(file)) continue;
  fetched.add(file);
  const r = await fetch(`https://raw.githubusercontent.com/${REPO}/v${release}/${file}`, { redirect: 'follow' });
  if (!r.ok) die(`Could not fetch ${file} at v${release}: HTTP ${r.status}`);
  const body = Buffer.from(await r.arrayBuffer());
  mkdirSync(dirname(join(work, file)), { recursive: true });
  writeFileSync(join(work, file), body);
  if (!file.endsWith('.mjs')) continue;
  for (const [, spec] of body.toString('utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const dep = posix.normalize(posix.join(posix.dirname(file), spec));
    if (dep.startsWith('..')) die(`Unexpected import outside the repo: ${spec} in ${file}`);
    pending.push(dep);
  }
}
console.log(`    ${[...fetched].join(', ')}`);

console.log('==> Unpacking the release');
const dist = join(work, 'dist');
mkdirSync(dist, { recursive: true });
for (const [name, data] of Object.entries(unzipSync(zip))) {
  const target = resolve(dist, name);
  if (target !== dist && !target.startsWith(dist + sep)) die(`Unsafe path in zip: ${name}`);
  if (name.endsWith('/')) { mkdirSync(target, { recursive: true }); continue; }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
}

const env = { ...process.env };
delete env.MONICA_FIREFOX_DIST;
for (const script of ['scripts/build-firefox.mjs', 'scripts/verify-firefox.mjs']) {
  console.log(`==> node ${script}`);
  const r = spawnSync(process.execPath, [script], { cwd: work, stdio: 'inherit', env });
  if (r.status !== 0) die(`${script} failed.`);
}

console.log('==> Copying to dist-firefox/');
rmSync(join(root, 'dist-firefox'), { recursive: true, force: true });
cpSync(join(work, 'dist-firefox'), join(root, 'dist-firefox'), { recursive: true });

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