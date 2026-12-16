# Hearth style guide

How to reproduce the look of the Hearth desktop app (Electron + React) in another web service.
All values below are copied from `renderer/src/styles.css`, `launcher.css`, `accent.js`, `wallpaper.jsx`,
`agent-loader.jsx`, `icons.jsx`, `mark.jsx` and `renderer/index.html`. Section 9 is a paste-ready starter.

## 1. Feel

- Dark, calm, "terminal meets frosted glass". Near-black graphite surfaces with a lilac accent (`#9d8ad1` by default).
- Panels are translucent glass (`backdrop-filter: blur`) over a blurred, slowly drifting ribbon wallpaper tinted with the accent.
- "The agent is working" is shown with a rainbow (lilac / pink / sky / mint) animated gradient: spinning conic border, flowing gradient text, morphing outline loader, letter-by-letter blur-in text.
- SQUARE corners everywhere. `border-radius: 0 !important` on everything. The only rounded thing is the app icon tile.
- Motion happens on interaction only (entrances, hovers). Nothing loops except the "agent working" effects.

## 2. Design tokens

### 2.1 `:root` (dark, default)

```css
@property --accent { syntax: '<color>'; inherits: true; initial-value: #9d8ad1; }
*, *::before, *::after { box-sizing: border-box; border-radius: 0 !important; }
:root {
  --base: #151517;        /* window / input background */
  --surface: #1c1c20;     /* cards, header, menus */
  --surface-2: #212125;   /* hover */
  --surface-3: #27272c;   /* selected / active row, chips */
  --side: #1a1a1d;        /* sidebars */
  --line: #292930;        /* default border */
  --line-2: #35353d;      /* stronger border, inputs, buttons */
  --ink: #e7e7ea;         /* primary text */
  --muted: #a1a1aa;       /* secondary text */
  --dim: #8e8e98;         /* tertiary text, kickers, timestamps */
  --accent: #9d8ad1; --accent-dim: rgba(157,138,209,.14); --accent-glow: rgba(157,138,209,.35);
  --on-accent: #16141c;   /* text on accent fills */
  --up: #4ade80; --warn: #facc15; --down: #f87171;   /* ok / warning / error */
  --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --mono: Consolas, "Cascadia Code", "SFMono-Regular", Menlo, monospace;
  --accent-rgb: 157,138,209; --accent-hover: #ab9ada; --accent-text: #9d8ad1;
  --glass: rgba(28,28,32,.74); --glass-side: rgba(24,24,27,.72);
  --ease: cubic-bezier(.2,.8,.25,1);        /* default easing for everything */
  --spring: cubic-bezier(.2,.9,.3,1.25);    /* overshoot: switches, icons, toasts */
  color-scheme: dark;
  transition: --accent .7s var(--ease);     /* accent changes crossfade (needs @property above) */
}
```

Other fixed colours used in places:

| Use | Value |
|---|---|
| Hairline row dividers inside cards | `#232327` |
| Body text in messages | `#dcdce0` |
| Inline code text | `#d4d4d8` |
| Info / maintenance blue | `#60a5fa` (dot), `#93c5fd` (tag text) |
| Error text / ok text / warn text | `#fecaca` / `#bbf7d0` (or `#86efac`) / `#fde68a` |
| Window close hover | `#c42b1c` |
| Page background behind wallpaper | `#131317` |
| Rainbow stops (gradients) | `#c9a7ff` lilac, `#ff9ec7` pink, `#7cc7ff` sky, `#adffaf` mint |
| Question-card rainbow | `#5ad1ff, #8b7cff, #ff7ad9, #ffb86b` |
| Letter glow colours | `#ff9ec7, #ffb38a, #c9a7ff, #8ec5ff, #9df0d0` |

Status fills: `.chip.ok` = text `#86efac`, bg `rgba(74,222,128,.08)`, border `rgba(74,222,128,.35)`; `.chip.bad` = text `#fecaca`, bg `rgba(248,113,113,.08)`, border `rgba(248,113,113,.35)`. Warn border `rgba(250,204,21,.35)`.
Accent panels (approval/question): border `rgba(157,138,209,.45)`, bg `rgba(157,138,209,.07)`.

### 2.2 How the accent is computed (`accent.js`)

One hex (default `#9d8ad1`) is turned into every accent variable. Port this as-is:

```js
export function applyAccent(hex, root = document.documentElement) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return;
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const mix = (c) => Math.round(c + (255 - c) * 0.18);      // 18% toward white
  const dk = (c) => Math.round(c * 0.58);                    // 58% brightness
  const set = (k, v) => root.style.setProperty(k, v);
  set('--accent', '#' + m[1]);
  set('--accent-rgb', `${r},${g},${b}`);
  set('--accent-dim', `rgba(${r},${g},${b},.14)`);
  set('--accent-glow', `rgba(${r},${g},${b},.35)`);
  set('--accent-text', `rgb(${dk(r)},${dk(g)},${dk(b)})`);   // darker accent for text on LIGHT backgrounds
  set('--accent-hover', `rgb(${mix(r)},${mix(g)},${mix(b)})`);
  set('--on-accent', lum > 0.18 ? '#16141c' : '#ffffff');    // dark ink on light accents, white on dark ones
}
```

Accent may follow the user's live account accent (`accentSource === 'nookara'` uses `liveAccent`) else a saved `accent`. Use `rgba(var(--accent-rgb), .NN)` for every tinted fill/glow.

### 2.3 Light / "pride" variant

Set `data-bg="pride"` on `<html>`. It is a light paper theme (flat white cards with soft shadows, no backdrop blur, rainbow flag stripes instead of ribbons). Token overrides:

```css
:root[data-bg=pride] {
  --paper: #ebe8e3;
  --base: #f4f2ee; --surface: #ffffff; --surface-2: #f7f5f1; --surface-3: #ece9e3; --side: #fbfaf8;
  --line: #e4e0d9; --line-2: #cfcac0; --ink: #1d1b22; --muted: #545159; --dim: #6a6772;
  --up: #17803d; --warn: #9a6a05; --down: #c23b32;
  --glass: rgba(255,255,255,.94); --glass-side: rgba(255,255,255,.86);
  --card-shadow: 0 1px 2px rgba(50,40,30,.08), 0 8px 22px rgba(50,40,30,.09);
  color-scheme: light;
}
/* accent used as TEXT must switch to the darker --accent-text */
:root[data-bg=pride] a, :root[data-bg=pride] .kicker { color: var(--accent-text); }
/* panels: white, shadow instead of blur */
:root[data-bg=pride] .card, :root[data-bg=pride] .menu { background: #fff; backdrop-filter: none; box-shadow: var(--card-shadow); }
:root[data-bg=pride] .menu { box-shadow: 0 18px 40px rgba(50,40,30,.22); }
```

Dark is the primary look; only implement light if the target service needs it.

## 3. Typography

- Body: `13.5px/1.55 var(--font)` (system UI stack), `-webkit-font-smoothing: antialiased`. Compact UI text is 12.5-13px; secondary 11.5-12px.
- Brand / display font: **Archivo** (variable, weights 100-900, `fonts/Archivo.woff2`) and **Archivo Black** (single weight, `fonts/ArchivoBlack.woff2`). Used for the hero headline (`'Archivo Black', 'Archivo', var(--font)`, weight 400, `clamp(30px, 3.4vw, 46px)`, line-height 1.05, letter-spacing -.5px), big ring numbers (30px) and the logo mark letter. The launcher popup uses Archivo 14px as its body font.
- Boot screen (before CSS loads): `"Segoe UI Variable Text", "Segoe UI", sans-serif`, label 12px, `letter-spacing:.14em`, uppercase, `#9a9aa6`.

```css
@font-face { font-family: 'Archivo'; src: url('./fonts/Archivo.woff2') format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'Archivo Black'; src: url('./fonts/ArchivoBlack.woff2') format('woff2'); }
```

| Role | CSS |
|---|---|
| Brand name in header | `font-weight:700; font-size:14.5px; letter-spacing:.2px` (Archivo) |
| Page/thread title (h1) | `15.5px / 650`, single line ellipsis |
| Start-screen heading | `22px / 700; letter-spacing:-.2px` |
| Stat number | `26px / 700; letter-spacing:-.5px` (hero stats 24px, `tabular-nums`) |
| Kicker (accent) | `11px / 700; letter-spacing:1.4px; uppercase; color:var(--accent)` |
| Sub-heading (grey kicker) | same, `color:var(--dim)` (`.sub-h`) |
| Hero kicker | `11.5px / 700; letter-spacing:1.6px; uppercase; color:var(--muted)` |
| Dropdown label | `10.5px / 700; letter-spacing:1.2px; uppercase; color:var(--dim)` |
| Launcher section label | `600 10.5px; letter-spacing:1.2px; uppercase` |
| Table header | `11px; uppercase; letter-spacing:1px; color:var(--dim)` |
| Tag | `600 10px var(--mono); uppercase; letter-spacing:.6px` |
| Mono | `var(--mono)`, 12-12.5px, line-height 1.55-1.65; inline `code` 12.5px |
| Muted helper text | 12-12.5px `color:var(--muted)`; timestamps/sub 11.5px `var(--dim)` |

Weights in use: 400 body, 500 ghost buttons/small rows, 600 labels/buttons/row titles, 650-700 headings, 800 avatar letters.

## 4. Layout and components

```css
html, body, #root { height: 100%; margin: 0; }
body { background: var(--base); color: var(--ink); font: 13.5px/1.55 var(--font); -webkit-font-smoothing: antialiased; overflow: hidden; }
::-webkit-scrollbar { width: 11px; height: 11px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--line-2); border: 2px solid var(--base); }
::selection { background: var(--accent-glow); }
a { color: var(--accent); text-decoration: none; } a:hover { text-decoration: underline; }
button, input, textarea, select { font: inherit; color: inherit; } button { cursor: pointer; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
code { font: 12.5px var(--mono); background: var(--surface-3); border: 1px solid var(--line); padding: 1px 5px; color: #d4d4d8; }
```

App shell: column. Header 50px, then a row of `side (270px) | center (flex) | right (460px)`.

### Header bar and nav

```css
.top { display:flex; align-items:center; gap:12px; height:50px; padding-left:16px; background:var(--surface); border-bottom:1px solid var(--line); flex-shrink:0; }
.brand { display:flex; align-items:center; gap:8px; font-weight:700; font-size:14.5px; }
.brand .mark { width:22px; height:22px; background:var(--accent); color:var(--on-accent); display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-family:'Archivo Black',var(--font); }
.nav { display:flex; gap:2px; margin-left:10px; flex:1; }
.nav button { display:inline-flex; align-items:center; gap:6px; height:34px; padding:0 13px; font-size:13px; color:var(--muted); background:none; border:0; }
.nav button:hover { color:var(--ink); background:var(--surface-2); }
.nav button.on { color:var(--ink); background:var(--surface-3); box-shadow:inset 0 -2px 0 var(--accent); }  /* active = 2px accent underline */
.pill { display:inline-flex; align-items:center; gap:7px; height:28px; padding:0 10px; font-size:12.5px; border:1px solid var(--line-2); background:none; }
.topbtn { display:inline-flex; align-items:center; gap:7px; height:30px; padding:0 10px; font-size:12.5px; color:var(--muted); background:rgba(255,255,255,.03); border:1px solid var(--line-2); }
.topbtn:hover { color:var(--ink); border-color:var(--accent); }
.dot { width:8px; height:8px; display:inline-block; background:var(--dim); }   /* SQUARE status dot */
.dot.up{background:var(--up)} .dot.warn{background:var(--warn)} .dot.down{background:var(--down)} .dot.accent{background:var(--accent)}
```

Tab strips use the same rule: `.tabs button{height:40px;flex:1} .tabs button.on{background:var(--surface-3);box-shadow:inset 0 -2px 0 var(--accent)}`. Segmented control `.seg`: 1px `--line-2` border, buttons 30px tall, selected = solid accent fill + `--on-accent` + weight 600.

### Sidebar and list rows (`.trow`)

```css
.side { width:270px; flex-shrink:0; background:var(--side); border-right:1px solid var(--line); display:flex; flex-direction:column; min-height:0; }
.trow { display:flex; flex-direction:column; gap:1px; width:100%; text-align:left; padding:7px 14px; border:0; background:none; }
.trow:hover { background:var(--surface-2); }
.trow.on { background:var(--surface-3); box-shadow:inset 3px 0 0 var(--accent); }   /* selected = 3px accent bar on the left */
.trow .t1 { display:flex; align-items:center; gap:7px; font-size:13px; overflow:hidden; }
.trow .t2 { display:flex; gap:6px; font-size:11.5px; color:var(--dim); padding-left:15px; }
.side-scroll button:hover { transform:translateX(2px); }      /* tiny nudge on hover */
.settings-nav { width:230px; background:var(--side); border-right:1px solid var(--line); padding:12px 0; }
.settings-nav button { display:block; width:100%; text-align:left; padding:8px 18px; background:none; border:0; color:var(--muted); }
.settings-nav button.on { background:var(--surface-3); color:var(--ink); box-shadow:inset 3px 0 0 var(--accent); }
```

### Buttons

```css
.btn { display:inline-flex; align-items:center; justify-content:center; gap:7px; height:32px; padding:0 13px; background:var(--accent); color:var(--on-accent); border:1px solid var(--accent); font-weight:600; font-size:13px; white-space:nowrap; }
.btn:hover { filter:brightness(1.08); }
.btn.ghost { background:none; color:var(--ink); border-color:var(--line-2); font-weight:500; }
.btn.ghost:hover { border-color:var(--accent); background:var(--surface-2); filter:none; }
.btn.small { height:28px; padding:0 10px; font-size:12.5px; }
.btn.warn { border-color:var(--warn); color:var(--warn); }
.btn:disabled { opacity:.5; cursor:default; }
.stop-btn { background:var(--down)!important; border-color:var(--down)!important; color:#1a0b0b!important; }
.iconbtn { width:32px; height:30px; background:none; border:0; color:var(--muted); display:inline-flex; align-items:center; justify-content:center; }
.iconbtn:hover { color:var(--ink); background:var(--surface-3); } .iconbtn.on { color:var(--accent); }
.btn:active, .pill:active, .iconbtn:active, .chip:active, .switch:active { transform:scale(.96); }
button { transition: background-color .15s var(--ease), border-color .15s var(--ease), color .15s var(--ease), box-shadow .2s var(--ease), transform .12s var(--ease), opacity .15s; }
```

### Cards, chips, tags, kbd

```css
.card { background:var(--surface); border:1px solid var(--line); padding:18px 20px; min-width:0;
        transition: border-color .2s var(--ease), transform .25s var(--ease), box-shadow .25s var(--ease); }
.card-h { display:flex; align-items:center; gap:10px; margin-bottom:14px; min-height:24px; }  /* contains a .kicker */
.stat:hover { border-color:var(--line-2); transform:translateY(-2px); box-shadow:0 10px 24px rgba(0,0,0,.25); }
.chip { display:inline-flex; align-items:center; gap:5px; font-size:11.5px; padding:1px 8px; background:var(--surface-3); border:1px solid var(--line-2); color:var(--muted); }
.tag  { font:600 10px var(--mono); text-transform:uppercase; letter-spacing:.6px; padding:1px 5px; border:1px solid var(--line-2); color:var(--muted); }
kbd   { font:10.5px var(--mono); color:var(--dim); border:1px solid var(--line-2); padding:0 5px; }   /* launcher: 1px rgba(255,255,255,.12) border */
.bar{height:4px;background:var(--surface-3)} .bar>div{height:4px;background:var(--accent)}
.empty { color:var(--dim); padding:30px; text-align:center; }
```

Dashboard grid: `.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}`, page padding `22px 24px 32px`, section gap 16-18px, max content width 1360px (chat column 860px, start screen 680px).

### Inputs and dropdowns

```css
.field { display:flex; flex-direction:column; gap:5px; font-size:12px; color:var(--muted); }
.field input, .field select, .input { height:34px; background:var(--base); border:1px solid var(--line-2); color:var(--ink); padding:0 9px; font-size:13px; outline:none; transition:border-color .15s var(--ease), box-shadow .2s var(--ease); }
.input:focus, .field input:focus { border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-dim); }
.dd-btn { display:flex; align-items:center; gap:8px; width:100%; height:34px; padding:0 10px; background:var(--surface); border:1px solid var(--line-2); text-align:left; }
.dd-btn:hover, .dd-btn.open { border-color:var(--accent); } .dd-btn:hover { background:var(--surface-2); }
.dd-menu { position:absolute; top:100%; left:0; margin-top:4px; min-width:100%; width:max-content; max-width:340px; max-height:280px; overflow-y:auto; background:var(--surface); border:1px solid var(--line-2); box-shadow:0 18px 40px rgba(0,0,0,.5); z-index:30; animation:pop .16s var(--ease) both; transform-origin:top left; }
.menu .mrow { display:flex; align-items:center; gap:10px; width:100%; padding:8px 12px; border:0; background:none; text-align:left; }
.menu .mrow:hover { background:var(--surface-2); } .menu .mrow.on { background:var(--surface-3); box-shadow:inset 3px 0 0 var(--accent); }
```

Switch (toggle, square):

```css
.switch { position:relative; width:38px; height:20px; background:var(--surface-3); border:1px solid var(--line-2); padding:0; transition:background .2s var(--ease), border-color .2s var(--ease); }
.switch span { position:absolute; top:2px; left:2px; width:14px; height:14px; background:var(--muted); transition:transform .28s var(--spring), background .2s; }
.switch.on { background:var(--accent); border-color:var(--accent); }
.switch.on span { transform:translateX(18px); background:var(--on-accent); }
.switch:active span { width:17px; }
```

### Settings rows (`.nrow`) and collapsible categories

```css
.nrow { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:10px 0; border-top:1px solid #232327; }
.nrow:first-child, .kicker + .nrow { border-top:0; }
.nrow > div:first-child { display:flex; flex-direction:column; min-width:0; }   /* label + description stacked */
.nrow b { font-weight:600; } .nrow span { font-size:12.5px; color:var(--muted); }
.ncat-h { display:flex; align-items:center; gap:8px; width:100%; padding:9px 0; background:none; border:0; font-weight:600; }
.collapse { display:grid; grid-template-rows:0fr; opacity:0; transition:grid-template-rows .24s var(--ease), opacity .2s var(--ease); }
.collapse.open { grid-template-rows:1fr; opacity:1; } .collapse > div { overflow:hidden; min-height:0; }
.chev { transition:transform .2s var(--ease); } .chev.open { transform:rotate(90deg); }
```

### Modals (`.sm-back` / `.sm`)

```css
.sm-back { position:fixed; inset:0; z-index:80; background:rgba(8,8,12,.55); backdrop-filter:blur(6px); display:grid; place-items:center; animation:sm-fade .18s ease; }
.sm-back.closing { animation:sm-fade .16s ease reverse forwards; }
.sm { width:min(1120px, calc(100vw - 80px)); height:min(820px, calc(100vh - 90px)); background:var(--surface); border:1px solid var(--line-2); box-shadow:0 30px 90px rgba(0,0,0,.55); display:flex; flex-direction:column; animation:sm-in .24s cubic-bezier(.2,.9,.25,1); }
.sm-h { display:flex; align-items:center; justify-content:space-between; padding:12px 14px 12px 18px; border-bottom:1px solid var(--line); font-size:15px; }
.sm-x { width:30px; height:30px; display:grid; place-items:center; background:none; border:0; color:var(--muted); }
.sm-x:hover { background:var(--surface-2); color:var(--ink); }
@keyframes sm-fade { from { opacity:0; } }
@keyframes sm-in { from { opacity:0; transform:translateY(10px) scale(.985); } }
```

Small dialog: `.sm.cm { width:min(560px, calc(100vw - 60px)); height:auto; }`. Full-screen viewer backdrop: `rgba(8,8,10,.86)` + `blur(6px)`.

### Toasts and chat bits

```css
.toast { position:fixed; bottom:18px; left:50%; transform:translateX(-50%); background:var(--surface-3); border:1px solid var(--line-2); border-left:3px solid var(--down); padding:10px 14px; max-width:560px; z-index:50; box-shadow:0 14px 30px rgba(0,0,0,.5); animation:toast-in .3s var(--spring) both; }
/* info toast variant: border-left:3px solid var(--accent) */
@keyframes toast-in { from { opacity:0; transform:translate(-50%,16px); } to { opacity:1; transform:translate(-50%,0); } }
.m-user { align-self:flex-end; max-width:80%; background:var(--surface-3); border:1px solid var(--line-2); padding:9px 13px; }
.m-error { border:1px solid rgba(248,113,113,.4); background:rgba(248,113,113,.07); color:#fecaca; padding:8px 12px; }
.tools { border:1px solid var(--line); background:var(--surface); font-size:12.5px; }
.tool-row { display:flex; align-items:center; gap:9px; padding:6px 12px; width:100%; }
.m-text pre { background:var(--base); border:1px solid var(--line); padding:10px 12px; font:12.5px/1.6 var(--mono); }
.box { background:var(--surface); border:1px solid var(--line-2); position:relative; }       /* composer */
.box textarea { width:100%; resize:none; background:none; border:0; outline:none; padding:12px 14px; min-height:52px; max-height:240px; }
.box-bar { display:flex; align-items:center; gap:6px; padding:6px 8px; border-top:1px solid var(--line); }
```

### Glass panels (only when the wallpaper is on, `.app:not(.no-wall)`)

```css
.app { position:relative; isolation:isolate; }
.app:not(.no-wall) { background:transparent; }
body:has(.app:not(.no-wall)) { background:#131317; }
.app:not(.no-wall) .top  { background:rgba(26,26,30,.66); backdrop-filter:blur(18px) saturate(1.3); }
.app:not(.no-wall) .card, .app:not(.no-wall) .tools, .app:not(.no-wall) .box { background:var(--glass); backdrop-filter:blur(16px) saturate(1.2); }
.app:not(.no-wall) .side, .app:not(.no-wall) .right, .app:not(.no-wall) .settings-nav { background:var(--glass-side); backdrop-filter:blur(18px) saturate(1.2); }
```

Menus, modals and dropdowns stay opaque `var(--surface)` (no blur). Hero card: two radial accent/status glows + `linear-gradient(to bottom, rgba(20,20,24,.55), rgba(10,10,12,.85))`, 3px left status bar (`::before`), `blur(16px) saturate(1.2)`.

### Launcher (Spotlight-style popup)

Width 720px, bg `rgb(14,14,17)`, border `1px solid rgba(255,255,255,.1)`, shadow `0 18px 40px rgba(0,0,0,.55), 0 0 0 1px rgba(0,0,0,.4)`, 2px top line `linear-gradient(90deg, var(--accent), rgba(var(--accent-rgb), .1))`, input 21px, icon tile 36px (`rgba(255,255,255,.06)`; accent fill in chat mode), list row `padding:6px 8px`, selected row `rgba(var(--accent-rgb),.14)` with a 2px accent bar at left, footer bg `rgba(0,0,0,.25)` 11px `--dim`. Opens with `translateY(-12px) scale(.96)` over .26s `cubic-bezier(.16,1,.3,1)`, closes in .12s.

## 5. Signature effects

### 5.1 Wallpaper: blurred ribbons

Markup (`wallpaper.jsx`): a fixed, behind-everything div with one SVG of three fat round-capped strokes and two ellipses.

```html
<div class="wallpaper" aria-hidden="true">
  <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
    <path class="w-a" d="M-120 760 C 260 560, 620 900, 980 640 S 1580 360, 1760 520" />
    <path class="w-b" d="M-80 300 C 300 120, 700 420, 1060 240 S 1500 40, 1700 160" />
    <path class="w-c" d="M200 1080 C 520 820, 900 1000, 1260 780 S 1600 700, 1800 820" />
    <ellipse class="w-d" cx="1320" cy="180" rx="380" ry="200" />
    <ellipse class="w-e" cx="180" cy="880" rx="420" ry="220" />
  </svg>
</div>
```

```css
.wallpaper { position:fixed; inset:0; z-index:-1; pointer-events:none; overflow:hidden;
  background: radial-gradient(120% 90% at 80% 0%, #1b1a22 0%, transparent 60%), linear-gradient(165deg, #131317 0%, #17161c 55%, #121215 100%); }
.wallpaper svg { position:absolute; inset:-8%; width:116%; height:116%; filter:blur(46px) saturate(1.15); opacity:.9; }
.wallpaper path { fill:none; stroke-linecap:round; transition:stroke .7s var(--ease); }
.wallpaper .w-a { stroke:rgba(var(--accent-rgb), .30); stroke-width:120; }
.wallpaper .w-b { stroke:rgba(96,140,220,.16); stroke-width:90; }
.wallpaper .w-c { stroke:rgba(var(--accent-rgb), .16); stroke-width:160; }
.wallpaper .w-d { fill:rgba(var(--accent-rgb), .14); }
.wallpaper .w-e { fill:rgba(70,110,200,.12); }
.wallpaper::after { content:''; position:absolute; inset:0; background:radial-gradient(130% 100% at 50% 40%, transparent 55%, rgba(0,0,0,.45) 100%); }  /* vignette */
/* optional slow drift (setup screen, 26s) */
.wallpaper svg { animation: su-drift 26s ease-in-out infinite alternate; }
@keyframes su-drift { to { transform: translate3d(-2.5%,1.5%,0) scale(1.04); } }
```

Small popups use the same idea inside the panel: blur 20px, ribbons `stroke-width` 54/40/60, 18s `gl-drift` (`translate3d(-4%,3%,0) scale(1.05)`), plus a top-to-bottom dark scrim `rgba(14,14,18,.10) -> rgba(14,14,18,.55)`.

### 5.2 Spinning rainbow gradient border (`ag-spin`)

A conic gradient masked to a 1.5px ring on a `::after`, with the angle animated through a registered `@property`. Used on the composer when it has focus (3.2s), on the "New session" button on hover (2.6s), on the launcher while an agent works (2.6s, 2px ring) and on pending question cards (4s).

```css
@property --ag { syntax:'<angle>'; inherits:false; initial-value:0deg; }
.box { position:relative; transition:border-color .3s ease, box-shadow .4s ease; }
.box::after { content:''; position:absolute; inset:-1px; padding:1.5px; pointer-events:none; opacity:0; transition:opacity .35s ease;
  background:conic-gradient(from var(--ag), #c9a7ff, #ff9ec7, #7cc7ff, #adffaf, #c9a7ff);
  -webkit-mask:linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite:xor; mask-composite:exclude; }
.box:focus-within { border-color:transparent; box-shadow:0 0 18px rgba(201,167,255,.18); }
.box:focus-within::after { opacity:1; animation:ag-spin 3.2s linear infinite; }
@keyframes ag-spin { to { --ag:360deg; } }
@media (prefers-reduced-motion: reduce) { .box:focus-within::after { animation:none; } }
```

"New session" button (hover/active state): label becomes rainbow text, the button goes dark, ring spins, icon turns pink and rotates 90deg.

```css
.new-session { position:relative; transition:box-shadow .3s ease, border-color .3s ease; }
.new-session::after { content:''; position:absolute; inset:-1px; padding:1.5px; pointer-events:none; opacity:0; transition:opacity .3s ease;
  background:conic-gradient(from var(--ag), #c9a7ff, #ff9ec7, #7cc7ff, #adffaf, #c9a7ff);
  -webkit-mask:linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; }
.new-session:hover:not(:disabled)::after, .new-session.on::after { opacity:1; animation:ag-spin 2.6s linear infinite; }
.new-session:hover:not(:disabled), .new-session.on { box-shadow:0 0 18px rgba(201,167,255,.3); }
.btn.new-session:hover:not(:disabled), .btn.new-session.on { background:var(--surface-2); border-color:transparent; }
.new-session svg { transition:transform .35s var(--spring), color .3s; }
.new-session:hover:not(:disabled) svg { color:#ff9ec7; transform:rotate(90deg); }
```

"Agent is at work" glow on a container (launcher): ring `.lx::after{inset:0;padding:2px}` spinning 2.6s, plus
`box-shadow:0 18px 40px rgba(0,0,0,.55), 0 0 22px rgba(201,167,255,.35), 0 0 0 1px rgba(0,0,0,.4)` breathing to `0 0 30px rgba(255,158,199,.38)` via `ag-breathe 2.6s ease-in-out infinite`.

Fallback if `@property` is unsupported: rotate a larger pseudo-element holding a plain `conic-gradient`, clipped by `overflow:hidden` on the parent.

### 5.3 Rainbow flowing text (`.al-text`, `.run-text`)

```css
.al-text, .run-text, .new-session:hover:not(:disabled) span, .new-session.on span {
  background:linear-gradient(90deg, #c9a7ff, #ff9ec7, #7cc7ff, #adffaf, #c9a7ff); background-size:250% 100%;
  -webkit-background-clip:text; background-clip:text; color:transparent; animation:rainbow-flow 2.6s linear infinite; }
.al-text { font-weight:600; }
@keyframes rainbow-flow { to { background-position:-250% 0; } }
```

Text content is e.g. `Thinking...`, `Writing...`, `Reading...`, `Searching...`, `Running a command...`, `Browsing...`, `Planning...`, `Designing...`.

### 5.4 Letter-by-letter rainbow fade-in (`.nl`, `letter-in`)

Each letter of newly streamed text gets its own span with a staggered delay and a random glow colour; it blurs in lit up, then settles to normal text colour. Spaces stay plain text.

```css
@keyframes letter-in {
  0%  { opacity:0; filter:blur(4px); color:var(--g); text-shadow:0 0 12px var(--g); }
  35% { opacity:1; filter:blur(0);   color:var(--g); text-shadow:0 0 10px var(--g); }
}                                           /* end state = element's own colour, no shadow */
.nl { animation:letter-in .6s cubic-bezier(.2,.7,.2,1) both; }
```
```js
const GLOW = ['#ff9ec7', '#ffb38a', '#c9a7ff', '#8ec5ff', '#9df0d0'];
function Letters({ text, id }) {
  const step = Math.min(14, 320 / Math.max(1, text.length));   // ms between letters, whole chunk <= ~320ms
  let n = 0;
  return <span>{[...text].map((ch, i) => /\s/.test(ch) ? ch
    : <span key={i} className="nl" style={{ animationDelay: `${Math.round(n++ * step)}ms`, '--g': GLOW[(id + i) % GLOW.length] }}>{ch}</span>)}</span>;
}
```
Only the newest chunk is wrapped; unwrap it after ~950ms so old text is plain and selectable. A simpler block fade is `@keyframes tok-in { from { opacity:0; filter:blur(3px); } to { opacity:1; filter:none; } }`.

### 5.5 Morphing outline loader

Two loaders, same idea: a square outline with a rotating rainbow stroke gradient that morphs between shapes.

- **Big boot loader** (`index.html`, 96px, label "Warming up Hearth" 12px uppercase `.14em`): SVG `viewBox="0 0 120 126"`. A `linearGradient` (`var(--accent, #a78bfa)` -> `#7cc4ff` -> `#f0a8ff`) whose `gradientTransform` rotates 360deg over 3s. A path with the same 8 points morphs by SMIL `<animate attributeName="d">` square -> octagon -> diamond -> bracket `[` -> square over 5.6s (`calcMode="spline" keySplines=".6 0 .2 1"`), while the group rotates 0/0/90/90/180deg. Two copies of the path: a blurred glow (`stroke-width 7`, opacity .55, `feGaussianBlur stdDeviation 3.2`) and the crisp one (`stroke-width 3.5`, fill `rgba(255,255,255,.03)`, miter joins). Inside: a white `>` prompt (stroke 5) drawn by `stroke-dashoffset` 40 -> 0 over 2.8s, a blinking gradient cursor block, and four little gradient "keys" dropping in with 0.18s stagger.
- **Small activity loader** (`agent-loader.jsx`, 20px, `viewBox="-2 -2 28 28"`): all shapes are resampled to the same number (28) of points so CSS can morph `d` between them:

```css
.al { flex-shrink:0; overflow:visible; }
.al path { fill:none; stroke-linejoin:round; stroke-linecap:round; transition:d .55s cubic-bezier(.6,0,.2,1); }
.al .al-line { stroke-width:1.9; }
.al .al-glow { stroke-width:4; opacity:.45; filter:blur(2.2px); }
.al.al-think { animation:al-turn 3.6s cubic-bezier(.6,0,.2,1) infinite; transform-origin:50% 50%; }
@keyframes al-turn { 0%,30% { transform:rotate(0); } 50%,80% { transform:rotate(90deg); } 100% { transform:rotate(180deg); } }
```
  Stroke gradient: `#c9a7ff` -> `#7cc7ff` (.5) -> `#ff9ec7`, rotating 2.4s. The outline switches to the tool: pencil (writing, scribble .9s), page (reading), terminal, magnifier (search, peek 1.6s), globe, hexagon (agents), set square (design, tilt 1.8s). While idle it cycles square, octagon, diamond, bracket every 900ms. Use `style={{ d: 'path("...")' }}` so CSS `transition: d` animates (Chromium only). If the target browser lacks that, use SMIL like the boot loader.

### 5.6 Entrance animations

```css
@keyframes rise     { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:none; } }
@keyframes fade     { from { opacity:0; } to { opacity:1; } }
@keyframes pop      { from { opacity:0; transform:translateY(6px) scale(.97); } to { opacity:1; transform:none; } }
@keyframes slide-l  { from { opacity:0; transform:translateX(-10px); } to { opacity:1; transform:none; } }
@keyframes slide-r  { from { opacity:0; transform:translateX(24px); } to { opacity:1; transform:none; } }
@keyframes grow-y   { from { transform:scaleY(0); } to { transform:none; } }
@keyframes start-in { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
@keyframes btn-swap { from { opacity:0; transform:scale(.7); } to { opacity:1; transform:none; } }

.view { animation:fade .28s var(--ease) both; }                       /* switching tabs */
.page-in > * { animation:rise .45s var(--ease) both; }                /* page sections stagger */
.page-in > *:nth-child(2){animation-delay:.05s} .page-in > *:nth-child(3){animation-delay:.1s}
.page-in > *:nth-child(4){animation-delay:.15s} .page-in > *:nth-child(n+5){animation-delay:.2s}
.start-in { animation:start-in .45s var(--ease) both; }
.menu { animation:pop .18s var(--ease) both; transform-origin:bottom left; }
.right { animation:slide-r .3s var(--ease) both; }                     /* side panel */
.comp, .feed-row, .krow, .trow.in { animation:slide-l .3s var(--ease) both; }   /* list rows */
.msgs-in > .enter { animation:rise .3s var(--ease) backwards; }
.days span { transform-origin:bottom; animation:grow-y .5s var(--spring) both; } /* bars, +12ms stagger each */
.approval.pending::after { content:''; position:absolute; inset:-1px; border:1px solid var(--accent); animation:perm-ring 1s var(--ease) .1s 1 both; }
@keyframes perm-ring { 0% { opacity:.9; } 100% { opacity:0; } }
```

Timings: hovers .15-.2s, entrances .25-.45s, modals .24s, theme/accent crossfade .7s. Easing is `--ease` almost everywhere; `--spring` for toggles, icons, toasts, bars.

### 5.7 Reduced motion

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration:1ms !important; animation-delay:0s !important; transition-duration:1ms !important; }
}
/* and explicitly stop the looping effects: */
@media (prefers-reduced-motion: reduce) { .al, .al-text, .run-text, .new-session span, .new-session::after { animation:none !important; } }
```

## 6. Icons

- Lucide-style, 24x24 viewBox, outline only: `fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round`. Rendered at 15px (`.ic`) in UI chrome; 16-20px in buttons, 30px tiles for quick actions. In the small popups (`glass.css`) caps are `square` and joins `miter`.
- Colour via `currentColor`: `--muted` by default, `--ink` on hover, `--accent` when active.
- Drawn inline as SVG (a `P` map of name -> paths, `<Icon name="plus" />`). Use the real `lucide` set (https://lucide.dev) for anything missing. NEVER emoji, never icon fonts.
- Icon tiles: 30-38px square filled with `var(--accent)` and `color:var(--on-accent)`; hover `transform:rotate(-8deg) scale(1.06)` with `--spring`.
- Spinner: the `loader` icon with `animation: spin 1s linear infinite; color: var(--accent)`.
- App mark (`mark.jsx`): 512 viewBox, dark tile `#151517` with `rx=108` (the ONLY rounded corner in the brand), radial glow from bottom-right in the accent colour (`stop-opacity .75 -> 0`), a white `>` chevron (stroke 64, square caps, points `138,146 282,256 138,366`) and an accent block cursor (`x300 y334 w114 h44`).

## 7. Rules

Do:
- Sharp, square corners on every element, including avatars, switches, dots, chips, inputs and progress bars. Enforce with `*{border-radius:0!important}` (the app icon is the only exception).
- Borders do the structuring: 1px `--line` for panels, 1px `--line-2` for controls. Selected = `--surface-3` + 3px inset accent bar on the left (lists) or 2px inset accent underline (tabs).
- One accent colour, driven by `--accent` / `--accent-rgb`; derive tints with `rgba(var(--accent-rgb), .08-.3)`. Text on accent fills uses `--on-accent`.
- Rainbow gradients (`#c9a7ff #ff9ec7 #7cc7ff #adffaf`) ONLY mean "an AI/agent is active" or a primary "new" action hover. Keep them rare.
- Status colours are fixed: green `#4ade80`, yellow `#facc15`, red `#f87171`; tinted fills at .07-.09 alpha with .35-.45 alpha borders.
- Hover feedback everywhere (colour/background .15s), press = `scale(.96)`, short entrance animations, honour `prefers-reduced-motion`.
- Short plain UI text: verbs like "New session", "Stop", "Save"; sentence case; helper text one line in `--muted`; ellipsis for overflow. Kicker/section labels uppercase with wide tracking. Ellipsis "..." after live status words ("Thinking...").
- Keep glass restrained: blur 16-18px with `saturate(1.2-1.3)` on big panels, opaque menus and modals.

Don't:
- No `border-radius`, no pill shapes, no round avatars, no round toggles.
- No emoji anywhere (UI, buttons, status, empty states). Use SVG icons.
- No pure black or pure white surfaces in dark mode; no bright borders (keep them within `--line` / `--line-2`).
- No drop-shadow on flat cards in dark mode (shadows only on floating things: menus, modals, toasts; e.g. `0 18px 40px rgba(0,0,0,.5)`).
- No looping animation except the agent-working effects and spinners.
- No long marketing-style copy, exclamation marks or chat-bubble roundness.

## 8. Quick reference

| Thing | Value |
|---|---|
| Header height | 50px (window buttons 46px wide) |
| Sidebar / right panel / settings nav | 270px / 460px / 230px |
| Button / input / dropdown height | 32px / 34px / 34px (small button 28px, compact dd 28px) |
| Body size | 13.5px, line-height 1.55 |
| Card padding | 18px 20px; grid gap 12-18px |
| Default shadow (floating) | `0 14px 30px rgba(0,0,0,.5)` toast, `0 18px 40px rgba(0,0,0,.5)` menu, `0 30px 90px rgba(0,0,0,.55)` modal |
| Modal backdrop | `rgba(8,8,12,.55)` + `blur(6px)` |
| Focus ring | `2px solid var(--accent)`, offset 1px; inputs also `0 0 0 3px var(--accent-dim)` |
| Rainbow | `#c9a7ff, #ff9ec7, #7cc7ff, #adffaf, #c9a7ff` |
| Loader gradient (SVG) | `#c9a7ff -> #7cc7ff -> #ff9ec7`, rotate 2.4s |
| Default accent | `#9d8ad1` (rgb 157,138,209) |

## 9. Minimal starter (one HTML file)

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hearth look</title>
<style>
@property --accent { syntax: '<color>'; inherits: true; initial-value: #9d8ad1; }
@property --ag { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
*, *::before, *::after { box-sizing: border-box; border-radius: 0 !important; }
:root {
  --base:#151517; --surface:#1c1c20; --surface-2:#212125; --surface-3:#27272c; --side:#1a1a1d;
  --line:#292930; --line-2:#35353d; --ink:#e7e7ea; --muted:#a1a1aa; --dim:#8e8e98;
  --accent:#9d8ad1; --accent-rgb:157,138,209; --accent-dim:rgba(157,138,209,.14); --accent-glow:rgba(157,138,209,.35);
  --on-accent:#16141c; --up:#4ade80; --warn:#facc15; --down:#f87171;
  --font:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  --mono:Consolas,"Cascadia Code","SFMono-Regular",Menlo,monospace;
  --glass:rgba(28,28,32,.74); --ease:cubic-bezier(.2,.8,.25,1); --spring:cubic-bezier(.2,.9,.3,1.25);
  color-scheme: dark; transition: --accent .7s var(--ease);
}
html, body { height:100%; margin:0; }
body { background:#131317; color:var(--ink); font:13.5px/1.55 var(--font); -webkit-font-smoothing:antialiased; }
::selection { background:var(--accent-glow); }
:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
a { color:var(--accent); text-decoration:none; }
button { font:inherit; color:inherit; cursor:pointer; transition:background-color .15s var(--ease), border-color .15s var(--ease), color .15s var(--ease), transform .12s var(--ease), box-shadow .2s var(--ease); }

/* wallpaper */
.wallpaper { position:fixed; inset:0; z-index:-1; pointer-events:none; overflow:hidden;
  background:radial-gradient(120% 90% at 80% 0%, #1b1a22 0%, transparent 60%), linear-gradient(165deg,#131317 0%,#17161c 55%,#121215 100%); }
.wallpaper svg { position:absolute; inset:-8%; width:116%; height:116%; filter:blur(46px) saturate(1.15); opacity:.9; }
.wallpaper path { fill:none; stroke-linecap:round; }
.w-a { stroke:rgba(var(--accent-rgb),.30); stroke-width:120; } .w-b { stroke:rgba(96,140,220,.16); stroke-width:90; }
.w-c { stroke:rgba(var(--accent-rgb),.16); stroke-width:160; }
.wallpaper::after { content:''; position:absolute; inset:0; background:radial-gradient(130% 100% at 50% 40%, transparent 55%, rgba(0,0,0,.45) 100%); }

/* header */
.top { display:flex; align-items:center; gap:12px; height:50px; padding:0 16px; background:rgba(26,26,30,.66); backdrop-filter:blur(18px) saturate(1.3); border-bottom:1px solid var(--line); }
.brand { display:flex; align-items:center; gap:8px; font-weight:700; font-size:14.5px; }
.mark { width:22px; height:22px; background:var(--accent); color:var(--on-accent); display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:800; }
.kicker { font-size:11px; font-weight:700; letter-spacing:1.4px; text-transform:uppercase; color:var(--accent); }

/* buttons */
.btn { display:inline-flex; align-items:center; justify-content:center; gap:7px; height:32px; padding:0 13px; background:var(--accent); color:var(--on-accent); border:1px solid var(--accent); font-weight:600; font-size:13px; }
.btn:hover { filter:brightness(1.08); } .btn:active { transform:scale(.96); }
.btn.ghost { background:none; color:var(--ink); border-color:var(--line-2); font-weight:500; }
.btn.ghost:hover { border-color:var(--accent); background:var(--surface-2); filter:none; }

/* card + input */
.page { max-width:900px; margin:0 auto; padding:24px; display:flex; flex-direction:column; gap:16px; }
.card { background:var(--glass); backdrop-filter:blur(16px) saturate(1.2); border:1px solid var(--line); padding:18px 20px; animation:rise .45s var(--ease) both; }
.input { height:34px; background:var(--base); border:1px solid var(--line-2); color:var(--ink); padding:0 9px; font:inherit; outline:none; width:100%; }
.input:focus { border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-dim); }
@keyframes rise { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:none; } }

/* rainbow ring: add class "ring" to any position:relative box; "ring on" to run it */
.ring { position:relative; }
.ring::after { content:''; position:absolute; inset:-1px; padding:1.5px; pointer-events:none; opacity:0; transition:opacity .35s ease;
  background:conic-gradient(from var(--ag), #c9a7ff, #ff9ec7, #7cc7ff, #adffaf, #c9a7ff);
  -webkit-mask:linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; }
.ring:focus-within::after, .ring.on::after { opacity:1; animation:ag-spin 3.2s linear infinite; }
@keyframes ag-spin { to { --ag:360deg; } }

/* rainbow text */
.run-text { background:linear-gradient(90deg,#c9a7ff,#ff9ec7,#7cc7ff,#adffaf,#c9a7ff); background-size:250% 100%;
  -webkit-background-clip:text; background-clip:text; color:transparent; font-weight:600; animation:rainbow-flow 2.6s linear infinite; }
@keyframes rainbow-flow { to { background-position:-250% 0; } }

/* letters */
.nl { animation:letter-in .6s cubic-bezier(.2,.7,.2,1) both; }
@keyframes letter-in {
  0% { opacity:0; filter:blur(4px); color:var(--g); text-shadow:0 0 12px var(--g); }
  35% { opacity:1; filter:blur(0); color:var(--g); text-shadow:0 0 10px var(--g); }
}

@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration:1ms !important; animation-delay:0s !important; transition-duration:1ms !important; } }
</style>
</head>
<body>
<div class="wallpaper" aria-hidden="true">
  <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
    <path class="w-a" d="M-120 760 C 260 560, 620 900, 980 640 S 1580 360, 1760 520"/>
    <path class="w-b" d="M-80 300 C 300 120, 700 420, 1060 240 S 1500 40, 1700 160"/>
    <path class="w-c" d="M200 1080 C 520 820, 900 1000, 1260 780 S 1600 700, 1800 820"/>
  </svg>
</div>
<header class="top"><div class="brand"><span class="mark">&gt;_</span>Hearth</div></header>
<main class="page">
  <section class="card">
    <div class="kicker">New session</div>
    <p>Square corners, glass panels, one accent.</p>
    <div class="ring" style="margin:12px 0"><input class="input" placeholder="Ask something..."></div>
    <button class="btn">Start</button> <button class="btn ghost">Cancel</button>
    <p><span class="run-text">Thinking...</span></p>
  </section>
</main>
</body>
</html>
```

To change the accent at runtime call `applyAccent('#ff7ad9')` (section 2.2); everything above uses `--accent`, `--accent-rgb` and `--on-accent`, so the wallpaper, buttons and glows follow.
