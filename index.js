// Entry point wrapper for Pterodactyl / HeavenCloud hosts defaulting to index.js
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distEntry = path.join(__dirname, 'dist', 'index.js');

if (!fs.existsSync(distEntry)) {
  console.log('[Pool-chan] dist/index.js not found — running build...');
  execSync('npm run build', { cwd: __dirname, stdio: 'inherit' });
}

await import('./dist/index.js');
