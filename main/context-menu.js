// Right-click menu for Hearth's windows: spelling fixes on a misspelled word in a text box,
// then the usual Cut / Copy / Paste. Windows' own spell checker does the checking.
import { Menu, clipboard } from 'electron';

export function attachContextMenu(win) {
  const wc = win.webContents;
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.isEditable && p.misspelledWord) {
      const fixes = (p.dictionarySuggestions || []).slice(0, 6);
      if (fixes.length) for (const w of fixes) items.push({ label: w, click: () => wc.replaceMisspelling(w) });
      else items.push({ label: 'No spelling suggestions', enabled: false });
      items.push({ label: `Add "${p.misspelledWord}" to dictionary`, click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      items.push({ type: 'separator' });
    }
    if (p.linkURL && /^https?:/i.test(p.linkURL)) items.push({ label: 'Copy link', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    const f = p.editFlags || {};
    if (p.isEditable) {
      items.push(
        { label: 'Undo', role: 'undo', enabled: f.canUndo },
        { label: 'Redo', role: 'redo', enabled: f.canRedo },
        { type: 'separator' },
        { label: 'Cut', role: 'cut', enabled: f.canCut },
        { label: 'Copy', role: 'copy', enabled: f.canCopy },
        { label: 'Paste', role: 'paste', enabled: f.canPaste },
        { type: 'separator' },
        { label: 'Select all', role: 'selectAll' },
      );
    } else if (p.selectionText?.trim()) {
      items.push({ label: 'Copy', role: 'copy' });
    }
    while (items.length && items[items.length - 1].type === 'separator') items.pop();
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
}
