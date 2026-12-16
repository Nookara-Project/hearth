// Projects: a pinned coordinator session with its own icon, colour and instructions. The coordinator hands
// work to threads (sessions it starts); they show in the project's side panel, not in the session list.
import { useEffect, useState } from 'react';
import Icon from './icons.jsx';
import Dropdown from './dropdown.jsx';

export const PROJECT_ICONS = ['folder', 'code', 'rocket', 'star', 'heart', 'book', 'gamepad', 'flask', 'music', 'phone', 'globe', 'server', 'cloud', 'zap', 'palette', 'users', 'cpu', 'shield'];
export const PROJECT_COLORS = ['#c9a7ff', '#8ec5ff', '#9df0d0', '#ffb38a', '#ff9ec7', '#ffd36e', '#ff7a7a', '#b8c0cc'];

// The project's square badge (also used in the session list).
export function ProjectBadge({ t, size = 18 }) {
  const c = t.color || PROJECT_COLORS[0];
  return (
    <span className="pj-badge" style={{ '--pc': c, width: size, height: size }}>
      <Icon name={t.icon || 'folder'} size={Math.round(size * 0.62)} />
    </span>
  );
}

const baseName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || p;

export function ProjectDialog({ initial, settings, saveSettings, onSave, onClose }) {
  const projects = settings.projects || [];
  const edit = !!initial?.id;
  const [f, setF] = useState(() => ({
    title: initial?.title || '', icon: initial?.icon || 'folder', color: initial?.color || PROJECT_COLORS[0],
    cwd: initial?.cwd || settings.defaultFolder || projects[0]?.path || '', instructions: initial?.instructions || '',
  }));
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [closing, setClosing] = useState(false);
  const close = () => { setClosing(true); setTimeout(onClose, 150); };
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') close(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  const addFolder = async () => {
    const p = await window.ike.pickFolder(); if (!p) return;
    if (!projects.some((x) => x.path === p)) await saveSettings({ projects: [...projects, { path: p, name: baseName(p) }] });
    setF((x) => ({ ...x, cwd: p }));
  };
  const save = async () => {
    if (!f.title.trim()) return setErr('Give the project a name.');
    if (!f.cwd) return setErr('Pick the folder it works in.');
    setBusy(true); setErr('');
    try { await onSave({ ...f, title: f.title.trim() }); close(); } catch (e) { setErr(String(e.message || e)); setBusy(false); }
  };
  return (
    <div className={'sm-back' + (closing ? ' closing' : '')} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sm pj-dlg" role="dialog" aria-label={edit ? 'Edit project' : 'New project'}>
        <div className="sm-h"><b>{edit ? 'Edit project' : 'New project'}</b><button className="sm-x" onClick={close} aria-label="Close"><Icon name="x" size={16} /></button></div>
        <div className="pj-body">
          <div className="pj-top">
            <ProjectBadge t={f} size={46} />
            <input className="pj-name" autoFocus placeholder="Project name" value={f.title} maxLength={80} onChange={(e) => setF({ ...f, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} />
          </div>
          <div className="pj-lbl">Icon</div>
          <div className="pj-icons">{PROJECT_ICONS.map((n) => (
            <button key={n} className={'pj-ic' + (f.icon === n ? ' on' : '')} onClick={() => setF({ ...f, icon: n })} aria-label={n} title={n}><Icon name={n} size={16} /></button>))}</div>
          <div className="pj-lbl">Colour</div>
          <div className="pj-colors">{PROJECT_COLORS.map((c) => (
            <button key={c} className={'pj-col' + (f.color === c ? ' on' : '')} style={{ background: c }} onClick={() => setF({ ...f, color: c })} aria-label={'Colour ' + c} />))}</div>
          <div className="pj-lbl">Folder</div>
          <Dropdown label="Folder" icon={<Icon name="folder" size={15} />} value={f.cwd} empty="No folder yet"
            options={projects.map((p) => ({ value: p.path, label: p.name || baseName(p.path), sub: p.path }))} onPick={(v) => setF({ ...f, cwd: v })}
            footer={{ label: 'Add folder...', onClick: addFolder }} />
          <div className="pj-lbl">Instructions <span>The coordinator and every thread in this project follow these. Goals, rules, how you like things done.</span></div>
          <textarea className="pj-instr" rows={6} placeholder="e.g. This is my recipe site. Keep it in plain JS, deploy with deploy.sh, never touch the database schema without asking." value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />
          {err && <div className="pj-err">{err}</div>}
          <div className="pj-btns">
            <button className="btn new-session on" disabled={busy} onClick={save}><Icon name={edit ? 'check' : 'plus'} /><span>{edit ? 'Save' : 'Create project'}</span></button>
            <button className="btn ghost" onClick={close}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}
