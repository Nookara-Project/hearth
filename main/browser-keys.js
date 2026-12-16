// Keys an agent may press in a page, as CDP key events.
const NAMED = {
  Enter: [13, '\r'], Escape: [27], Tab: [9], Backspace: [8], Delete: [46], Space: [32, ' '],
  ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39], Home: [36], End: [35], PageUp: [33], PageDown: [34],
};
const ALIAS = { esc: 'Escape', return: 'Enter', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', del: 'Delete', spacebar: 'Space', ' ': 'Space', pgup: 'PageUp', pgdn: 'PageDown' };
const MOD = { alt: 1, ctrl: 2, control: 2, shift: 8 };
export const KEY_HELP = 'Enter, Escape, Tab, Backspace, Delete, Space, ArrowUp/Down/Left/Right, Home, End, PageUp, PageDown; add Shift+, Ctrl+ or Alt+ (e.g. "Shift+Tab", "Ctrl+A")';
// "Shift+Tab" -> { down, up } CDP params, or throws.
export function parseKey(spec) {
  const parts = String(spec || '').split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > 3) throw new Error('Say which key, e.g. "Escape" or "Shift+Tab"');
  let mods = 0;
  for (const m of parts.slice(0, -1)) { const v = MOD[m.toLowerCase()]; if (!v) throw new Error(`Unknown modifier "${m}". Use Shift, Ctrl or Alt.`); mods |= v; }
  let k = parts[parts.length - 1];
  k = ALIAS[k.toLowerCase()] || Object.keys(NAMED).find((n) => n.toLowerCase() === k.toLowerCase()) || k;
  let key, code, vk, text;
  if (NAMED[k]) { [vk, text] = NAMED[k]; key = k === 'Space' ? ' ' : k; code = k; }
  else if (/^[a-z0-9]$/i.test(k) && (mods & 3)) { key = k.toLowerCase(); vk = k.toUpperCase().charCodeAt(0); code = /\d/.test(k) ? 'Digit' + k : 'Key' + k.toUpperCase(); }
  else throw new Error(`Can't press "${spec}". Keys: ${KEY_HELP}. To type text use browser_type.`);
  if (mods & 3) text = undefined; // Ctrl/Alt combos type nothing
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods };
  return { label: parts.join('+'), down: { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text, unmodifiedText: text } : {}) }, up: { type: 'keyUp', ...base } };
}
