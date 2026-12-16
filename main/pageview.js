// Turns a browser snapshot ({ url, title, text, elements, scroll }) into what the
// agent reads. browser_snapshot gets the whole page; every other browser action
// gets a short view: what changed in the text since the last look at the same
// page, and only the elements on screen now. Works with the Hearth
// Browser; elements without inView are treated as on screen.
const last = new Map(); // tab key -> { url, lines: Set<string> }
const TEXT_FULL = 14000, TEXT_NEW_PAGE = 3000, TEXT_DIFF = 2500;

const line = (e) => `[${e.ref}] ${e.kind}${e.label ? ' "' + e.label + '"' : ''}${e.href ? ' -> ' + e.href : ''}${e.disabled ? ' (disabled)' : ''}${e.secret ? ' (password: the user types this)' : ''}`;
const cut = (s, n) => (s.length > n ? s.slice(0, n) + `\n... (${s.length - n} more characters: browser_snapshot has the whole page)` : s);
const where = (sc) => (sc ? `Scrolled to ${sc.y} of ${sc.height} px (the window shows ${sc.view} px).` : '');
const lineSet = (text) => new Set(String(text || '').split('\n').map((l) => l.trim()).filter(Boolean));

export function render(snap, mode, key = 'tab') {
  if (!snap || typeof snap !== 'object' || snap.error) return snap?.error ? `${snap.title || ''} ${snap.url || ''}\n${snap.error}` : snap;
  const k = String(snap.tab ?? key);
  const prev = last.get(k);
  const lines = lineSet(snap.text);
  last.set(k, { url: snap.url, lines });
  const els = snap.elements || [];
  const onScreen = els.filter((e) => e.inView !== false);
  const head = `Page: ${snap.title || '(no title)'}\nURL: ${snap.url}\n${where(snap.scroll)}`;

  if (mode === 'full') {
    return `${head}\n\nText of the whole page:\n${cut(snap.text || '', TEXT_FULL)}\n\nElements on the whole page (${els.length}; * = on screen now). Use the number as ref:\n${els.map((e) => (e.inView !== false ? '* ' : '  ') + line(e)).join('\n') || '(none)'}`;
  }

  const offCount = els.length - onScreen.length;
  const elsPart = `Elements on screen now (${onScreen.length}). Numbers are fresh: older numbers may point at something else now.\n${onScreen.map(line).join('\n') || '(none on screen: scroll, or browser_snapshot lists the whole page)'}${offCount ? `\n(${offCount} more off screen: browser_snapshot lists them all.)` : ''}`;

  if (!prev || prev.url !== snap.url) {
    return `${head}\n\nNew page. Start of its text:\n${cut(snap.text || '', TEXT_NEW_PAGE)}\n\n${elsPart}`;
  }
  const added = [...lines].filter((l) => !prev.lines.has(l));
  const gone = [...prev.lines].filter((l) => !lines.has(l)).length;
  const diff = added.length ? `Text that is new since your last look:\n${cut(added.join('\n'), TEXT_DIFF)}` : 'No new text on the page.';
  return `${head}\n\nSame page. ${diff}${gone ? `\n(${gone} line${gone === 1 ? '' : 's'} of text went away.)` : ''}\n\n${elsPart}`;
}
