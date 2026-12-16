// Settings > Claude Code import + Memory & personality.
import { useEffect, useState } from 'react';
import Icon from '../icons.jsx';
import { Switch } from './Notifications.jsx';
import { CloudMemoriesRow } from '../cloud-memories.jsx';

const ago = (ts) => {
  const m = Math.round((Date.now() - ts) / 60000);
  return m < 60 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago';
};
const errText = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function ImportSection() {
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const load = () => window.ike.importer.sessions().then(setList, (e) => setErr(errText(e)));
  useEffect(() => { load(); }, []);
  const one = async (s) => {
    setBusy(s.file); setErr('');
    try { await window.ike.importer.session(s.file); } catch (e) { setErr(errText(e)); }
    setBusy(''); load();
  };
  const shown = (list || []).filter((s) => !q || (s.title + ' ' + s.cwd).toLowerCase().includes(q.toLowerCase()));
  const left = shown.filter((s) => !s.imported && s.cwdExists);
  return (
    <>
      <h1 style={{ margin: 0, fontSize: 20 }}>Import from Claude Code</h1>
      <p className="lead">Sessions from Claude Code (the CLI and the desktop app's Code tab both keep them in <code>~/.claude</code>) become threads here. They keep going: your next message resumes the same Claude Code session, on your sub.</p>
      <div className="card">
        <div className="card-h">
          <div className="kicker"><Icon name="code" />Sessions{list ? ` · ${list.length}` : ''}</div>
          <input className="input" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200, height: 30 }} />
          <button className="btn small" disabled={!left.length || !!busy} onClick={async () => { for (const s of left) await one(s); }}>Import {left.length || ''}</button>
        </div>
        {err && <div className="m-error" style={{ marginBottom: 10 }}>{err}</div>}
        {!list && <div className="muted-line">Reading ~/.claude...</div>}
        {list && !list.length && <div className="muted-line">No Claude Code sessions on this PC yet.</div>}
        {shown.map((s) => (
          <div className="imp-row" key={s.file}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="imp-t">{s.title}</div>
              <div className="imp-s">{s.cwd || 'no folder'} · {s.messages} messages · {ago(s.updatedAt)}{!s.cwdExists && s.cwd ? ' · folder is gone' : ''}</div>
            </div>
            {s.imported ? <span className="imp-done"><Icon name="check" size={13} />Imported</span>
              : <button className="btn ghost small" disabled={!!busy || !s.cwdExists} onClick={() => one(s)}>{busy === s.file ? 'Importing...' : 'Import'}</button>}
          </div>
        ))}
      </div>
    </>
  );
}

export function BrainSection() {
  const [brain, setBrain] = useState(null);
  const [sources, setSources] = useState(null);
  const [pick, setPick] = useState(new Set());
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { window.ike.brain.get().then(setBrain); window.ike.importer.sources().then(setSources); }, []);
  const save = async (patch) => setBrain(await window.ike.brain.set(patch));
  const reloadSources = () => window.ike.importer.sources().then(setSources);
  if (!brain) return <div className="muted-line">Loading...</div>;
  const toggle = (f) => setPick((s) => { const n = new Set(s); n.has(f) ? n.delete(f) : n.add(f); return n; });
  const picked = [...pick];

  return (
    <>
      <h1 style={{ margin: 0, fontSize: 20 }}>Memory & personality</h1>
      <p className="lead">Given to the agents here that don't already have them: the API key and Ollama agents, and the quick prompt. Claude Code threads already load their own memory, so they only get the personality unless you switch that on below. Codex has no place for them yet.</p>
      {err && <div className="m-error">{err}</div>}

      <div className="card nrow-card">
        <div className="kicker" style={{ marginBottom: 4 }}>Personality</div>
        <div className="nrow"><div><b>Default personality</b><span>How agents talk to you.</span></div>
          <select className="input" value={brain.defaultPersonality} onChange={(e) => save({ defaultPersonality: e.target.value })} style={{ width: 220 }}>
            <option value="">None (plain)</option>
            {brain.personalities.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
        {brain.personalities.map((p) => (
          <div className="nrow" key={p.id}>
            {edit?.id === p.id ? (
              <div className="reveal" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                <textarea className="input" rows={8} value={edit.prompt} onChange={(e) => setEdit({ ...edit, prompt: e.target.value })} style={{ height: 'auto', padding: 9, font: '12.5px/1.5 var(--mono)' }} />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn small" onClick={async () => { await save({ personalities: brain.personalities.map((x) => (x.id === p.id ? { ...x, name: edit.name, prompt: edit.prompt } : x)) }); setEdit(null); }}>Save</button>
                  <button className="btn ghost small" onClick={() => setEdit(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <>
                <div><b>{p.name}{brain.defaultPersonality === p.id ? ' · default' : ''}</b><span>{p.prompt.slice(0, 140).replace(/\s+/g, ' ')}...</span></div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn ghost small" onClick={() => setEdit({ id: p.id, name: p.name, prompt: p.prompt })}>Edit</button>
                  <button className="btn ghost small" onClick={() => save({ personalities: brain.personalities.filter((x) => x.id !== p.id), defaultPersonality: brain.defaultPersonality === p.id ? '' : brain.defaultPersonality })}><Icon name="trash" size={13} /></button>
                </div>
              </>
            )}
          </div>
        ))}
        <div className="nrow"><div><b>Write one yourself</b></div>
          <button className="btn ghost small" onClick={async () => { const b = await window.ike.brain.set({ personalities: [...brain.personalities, { id: crypto.randomUUID(), name: 'New personality', prompt: '' }] }); setBrain(b); const p = b.personalities.at(-1); setEdit({ id: p.id, name: p.name, prompt: '' }); }}><Icon name="plus" size={13} />New</button></div>
      </div>

      <div className="card nrow-card">
        <div className="kicker" style={{ marginBottom: 4 }}>Memories · {brain.memories.length}</div>
        <CloudMemoriesRow Switch={Switch} />
        <div className="nrow"><div><b>Give memories to agents</b></div><Switch on={brain.memoriesOn} onChange={(v) => save({ memoriesOn: v })} label="Give memories to agents" /></div>
        <div className="nrow"><div><b>Use Claude Code's memory files</b><span>Agents here can also read the memories Claude Code saved on this PC (~/.claude), no import needed. The best matches for each message are sent along with it.</span></div><Switch on={brain.claudeMemories !== false} onChange={(v) => save({ claudeMemories: v })} label="Use Claude Code's memory files" /></div>
        <div className="nrow"><div><b>Also to Claude Code threads</b><span>Off by default: Claude Code reads its own memory for the project you're in.</span></div><Switch on={brain.memoriesForClaudeCode} onChange={(v) => save({ memoriesForClaudeCode: v })} label="Also to Claude Code" /></div>
        {brain.memories.map((m) => (
          <div className="nrow small" key={m.id}><div><b>{m.name}</b><span>{m.description}</span></div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Switch on={m.on !== false} onChange={(v) => save({ memories: brain.memories.map((x) => (x.id === m.id ? { ...x, on: v } : x)) })} label={m.name} />
              <button className="iconbtn" aria-label={'Remove ' + m.name} onClick={async () => { await save({ memories: brain.memories.filter((x) => x.id !== m.id) }); reloadSources(); }}><Icon name="trash" size={14} /></button>
            </div></div>
        ))}
      </div>

      <div className="card">
        <div className="card-h">
          <div className="kicker"><Icon name="list" />From Claude Code{sources ? ` · ${sources.length} files` : ''}</div>
          <button className="btn ghost small" disabled={!pick.size} onClick={async () => { try { setBrain(await window.ike.importer.memories(picked)); setPick(new Set()); reloadSources(); } catch (e) { setErr(errText(e)); } }}>Import {pick.size || ''} as memories</button>
          <button className="btn ghost small" disabled={!pick.size} onClick={async () => { try { setBrain(await window.ike.importer.personality(picked, picked.length === 1 ? sources.find((s) => s.file === picked[0])?.name : 'Imported personality')); setPick(new Set()); } catch (e) { setErr(errText(e)); } }}>Make a personality</button>
        </div>
        <div className="muted-line" style={{ marginBottom: 8 }}>Tick files, then import them as memories or combine them into a personality (good for "communication style" or "user" memories, CLAUDE.md and output styles).</div>
        {sources && !sources.length && <div className="muted-line">No memory files, CLAUDE.md or output styles found.</div>}
        <div className="imp-list">
          {(sources || []).map((s) => (
            <label className={'imp-row pick' + (pick.has(s.file) ? ' on' : '')} key={s.file}>
              <input type="checkbox" checked={pick.has(s.file)} onChange={() => toggle(s.file)} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="imp-t">{s.name} <span className={'tag ' + (s.type || s.kind)}>{s.kind === 'memory' ? s.type || 'memory' : s.kind}</span></div>
                <div className="imp-s">{s.description || s.body.slice(0, 120)}</div>
              </div>
              {s.imported && <span className="imp-done"><Icon name="check" size={13} />In memory</span>}
            </label>
          ))}
        </div>
      </div>
    </>
  );
}
