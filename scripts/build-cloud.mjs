// Builds Hearth Cloud (the headless CLI) into release/cloud/:
//   hearth-cloud-<version>.tgz   the app (engine in main/, CLI in cli/), without node_modules
//   hearth-cloud.tgz             the same file under a fixed name, for the Dockerfile
//   latest.json                  { version, file, sha256 } read by the install scripts and `hearth update`
//   install.sh, install.ps1      the one-line installers
// Upload the folder to cdn.nookara.cc/hearth/cloud/ with release-tools/r2-up.mjs (latest.json last).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const out = path.join(root, 'release', 'cloud');
const stage = path.join(out, 'stage', 'hearth-cloud');
fs.rmSync(path.join(out, 'stage'), { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

const copyDir = (from, to, skip = () => false) => {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (skip(e.name, a)) continue;
    if (e.isDirectory()) copyDir(a, b, skip); else fs.copyFileSync(a, b);
  }
};
// the whole engine: Hearth's modules import each other, so desktop-only files come along (they're never run)
copyDir(path.join(root, 'main'), path.join(stage, 'main'), (n) => /\.(png|ico|icns)$/i.test(n));
copyDir(path.join(root, 'cli'), path.join(stage, 'cli'));
for (const f of ['LICENSE', 'README.md']) if (fs.existsSync(path.join(root, f))) fs.copyFileSync(path.join(root, f), path.join(stage, f));

const deps = Object.fromEntries(['@anthropic-ai/claude-agent-sdk', '@anthropic-ai/sdk', 'zod'].map((d) => [d, pkg.dependencies[d]]));
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
  name: 'hearth-cloud', version: pkg.version, private: true, type: 'module',
  description: 'Hearth Cloud: Hearth\'s coding agents on a server, controlled from Hearth or ai.nookara.cc',
  license: pkg.license || 'AGPL-3.0-only', bin: { hearth: 'cli/hearth.mjs' }, engines: { node: '>=22' }, dependencies: deps,
}, null, 2) + '\n');

const file = `hearth-cloud-${pkg.version}.tgz`;
const tgz = path.join(out, file);
// tar from Git Bash / macOS / Linux; -C so paths in the archive start at hearth-cloud/
execFileSync('tar', ['--owner=0', '--group=0', '--numeric-owner', '-czf', path.relative(path.join(out, 'stage'), tgz).split(path.sep).join('/'), 'hearth-cloud'], { cwd: path.join(out, 'stage'), stdio: 'inherit' });
fs.copyFileSync(tgz, path.join(out, 'hearth-cloud.tgz'));
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(tgz)).digest('hex');
fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify({ version: pkg.version, file, sha256 }, null, 1) + '\n');
for (const f of ['install.sh', 'install.ps1', 'Dockerfile']) fs.copyFileSync(path.join(root, 'cloud', f), path.join(out, f));
fs.rmSync(path.join(out, 'stage'), { recursive: true, force: true });
console.log(`built release/cloud/${file} (${(fs.statSync(tgz).size / 1024).toFixed(0)} KB) sha256 ${sha256.slice(0, 12)}...`);
