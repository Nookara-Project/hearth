// Sessions on the account's OTHER devices (PCs and Cloud machines) shown in the Code tab like local ones.
// Their ids look like "r:<device>:<thread>"; open/send/stop/answer go through remote control (remote.js
// controlCmd), and their live events are passed on to the window as ordinary thread:event / thread:meta.
import * as remote from './remote.js';

export const isRemote = (id) => typeof id === 'string' && id.startsWith('r:');
export const rid = (device, thread) => `r:${device}:${thread}`;
export function parse(id) {
  const m = /^r:([^:]{1,64}):(.{1,80})$/.exec(id || '');
  if (!m) throw new Error('Bad remote session id');
  return { device: m[1], thread: m[2] };
}

let send = () => {};
const subs = new Set();           // remote session ids the window follows
const approvals = new Map();      // approval event id -> remote session id (answers have no session id)
const devName = (d) => remote.controlState().devices.find((x) => x.id === d) || null;

function wrapMeta(device, t) {
  const d = devName(device);
  return { ...t, id: rid(device, t.id), remoteId: t.id, remote: { device, name: d?.name || 'Another device', kind: d?.kind || 'desktop', platform: d?.platform || null, online: !!d?.online } };
}
const fail = (r) => { throw new Error(r.message || r.error || 'That device did not answer'); };

export function init(sendToWin) {
  send = sendToWin;
  remote.control.on('msg', (m) => {
    if (m.t === 'meta' && m.thread) {
      const id = rid(m.device, m.thread.id);
      send('thread:meta', wrapMeta(m.device, m.thread));
      if (!subs.has(id)) return;
    }
    if (m.t === 'ev' && m.ev) {
      const id = rid(m.device, m.thread);
      if (!subs.has(id)) return;
      const e = m.ev;
      if (e.op === 'add' && e.ev?.t === 'approval') approvals.set(e.ev.id, id);
      send('thread:event', { threadId: id, op: e.op, ev: e.ev, id: e.id, patch: e.patch, chunk: e.chunk });
    }
    if (m.t === 'resync' || m.t === 'devices') send('remote:sessionsChanged', { t: m.t, device: m.device });
  });
}

// Every other device's sessions, for the Code tab's list.
export async function list() {
  const st = remote.controlState();
  const out = [];
  await Promise.all(st.devices.map(async (d) => {
    const entry = { id: d.id, name: d.name, kind: d.kind || 'desktop', platform: d.platform || null, online: !!d.online, lastSeen: d.lastSeen, threads: [] };
    if (d.online) {
      const r = await remote.controlCmd(d.id, 'threads', {});
      if (r.ok) entry.threads = (r.data.threads || []).map((t) => wrapMeta(d.id, t));
      else entry.error = r.message || 'Could not read it';
    }
    out.push(entry);
  }));
  return { up: st.up, devices: out.sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name)) };
}

export async function open(id) {
  const { device, thread } = parse(id);
  const r = await remote.controlCmd(device, 'sub', { thread });
  if (!r.ok) fail(r);
  subs.add(id);
  const events = r.data.events || [];
  for (const e of events) if (e.t === 'approval' && e.state === 'pending') approvals.set(e.id, id);
  return { ...wrapMeta(device, r.data.thread), events };
}
export function close(id) {
  if (!subs.delete(id)) return;
  const { device, thread } = parse(id);
  remote.controlUnsub(device, thread);
}
export async function sendText(id, text, items) {
  if (items?.length) throw new Error('Files can only be attached to sessions on this device for now.');
  const { device, thread } = parse(id);
  const r = await remote.controlCmd(device, 'send', { thread, text });
  if (!r.ok) fail(r);
  return true;
}
export async function stop(id) {
  const { device, thread } = parse(id);
  const r = await remote.controlCmd(device, 'stop', { thread });
  if (!r.ok) fail(r);
  return true;
}
// Approvals only (allow once / deny): other devices never grant "always" from afar.
export function owns(eventId) { return approvals.has(eventId); }
export async function answer(eventId, decision) {
  const id = approvals.get(eventId);
  const { device, thread } = parse(id);
  if (decision && typeof decision === 'object') throw new Error('Answer questions on the device the session runs on.');
  const r = await remote.controlCmd(device, 'answer', { thread, event: eventId, decision: decision === 'deny' || decision == null ? 'deny' : 'allow' });
  if (!r.ok) fail(r);
  approvals.delete(eventId);
  return true;
}
export async function options(device) {
  const r = await remote.controlCmd(device, 'options', {});
  if (!r.ok) fail(r);
  return r.data;
}
export async function start(device, args) {
  const r = await remote.controlCmd(device, 'start', args);
  if (!r.ok) fail(r);
  return wrapMeta(device, r.data.thread);
}
