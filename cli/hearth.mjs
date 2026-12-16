#!/usr/bin/env node
// Hearth Cloud: Hearth's agent engine without a window, for servers. `hearth help` lists the commands.
// Only Node built-ins may be imported statically here: the 'electron' stand-in has to be in place
// before any of Hearth's own modules load.
import * as mod from 'node:module';

const [major] = process.versions.node.split('.').map(Number);
if (major < 22) { console.error(`Hearth Cloud needs Node.js 22 or newer (this is ${process.versions.node}).`); process.exit(1); }
process.env.HEARTH_CLOUD = '1';
const SHIM = new URL('./electron-shim.mjs', import.meta.url).href;
if (mod.registerHooks) mod.registerHooks({ resolve: (s, ctx, next) => (s === 'electron' ? { url: SHIM, shortCircuit: true } : next(s, ctx)) });
else mod.register('./hooks.mjs', import.meta.url);   // older Node 22
const { run } = await import('./commands.mjs');
run(process.argv.slice(2)).catch((e) => { console.error('\n' + (e?.message || e)); process.exit(1); });
