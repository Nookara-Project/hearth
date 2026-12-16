// node --check every main-process file (npm runs scripts in cmd on Windows, so no shell loops).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const files = [];
for (const dir of ['main', 'main/providers']) {
  for (const f of fs.readdirSync(dir)) if (/\.(m?js|cjs)$/.test(f)) files.push(path.join(dir, f));
}
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
console.log(`ok: ${files.length} files`);
