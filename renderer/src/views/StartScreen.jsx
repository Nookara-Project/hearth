import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useAttachments, AttachButton, AttachChips } from '../attach.jsx';
import Dropdown, { permOptions } from '../dropdown.jsx';
import { EffortSlider } from '../composer-extras.jsx';
import ProviderIcon from '../provider-icons.jsx';

const baseName = (p) => (p || '').split(/[\\/]/).filter(Boolean).pop() || p;

// Dot grid that bends away from and lights up around the pointer, with a soft accent glow.
// rAF only while mounted and the page is visible; static when the user prefers reduced motion.
function Backdrop() {
  const wrap = useRef(null);
  const cv = useRef(null);
  useEffect(() => {
    const el = wrap.current, c = cv.current;
    const ctx = c.getContext('2d');
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const GAP = 30, R = 170;
    let w = 0, h = 0, dpr = 1, raf = 0, frame = 0, rgb = '157,138,209';
    const tgt = { x: -999, y: -999, on: 0 };
    const cur = { x: -999, y: -999, on: 0 };
    const readColor = () => {
      const v = getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim();
      if (v) rgb = v;
    };
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = el.clientWidth; h = el.clientHeight;
      c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
      c.style.width = w + 'px'; c.style.height = h + 'px';
      if (reduce) draw(0);
    };
    const draw = (t) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const gx = reduce ? w / 2 : cur.x, gy = reduce ? h * 0.42 : cur.y;
      const ga = reduce ? 0.12 : 0.14 * cur.on;
      if (ga > 0.003) {
        const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, 340);
        g.addColorStop(0, `rgba(${rgb},${ga})`); g.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      const cols = Math.ceil(w / GAP) + 1, rows = Math.ceil(h / GAP) + 1;
      const ox = (w - (cols - 1) * GAP) / 2, oy = (h - (rows - 1) * GAP) / 2;
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          let x = ox + i * GAP, y = oy + j * GAP;
          const wave = reduce ? 0 : Math.sin(t / 1800 + i * 0.35 + j * 0.28) * 0.5 + 0.5;
          let a = 0.1 + wave * 0.06, s = 1.6;
          if (!reduce) {
            const dx = x - cur.x, dy = y - cur.y, d = Math.hypot(dx, dy);
            if (d < R) {
              const k = (1 - d / R) ** 2 * cur.on;
              const push = k * 14 / (d || 1);
              x += dx * push; y += dy * push;
              a += k * 0.7; s += k * 2.2;
            }
          }
          ctx.fillStyle = `rgba(${rgb},${a})`;
          ctx.fillRect(x - s / 2, y - s / 2, s, s);
        }
      }
    };
    const loop = (t) => {
      raf = requestAnimationFrame(loop);
      cur.x += (tgt.x - cur.x) * 0.14; cur.y += (tgt.y - cur.y) * 0.14;
      cur.on += (tgt.on - cur.on) * 0.08;
      if (++frame % 30 === 1) readColor();
      draw(t);
    };
    const start = () => { if (!raf && !reduce && !document.hidden) raf = requestAnimationFrame(loop); };
    const stop = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } };
    const move = (e) => {
      const r = el.getBoundingClientRect();
      if (cur.on < 0.02 && tgt.on < 0.5) { cur.x = e.clientX - r.left; cur.y = e.clientY - r.top; }
      tgt.x = e.clientX - r.left; tgt.y = e.clientY - r.top; tgt.on = 1;
    };
    const leave = () => { tgt.on = 0; };
    const vis = () => (document.hidden ? stop() : start());
    readColor(); resize();
    const ro = new ResizeObserver(resize); ro.observe(el);
    const host = el.parentElement;
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    document.addEventListener('visibilitychange', vis);
    start();
    return () => {
      stop(); ro.disconnect();
      host.removeEventListener('pointermove', move); host.removeEventListener('pointerleave', leave);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  return <div className="start-bg" ref={wrap} aria-hidden="true"><canvas ref={cv} /></div>;
}

export default function StartScreen({ settings, saveSettings, providers, recentCwd, initialText = '', onText, onSend, onSendRemote, devices = [], openSettings }) {
  // Where it runs: this device, or one of your other devices / Cloud machines (through remote control)
  const [where, setWhere] = useState('local');
  const [ropts, setRopts] = useState(null);        // that device's projects, providers, permission modes
  const [rerr, setRerr] = useState('');
  const [rdraft, setRdraft] = useState({ project: '', provider: '', model: '', perm: '', newProject: '' });
  const remoteDev = where !== 'local' ? devices.find((d) => d.id === where) : null;
  useEffect(() => {
    if (where === 'local') { setRopts(null); setRerr(''); return; }
    let alive = true;
    setRopts(null); setRerr('');
    window.ike.remoteSessions.options(where).then((o) => {
      if (!alive) return;
      setRopts(o);
      const p = o.providers.find((x) => x.id === o.defaults?.provider && x.available) || o.providers.find((x) => x.available);
      setRdraft({ project: o.projects[0]?.path || (o.newProjects ? '__new' : ''), provider: p?.id || '', model: p?.models.find((m) => m.id === o.defaults?.model)?.id || p?.models[0]?.id || '', perm: (o.perms || []).includes(o.defaults?.perm) ? o.defaults.perm : (o.perms || [])[0] || '', newProject: '' });
    }, (e) => alive && setRerr(String(e.message || e)));
    return () => { alive = false; };
  }, [where]);
  const projects = settings.projects || [];
  const [cwd, setCwd] = useState(() => (settings.defaultFolder && projects.some((p) => p.path === settings.defaultFolder) ? settings.defaultFolder
    : recentCwd && projects.some((p) => p.path === recentCwd) ? recentCwd : projects[0]?.path || ''));
  const [provider, setProvider] = useState(settings.defaultProvider);
  const [model, setModel] = useState(settings.defaultModel);
  const [perm, setPerm] = useState(settings.defaultPerm || 'supervised');
  const [effort, setEffort] = useState(settings.defaultEffort || 'high');
  const [text, setTextRaw] = useState(initialText);
  const setText = (v) => { setTextRaw(v); onText?.(v); };
  const [busy, setBusy] = useState(false);
  const ta = useRef(null);

  const prov = providers[provider];
  const models = prov?.models || [];
  // If the saved model does not belong to the chosen provider, fall back to its first one.
  const effModel = models.some((m) => m.id === model && !m.locked) ? model : ((models.find((m) => !m.locked) || models[0])?.id || '');
  // the default isn't set up on this PC (say Claude Code isn't installed yet): start on one that is
  useEffect(() => {
    if (providers[provider]?.ready !== false) return;
    const first = Object.entries(providers).find(([, p]) => p.ready);
    if (first) pickProvider(first[0]);
  }, [providers]);
  const pickProvider = (id) => { setProvider(id); const ms = providers[id]?.models || []; setModel(id === settings.defaultProvider && ms.some((m) => m.id === settings.defaultModel) ? settings.defaultModel : ms[0]?.id || ''); };

  const addFolder = async () => {
    const f = await window.ike.pickFolder();
    if (!f) return;
    if (!projects.some((p) => p.path === f)) await saveSettings({ projects: [...projects, { path: f, name: baseName(f) }] });
    setCwd(f);
    ta.current?.focus();
  };

  const att = useAttachments();
  const rprov = ropts?.providers.find((p) => p.id === rdraft.provider);
  const rReady = !!ropts && !!rdraft.provider && (rdraft.project === '__new' ? /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(rdraft.newProject.trim()) : !!rdraft.project);
  const canSend = remoteDev ? !!text.trim() && rReady && !busy : (!!text.trim() || att.files.length > 0) && !!cwd && !busy;
  const send = async () => {
    if (!canSend) return;
    setBusy(true);
    if (remoteDev) {
      const d = rdraft;
      try { await onSendRemote(where, { ...(d.project === '__new' ? { newProject: d.newProject.trim() } : { project: d.project }), provider: d.provider, model: d.model, ...(d.perm ? { perm: d.perm } : {}), text: text.trim() }); }
      catch (e) { setRerr(String(e.message || e)); } finally { setBusy(false); }
      return;
    }
    try { await onSend({ cwd, provider, model: effModel, perm, effort: effort === 'ultracode' && provider !== 'claude-code' ? 'max' : effort }, text.trim(), att.toSend()); } finally { setBusy(false); }
  };

  const devIcon = (k) => <Icon name={k === 'cloud' ? 'cloud' : 'monitor'} size={15} />;
  const whereOpts = [{ value: 'local', label: 'This device', sub: 'Runs here', icon: <Icon name="monitor" size={15} /> },
    ...devices.filter((d) => d.online).map((d) => ({ value: d.id, label: d.name, sub: d.kind === 'cloud' ? 'Cloud machine' : 'Your other device', icon: devIcon(d.kind) }))];
  const rFolderOpts = (ropts?.projects || []).map((p) => ({ value: p.path, label: p.name || baseName(p.path), title: p.path, sub: p.path })).concat(ropts?.newProjects ? [{ value: '__new', label: 'New folder...', sub: 'Made in its workspace' }] : []);
  const rProvOpts = (ropts?.providers || []).filter((p) => p.available || p.id === rdraft.provider).map((p) => ({ value: p.id, label: p.label, icon: <ProviderIcon id={p.id} size={16} /> }));
  const rModelOpts = (rprov?.models || []).map((m) => ({ value: m.id, label: m.label, icon: <ProviderIcon id={rdraft.provider} model={m.id} size={16} /> }));
  const rPermOpts = permOptions().filter((o) => (ropts?.perms || []).includes(o.value));
  const folderOpts = projects.map((p) => ({ value: p.path, label: p.name || baseName(p.path), title: p.path, sub: p.path }));
  const provOpts = Object.entries(providers).filter(([id, p]) => p.ready !== false || id === provider).map(([id, p]) => ({ value: id, label: p.label, sub: p.how, icon: <ProviderIcon id={id} size={16} /> }));
  const modelOpts = models.map((m) => ({ value: m.id, label: m.label, sub: m.sub || undefined, disabled: !!m.locked, icon: <ProviderIcon id={provider} model={m.id} size={16} /> }));

  return (
    <div className="start-wrap">
      <Backdrop />
      <div className="start-in">
        <div className="start-h"><Icon name="code" size={18} />New session</div>
        <div className="start-sub">Pick where it runs, then say what you need. Nothing is created until you send.</div>
        <div className="start-dds">
          {whereOpts.length > 1 && <Dropdown label="Runs on" icon={remoteDev ? devIcon(remoteDev.kind) : <Icon name="monitor" size={15} />} value={where} options={whereOpts} onPick={setWhere} />}
          {remoteDev ? (<>
            <Dropdown label="Folder" icon={<Icon name="folder" size={15} />} value={rdraft.project} options={rFolderOpts} onPick={(v) => setRdraft({ ...rdraft, project: v })} empty={ropts ? 'No folders saved there' : 'Asking...'} disabled={!ropts} />
            <Dropdown label="Provider" icon={<ProviderIcon id={rdraft.provider} size={16} />} value={rdraft.provider} options={rProvOpts} onPick={(v) => { const p = ropts.providers.find((x) => x.id === v); setRdraft({ ...rdraft, provider: v, model: p?.models[0]?.id || '' }); }} empty={ropts ? 'Nothing set up there' : 'Asking...'} disabled={!ropts} />
            <Dropdown label="Model" icon={<ProviderIcon id={rdraft.provider} size={16} />} value={rdraft.model} options={rModelOpts} onPick={(v) => setRdraft({ ...rdraft, model: v })} disabled={!rModelOpts.length} empty="Default" />
          </>) : (<>
          <Dropdown label="Folder" icon={<Icon name="folder" size={15} />} value={cwd} options={folderOpts} onPick={setCwd} empty="No folder yet"
            footer={{ label: 'Add folder...', onClick: addFolder }} />
          <Dropdown label="Provider" icon={<ProviderIcon id={provider} size={16} />} value={provider} options={provOpts} onPick={pickProvider} empty="Loading..." footer={openSettings ? { label: 'Add provider', onClick: () => openSettings('providers') } : undefined} />
          <Dropdown label="Model" icon={<ProviderIcon id={provider} size={16} />} value={effModel} options={modelOpts} onPick={setModel} disabled={!models.length} empty="Default" />
          </>)}
        </div>
        {remoteDev && rdraft.project === '__new' && <input className="dv-in start-newdir" autoFocus placeholder="Name the new folder, e.g. my-new-app" value={rdraft.newProject} spellCheck={false} onChange={(e) => setRdraft({ ...rdraft, newProject: e.target.value })} />}
        {remoteDev && (rerr || (ropts && remoteDev.kind === 'cloud')) && <div className={'start-note' + (rerr ? ' err' : '')}>{rerr || 'Cloud machine: any permission mode works there, Full access included. Agents on it have no screen and work through git and deploys.'}</div>}
        <div className={'box start-box' + (att.over ? ' drop-over' : '')} {...att.dropProps}>
          <AttachChips att={att} />
          <label htmlFor="start-ask" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Message</label>
          <textarea id="start-ask" ref={ta} autoFocus rows={4} value={text} placeholder={remoteDev ? `Tell it what to do on ${remoteDev.name}` : cwd ? 'Ask, or tell it what to build' : 'Choose a folder first, then ask for anything'}
            onChange={(e) => setText(e.target.value)} onPaste={att.onPaste}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <div className="box-bar">
            {!remoteDev && <AttachButton att={att} />}
            {remoteDev ? (rPermOpts.length > 0 && <Dropdown compact up label="Permissions" value={rdraft.perm} options={rPermOpts} onPick={(v) => setRdraft({ ...rdraft, perm: v })} />)
              : <Dropdown compact up label="Permissions" value={perm} options={permOptions()} onPick={setPerm} />}
            {!remoteDev && <EffortSlider value={effort} provider={provider} onChange={setEffort} />}
            <span style={{ flex: 1 }} />
            <button type="button" className="btn small" aria-label="Send" title={cwd ? 'Send' : 'Choose a folder first'} onClick={send} disabled={!canSend}>
              {busy ? <Icon name="loader" className="spin" size={14} /> : <Icon name="up" size={14} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
