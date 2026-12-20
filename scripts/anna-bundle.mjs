/**
 * Builds the curated Anna App bundle from the production web build.
 *
 *   src/  --(npm run build)-->  dist/  --(this script)-->  anna-app/logo-grid-studio/bundle/
 *
 * The bundle is never edited by hand. This script copies the built assets,
 * normalises asset URLs to relative paths, adds the app icon, and enforces the
 * Anna bundle quotas and CSP rules (external module scripts only, no inline JS).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'dist');
const appDir = path.join(root, 'anna-app', 'logo-grid-studio');
const bundle = path.join(appDir, 'bundle');
const ICONS = ['icon.svg', 'icon.png'];

const MAX_TOTAL = 50 * 1024 * 1024;
const MAX_FILES = 2000;
const MAX_FILE = 10 * 1024 * 1024;
const SAFE_PATH = /^[A-Za-z0-9_./\-]+$/;

function fail(message) {
  console.error(`anna-bundle: ${message}`);
  process.exit(1);
}

if (!fs.existsSync(path.join(src, 'index.html'))) fail('dist/index.html is missing — run `npm run build` first.');

fs.rmSync(bundle, { recursive: true, force: true });
fs.mkdirSync(bundle, { recursive: true });

const files = [];
function copyTree(from, to, rel = '') {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const fromPath = path.join(from, entry.name);
    const toPath = path.join(to, entry.name);
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      fs.mkdirSync(toPath, { recursive: true });
      copyTree(fromPath, toPath, relPath);
    } else {
      fs.copyFileSync(fromPath, toPath);
      files.push(relPath);
    }
  }
}
copyTree(src, bundle);

for (const icon of ICONS) {
  const from = path.join(root, 'build', icon);
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, path.join(bundle, icon));
    files.push(icon);
  }
}

// Normalise any root-absolute asset URL to a relative one (the app is served under a versioned prefix).
let rewritten = 0;
for (const rel of files.filter((f) => /\.(html|css|js)$/.test(f))) {
  const file = path.join(bundle, rel);
  const before = fs.readFileSync(file, 'utf8');
  const depth = rel.split('/').length - 1;
  const prefix = depth ? '../'.repeat(depth) : './';
  const after = before
    .replace(/(\s(?:src|href)=")\/(?!\/)/g, `$1${prefix}`)
    .replace(/url\(\s*(["']?)\/(?!\/)/g, `url($1${prefix}`);
  if (after !== before) {
    fs.writeFileSync(file, after, 'utf8');
    rewritten++;
  }
}

// ---- gates -------------------------------------------------------------------
const html = fs.readFileSync(path.join(bundle, 'index.html'), 'utf8');
if (/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i.test(html)) fail('index.html contains an inline <script> (blocked by the Anna CSP).');
if (!/<script[^>]+src="\.\/assets\/[^"]+\.js"[^>]*type="module"/.test(html) && !/<script[^>]+type="module"[^>]+src="\.\/assets\/[^"]+\.js"/.test(html)) {
  fail('index.html does not load an external module entry script.');
}

const jsFiles = files.filter((f) => f.endsWith('.js'));
const allJs = jsFiles.map((f) => fs.readFileSync(path.join(bundle, f), 'utf8')).join('\n');
if (!allJs.includes('/static/anna-apps/_sdk/latest/index.js')) fail('the build does not contain the Anna SDK adapter — stale bundle?');
if (!allJs.includes('LOGO_GRID_ANNA')) fail('the build does not contain the Anna host gate — stale bundle?');
if (/\bwindow\.(alert|confirm|prompt)\s*\(/.test(allJs)) fail('bundle calls a native modal (silent no-op inside Anna).');

let total = 0;
for (const rel of files) {
  const size = fs.statSync(path.join(bundle, rel)).size;
  total += size;
  if (!SAFE_PATH.test(rel)) fail(`unsafe path in bundle: ${rel}`);
  if (size > MAX_FILE) fail(`file exceeds 10 MB: ${rel}`);
}
if (files.length > MAX_FILES) fail(`too many files: ${files.length}`);
if (total > MAX_TOTAL) fail(`bundle exceeds 50 MB: ${total}`);

console.log(`anna-bundle: ${files.length} files, ${(total / 1024).toFixed(1)} KB total, ${rewritten} file(s) rewritten, entry ${jsFiles.join(', ')}`);
