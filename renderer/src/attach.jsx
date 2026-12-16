// Files attached to a message before it is sent: the paperclip, paste and drag-drop, and the chips above the box.
import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';

const MAX = 10, MAX_BYTES = 25 * 1024 * 1024;
const IMG = /\.(png|jpe?g|gif|webp)$/i;
const kindOf = (name) => (IMG.test(name) ? 'image' : /\.pdf$/i.test(name) ? 'pdf' : 'file');
export const sizeText = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');

export function useAttachments() {
  const [files, setFiles] = useState([]);
  const [err, setErr] = useState('');
  const urls = useRef([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const push = (list) => {
    setErr('');
    setFiles((cur) => {
      const next = [...cur];
      for (const f of list) {
        if (next.length >= MAX) { setErr(`At most ${MAX} files per message`); break; }
        if (f.size > MAX_BYTES) { setErr(`${f.name} is bigger than 25 MB`); continue; }
        if (f.path && next.some((x) => x.path === f.path)) continue;
        next.push(f);
      }
      return next;
    });
  };
  // Files from paste or drop. A pasted screenshot has no path, so its bytes come along instead.
  const addFiles = async (fileList) => {
    const out = [];
    for (const file of [...fileList]) {
      const path = window.ike.pathOf(file);
      const name = file.name || (file.type === 'image/png' ? 'pasted.png' : 'pasted');
      const kind = kindOf(path || name);
      const url = kind === 'image' ? URL.createObjectURL(file) : '';
      if (url) urls.current.push(url);
      if (path) out.push({ path, name, size: file.size, kind, url });
      else if (file.size <= MAX_BYTES) out.push({ name: /\.\w+$/.test(name) ? name : name + '.png', size: file.size, kind, url, data: new Uint8Array(await file.arrayBuffer()) });
      else out.push({ name, size: file.size, kind });
    }
    push(out);
  };
  const pick = async () => push(await window.ike.pickFiles());
  const remove = (idx) => setFiles((cur) => cur.filter((_, i) => i !== idx));
  const clear = () => { setFiles([]); setErr(''); };
  const toSend = () => files.map((f) => (f.path ? { path: f.path } : { name: f.name, data: f.data }));

  // Handlers for the composer box: paste keeps normal text pasting, drop takes files only.
  const onPaste = (e) => { const fl = e.clipboardData?.files; if (fl?.length) { if (!e.clipboardData.getData('text')) e.preventDefault(); addFiles(fl); } };
  const [over, setOver] = useState(false);
  const dropProps = {
    onDragOver: (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); } },
  };
  return { files, err, setErr, pick, remove, clear, toSend, onPaste, dropProps, over };
}

export function AttachButton({ att, disabled }) {
  return <button type="button" className="btn ghost small attach-btn" onClick={att.pick} disabled={disabled} title="Attach files (or paste / drop them)" aria-label="Attach files"><Icon name="paperclip" size={15} /></button>;
}

export function AttachChips({ att }) {
  if (!att.files.length && !att.err) return null;
  return (
    <div className="att-chips">
      {att.files.map((f, i) => (
        <div className="att-chip pop" key={(f.path || f.name) + i} title={f.path || f.name}>
          {f.url ? <img src={f.url} alt="" /> : <span className="att-ic"><Icon name="file" size={15} /></span>}
          <span className="att-meta"><span className="att-name">{f.name}</span><span className="att-size">{sizeText(f.size)}</span></span>
          <button type="button" className="att-x" onClick={() => att.remove(i)} aria-label={'Remove ' + f.name}><Icon name="x" size={11} /></button>
        </div>
      ))}
      {att.err && <span className="att-err">{att.err}</span>}
    </div>
  );
}
