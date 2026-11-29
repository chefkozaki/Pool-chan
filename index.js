// Entry point wrapper for Wispbyte / Pterodactyl hosts defaulting to index.js
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_NODE_MAJOR = 22;
const MIN_NODE_MINOR = 13;

function checkNodeVersion() {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  if (major < MIN_NODE_MAJOR || (major === MIN_NODE_MAJOR && minor < MIN_NODE_MINOR)) {
    console.error(
      `[Pool-chan] Requires Node.js >= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 for built-in node:sqlite (current: v${process.versions.node}).`,
    );
    console.error(
      '[Pool-chan] On Wispbyte: open Startup -> Docker Image and select Node.js 22 or Node.js 24.',
    );
    process.exit(1);
  }
}

function getLatestMtimeMs(dir) {
  let latest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = getLatestMtimeMs(fullPath);
      if (sub > latest) latest = sub;
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      const mtime = fs.statSync(fullPath).mtimeMs;
      if (mtime > latest) latest = mtime;
    }
  }
  return latest;
}

checkNodeVersion();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distEntry = path.join(__dirname, 'dist', 'index.js');
const srcDir = path.join(__dirname, 'src');
const tsconfigPath = path.join(__dirname, 'tsconfig.json');

const distExists = fs.existsSync(distEntry);
const hasSource = fs.existsSync(srcDir) && fs.existsSync(tsconfigPath);

let needsBuild = !distExists;
if (distExists && hasSource) {
  const distMtime = fs.statSync(distEntry).mtimeMs;
  const srcMtime = getLatestMtimeMs(srcDir);
  if (srcMtime > distMtime) {
    needsBuild = true;
  }
}

if (needsBuild) {
  if (!hasSource) {
    console.error('[Pool-chan] dist/index.js not found and src/ is missing. Please upload dist/ or full source.');
    process.exit(1);
  }
  const tscBin = path.join(__dirname, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  if (!fs.existsSync(tscBin)) {
    console.error(
      '[Pool-chan] TypeScript compiler not found in node_modules. Run `npm install --include=dev && npm run build` or upload a prebuilt dist/ folder.',
    );
    process.exit(1);
  }
  console.log(
    distExists
      ? '[Pool-chan] Detected newer TypeScript source in src/ — rebuilding...'
      : '[Pool-chan] dist/index.js not found — running build...',
  );
  execSync('npm run build', { cwd: __dirname, stdio: 'inherit' });
}

await import('./dist/index.js');
