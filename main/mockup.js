// UI mockups: an agent writes HTML/SVG with show_mockup and it renders in the chat as a live,
// sandboxed preview. The page is served from ikemockup://m/<thread>/<event> with its own strict
// CSP (no network at all) and runs in an <iframe sandbox="allow-scripts"> (opaque origin, no
// storage, no Hearth APIs). It can only talk to Hearth by postMessage: 'resize' and 'send'.
import path from 'node:path';

export const MAX_BYTES = 600 * 1024;
export const CSP = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'";

// Theme variables the page gets on :root (the renderer sends Hearth's current values).
export const THEME_KEYS = ['bg', 'surface', 'surface-2', 'text', 'muted', 'accent', 'on-accent', 'line', 'up', 'warn', 'down', 'font', 'mono'];
const FALLBACK = {
  bg: '#151517', surface: '#1c1c20', 'surface-2': '#212125', text: '#e7e7ea', muted: '#a1a1aa', accent: '#9d8ad1', 'on-accent': '#16141c',
  line: '#292930', up: '#4ade80', warn: '#facc15', down: '#f87171',
  font: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', mono: 'Consolas, "Cascadia Code", Menlo, monospace',
};
// Colours and font stacks only: nothing that could close the style tag or pull anything in.
const SAFE = /^[#a-zA-Z0-9(),.%\s"'-]{1,200}$/;
export function cleanTheme(t) {
  const out = { ...FALLBACK, scheme: 'dark' };
  if (t && typeof t === 'object') {
    for (const k of THEME_KEYS) if (typeof t[k] === 'string' && SAFE.test(t[k]) && !/url|expression|import/i.test(t[k])) out[k] = t[k].trim();
    if (t.scheme === 'light') out.scheme = 'light';
  }
  return out;
}
export const themeFromQuery = (s) => { try { return cleanTheme(JSON.parse(Buffer.from(String(s || ''), 'base64url').toString('utf8'))); } catch { return cleanTheme(null); } };

// Runs first inside the frame: hearth.send() and auto-height. Saved copies get a send() that only logs.
const BRIDGE = `(function(){var P=window.parent,last=0;
function post(m){m.__hearth=1;try{P.postMessage(m,'*')}catch(e){}}
window.hearth={send:function(t){post({type:'send',text:String(t==null?'':t).slice(0,4000)})}};
if(!window.sendPrompt)window.sendPrompt=window.hearth.send;
function size(){var d=document.documentElement,b=document.body;var h=Math.ceil(Math.max(d.getBoundingClientRect().height,b?b.scrollHeight:0,b?b.getBoundingClientRect().bottom:0));if(h&&Math.abs(h-last)>1){last=h;post({type:'resize',height:h})}}
function watch(){size();try{var r=new ResizeObserver(size);r.observe(document.documentElement);if(document.body)r.observe(document.body)}catch(e){}setTimeout(size,60);setTimeout(size,400);setTimeout(size,1500)}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',watch);else watch();
window.addEventListener('load',size);})();`;
const BRIDGE_SAVED = `window.hearth={send:function(t){console.info('[Hearth would put this in the message box]',t)}};if(!window.sendPrompt)window.sendPrompt=window.hearth.send;`;

function prelude(theme, { saved = false, title = '' } = {}) {
  const th = cleanTheme(theme);
  const vars = THEME_KEYS.map((k) => `--${k}:${th[k]}`).join(';');
  return `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">`
    + (saved ? `<meta name="viewport" content="width=device-width,initial-scale=1">${title ? `<title>${esc(title)}</title>` : ''}` : '')
    + `<style>:root{${vars};color-scheme:${th.scheme}}html,body{margin:0}body{background:var(--bg);color:var(--text);font:14px/1.5 var(--font)}</style>`
    + `<script>${saved ? BRIDGE_SAVED : BRIDGE}</script>`;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Fragment or full document in, full document out, with the theme + bridge first in <head>.
export function compose(html, theme, opts = {}) {
  const src = String(html || '');
  const pre = prelude(theme, opts);
  if (/<head[\s>]/i.test(src)) return src.replace(/<head(\s[^>]*)?>/i, (x) => x + pre);
  if (/<html[\s>]/i.test(src)) return src.replace(/<html(\s[^>]*)?>/i, (x) => x + '<head>' + pre + '</head>');
  return `<!DOCTYPE html><html><head>${pre}</head><body>${src}</body></html>`;
}

export const DESC = `Show the user a UI mockup in the chat: HTML (or SVG inside HTML) that renders right there as a live, interactive preview. Use it for UI ideas, page and screen layouts, component designs, app concepts, flows and diagrams, and small interactive prototypes; when you want to show rather than describe how something could look, or offer a few design options side by side. Not for real project files (write those with your file tools; this is a throwaway preview).

html: an HTML fragment or a full document. It runs in a sandbox with NO network: no external scripts, stylesheets, fonts, images or fetch calls. Inline all CSS and JS, draw images as inline SVG or data: URLs, use system fonts. Inline <script> works. Keep it under 600 KB.

Make it real and polished, not a wireframe: real-looking content and copy, sensible spacing, a clear hierarchy, hover states. It is shown at the chat's width (about 600-900 px) and grows to its content height (up to 900 px, then it scrolls), so design for that width or make it responsive; the user can also open it full size.

Hearth's theme is on :root as CSS variables, so it can match the app: var(--bg) page background, var(--surface) and var(--surface-2) cards/panels, var(--text) main text, var(--muted) secondary text, var(--accent) the user's accent colour, var(--on-accent) text on accent, var(--line) borders, var(--up) / var(--warn) / var(--down) good / warning / bad, var(--font) UI font, var(--mono) code font. The body already uses --bg, --text and --font; override anything when the design needs its own look.

Buttons can call hearth.send("text") when the user clicks them, to put a prompt in the user's message box (they review and send it), for example a "Use this layout" button that sends "Go with option B". It only works from a click or key press inside the mockup, not on load. Nothing else reaches Hearth.

Returns the mockup's id. To change a mockup, call show_mockup again with that id and the full new html: it updates the same card in place (do that while iterating, rather than adding new cards). Leave id out to add a new one.`;

// Turns a title into a file name that is safe on Windows.
export function fileName(title) {
  const base = String(title || 'mockup').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'mockup';
  return base + '.html';
}
export function freePath(dir, name, exists) {
  const ext = path.extname(name), stem = name.slice(0, -ext.length);
  for (let i = 1; i < 1000; i++) {
    const p = path.join(dir, i === 1 ? name : `${stem}-${i}${ext}`);
    if (!exists(p)) return p;
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`);
}
// The tool row keeps the call's input; the html itself lives on the mockup card.
export function lightInput(name, input) {
  if (!/show_mockup$/.test(String(name || '')) || !input || typeof input.html !== 'string') return input;
  return { ...input, html: `[${input.html.length} characters of HTML, shown as the mockup card]` };
}
