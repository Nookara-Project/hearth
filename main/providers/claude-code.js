// Claude Code through the Claude Agent SDK. The SDK runs the Claude Code CLI it
// ships with, which signs in with ~/.claude (your Claude subscription), so no
// API key is needed. Settings, CLAUDE.md files and MCP servers load as usual.
import { query } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { summarize } from '../tools.js';
import { lightInput } from '../mockup.js';
import { claudeExe, claudeExePath } from '../claude-bin.js';
import { app, nativeImage } from 'electron';
import { spawn } from 'node:child_process';
import { killTree } from '../proc-kill.js';
import { claudeCodeContent, isUpload } from '../uploads.js';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2' },
];

const NICE = { mcp__ike__run_subagent: 'Subagent', mcp__ike__provider_usage: 'Provider usage', mcp__ike__set_working_folder: 'Folder', mcp__ike__attach_file: 'Attach', mcp__ike__show_mockup: 'Mockup', mcp__ike__update_checklist: 'Checklist' };
// Hearth's own tools read as words ("Overview · set order"), other MCP tools as "server · tool".
const niceName = (n) => {
  if (NICE[n]) return NICE[n];
  if (n.startsWith('mcp__ike__browser_')) return 'Browser · ' + n.slice(18).replace(/_/g, ' ');
  if (/^mcp__ike__sessions?_/.test(n)) return 'Sessions · ' + n.replace(/^mcp__ike__sessions?_/, '').replace(/_/g, ' ');
  if (n.startsWith('mcp__ike__overview_')) return 'Overview · ' + n.slice(19).replace(/_/g, ' ');
  const m = /^mcp__(.+?)__(.+)$/.exec(n);
  return m ? `${m[1]} · ${m[2].replace(/_/g, ' ')}` : n;
};
// Paths inside the project read shorter without the project folder in front.
const shortPaths = (s, root) => (root && typeof s === 'string' ? s.split(root.replace(/[\\/]+$/, '') + '\\').join('').split(root.replace(/[\\/]+$/, '') + '/').join('') : s);
// Full access runs in 'default' mode with every call allowed in canUseTool below: bypassPermissions would
// skip canUseTool, and with it the question cards (AskUserQuestion).
const PERM = { supervised: 'default', edits: 'acceptEdits', full: 'default' };

export function detect() {
  const installed = !app.isPackaged || !!claudeExePath();
  const signedIn = installed && (fs.existsSync(path.join(os.homedir(), '.claude', '.credentials.json')) || !!process.env.CLAUDE_CODE_OAUTH_TOKEN);
  return { installed, signedIn, detail: !installed ? 'Not installed on this PC' : signedIn ? 'Signed in with your Claude account' : 'Not signed in yet' };
}

function toolText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
  return '';
}

// Edit/Write results carry a structured patch: count its + and - lines and keep the lines for the diff view.
function patchOf(r) {
  const hunks = r && Array.isArray(r.structuredPatch) ? r.structuredPatch : null;
  if (!hunks) return null;
  // A new file has no hunks: every line of it is added.
  if (!hunks.length && r.type === 'create' && typeof r.content === 'string') {
    const lines = r.content.replace(/\n$/, '').split('\n');
    return { diff: { add: lines.length, del: 0 }, patch: lines.slice(0, 600).map((l) => '+' + l) };
  }
  let add = 0, del = 0;
  const lines = [];
  for (const h of hunks) {
    if (lines.length < 600) lines.push(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`);
    for (const l of h.lines || []) {
      if (l[0] === '+') add++; else if (l[0] === '-') del++;
      if (lines.length < 600) lines.push(l);
    }
  }
  return { diff: { add, del }, patch: lines };
}

// An image the agent looked at (Read of a picture, a screenshot tool): a small thumbnail goes on the
// tool row, and the full picture is kept on disk so a click can show it big.
const MEDIA_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
async function imagesOf(content, evId) {
  if (!Array.isArray(content)) return null;
  const imgs = content.filter((c) => c.type === 'image' && c.source?.type === 'base64' && c.source.data);
  if (!imgs.length) return null;
  const out = [];
  for (const [i, c] of imgs.slice(0, 4).entries()) {
    try {
      const buf = Buffer.from(c.source.data, 'base64');
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) continue;
      const { width, height } = img.getSize();
      const thumb = 'data:image/jpeg;base64,' + img.resize({ height: Math.min(96, height), quality: 'good' }).toJPEG(72).toString('base64');
      const dir = path.join(app.getPath('userData'), 'media');
      await fs.promises.mkdir(dir, { recursive: true });
      const file = path.join(dir, `${evId}-${i}.${MEDIA_EXT[c.source.media_type] || 'png'}`);
      await fs.promises.writeFile(file, buf);
      out.push({ thumb, file, width, height });
    } catch { /* a picture we cannot read is just not shown */ }
  }
  return out.length ? out : null;
}

// Messages for Claude Code as a stream: the first one starts the turn, and more can be added while
// it works (Hearth's "send while working"). They reach the agent at its next step, like in Claude Code.
function inputChannel(first) {
  const q = [first];
  let wake = null, closed = false;
  const msg = (content) => ({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, priority: 'next' });
  return {
    push(text) { if (closed) return false; q.push(text); wake?.(); return true; },
    close() { closed = true; wake?.(); },
    pending: () => q.length,
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (q.length) { yield msg(q.shift()); continue; }
        if (closed) return;
        await new Promise((r) => { wake = r; });
        wake = null;
      }
    },
  };
}

// Effort from the composer slider. Ultracode is Claude Code's standing workflow mode: max effort,
// and Claude may split big jobs across many agents (more usage, so it's the slider's top step).
function effortOpts(e) {
  if (e === 'ultracode') return { effort: 'max', settings: { ultracode: true } };
  if (['low', 'medium', 'high', 'xhigh', 'max'].includes(e)) return { effort: e };
  return {};
}
// Token totals for the turn across every model Claude Code used.
function tokensOf(mu) {
  if (!mu) return undefined;
  let input = 0, output = 0;
  for (const u of Object.values(mu)) { input += (u.inputTokens || 0) + (u.cacheReadInputTokens || 0) + (u.cacheCreationInputTokens || 0); output += u.outputTokens || 0; }
  return { input, output };
}

export async function run({ thread, text, files, emit, ask, askQuestion, signal, onRateLimit, uid, agentTools, extras, onInput, onContext, onCommands }) {
  const ac = new AbortController();
  let cliPid = 0;
  const input = inputChannel(claudeCodeContent(text, files));
  onInput?.((more, moreFiles) => input.push(claudeCodeContent(more, moreFiles)));
  signal.addEventListener('abort', () => { input.close(); if (cliPid) killTree(cliPid); ac.abort(); });
  const mode = PERM[thread.perm] || 'default';
  if (app.isPackaged && !claudeExePath()) throw new Error("Claude Code isn't installed on this PC. Install it from Settings > Providers (Install Claude Code), then sign in. Hearth picks it up by itself.");

  const q = query({
    prompt: input,
    options: {
      cwd: thread.cwd,
      ...claudeExe(),
      model: thread.model,
      resume: thread.state.sessionId || undefined,
      permissionMode: mode,
      ...effortOpts(thread.effort),
      allowDangerouslySkipPermissions: mode === 'bypassPermissions',
      includePartialMessages: true,
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code', ...(extras ? { append: extras } : {}) },
      abortController: ac,
      spawnClaudeCodeProcess: ({ command, args, cwd, env }) => {
        const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        cliPid = child.pid;
        if (signal.aborted) killTree(child.pid);
        return child;
      },
      ...(agentTools ? { mcpServers: { ike: agentTools.mcp() }, allowedTools: ['run_subagent', 'provider_usage', 'update_checklist', 'browser_navigate', 'browser_snapshot', 'browser_scroll', 'browser_back', 'browser_show', 'browser_screenshot', 'browser_find', 'browser_wait_for', 'browser_hover', 'browser_tabs', 'browser_new_tab', 'browser_switch_tab', 'browser_close', 'overview_get', 'overview_screenshot', 'overview_check_now', 'set_working_folder', 'attach_file', 'show_mockup'].map((n) => 'mcp__ike__' + n) } : {}),
      canUseTool: async (toolName, input, opts) => {
        // Reading the files the user attached to this thread never needs asking.
        if (toolName === 'Read' && typeof input?.file_path === 'string' && isUpload(thread.id, input.file_path)) return { behavior: 'allow' };
        // Claude's questions show as a card you answer in the chat.
        if (toolName === 'AskUserQuestion' && askQuestion) {
          const answers = await askQuestion(input?.questions, opts.signal);
          if (!answers) return { behavior: 'deny', message: 'The user closed the question without answering. Carry on with your best judgement, or ask in plain text.' };
          return { behavior: 'allow', updatedInput: { ...input, answers } };
        }
        if (thread.perm === 'full') return { behavior: 'allow' };
        const answer = await ask({ tool: toolName, summary: summarize(toolName, input), input }, opts.signal);
        if (answer === 'deny') return { behavior: 'deny', message: 'The user said no to this.' };
        return { behavior: 'allow', updatedPermissions: answer === 'always' ? opts.suggestions : undefined };
      },
    },
  });

  const tools = new Map();   // tool_use id -> event id
  let liveText = null;       // event id of the text block being streamed

  // The input stays open while the agent works. A little after a result with nothing new queued, it
  // closes, and the run ends once Claude Code is idle (background jobs it runs can still wake it).
  let closeTimer = null;
  const settle = () => { clearTimeout(closeTimer); closeTimer = setTimeout(() => { if (!input.pending()) input.close(); }, 1500); };
  // Context use is read after each answer, while Claude Code is still running.
  const readContext = () => q.getContextUsage().then((r) => onContext?.({
    used: r.totalTokens, max: r.rawMaxTokens || r.maxTokens, pct: r.percentage, model: r.model,
    cats: (r.categories || []).map((c) => ({ id: c.id, name: c.name, tokens: c.tokens, kind: c.kind, color: c.color })),
  })).catch(() => {});
  let costBase = thread.state.ccCost || 0; // running total this Claude Code session already reported
  try {
  for await (const m of q) {
    // only real work keeps the input open; status messages (like Claude Code saying it's idle) don't
    if (m.type === 'stream_event' || m.type === 'assistant' || (m.type === 'user' && !m.isSynthetic)) clearTimeout(closeTimer);
    if (m.type === 'result' || (m.type === 'system' && m.subtype === 'session_state_changed' && m.state === 'idle')) settle();
    if (m.session_id) thread.state.sessionId = m.session_id;
    if (m.parent_tool_use_id) continue; // subagent traffic: shown through its Task tool call
    if (m.type === 'system' && m.subtype === 'init') q.supportedCommands().then((c) => onCommands?.(c)).catch(() => {});
    if (m.type === 'system' && m.subtype === 'compact_boundary') {
      const md = m.compact_metadata || {};
      emit.add({ t: 'note', id: uid(), kind: 'compact', text: 'Conversation compacted' + (md.pre_tokens ? ` (${Math.round(md.pre_tokens / 1000)}K tokens before${md.post_tokens ? ', ' + Math.round(md.post_tokens / 1000) + 'K after' : ''})` : '') + (md.trigger === 'auto' ? ', automatically' : '') });
      readContext();
    }

    if (m.type === 'stream_event') {
      const ev = m.event;
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') {
        liveText = uid();
        emit.add({ t: 'text', id: liveText, text: '' });
      } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && liveText) {
        emit.append(liveText, ev.delta.text);
      }
    } else if (m.type === 'assistant') {
      for (const b of m.message.content || []) {
        if (b.type === 'text') {
          if (liveText) { emit.update(liveText, { text: b.text }); liveText = null; }
          else emit.add({ t: 'text', id: uid(), text: b.text });
        } else if (b.type === 'tool_use') {
          const id = uid();
          tools.set(b.id, id);
          emit.add({ t: 'tool', id, name: niceName(b.name), summary: b.name === 'mcp__ike__run_subagent' ? `${b.input.provider}${b.input.model ? ' · ' + b.input.model : ''}: ${String(b.input.task || '').slice(0, 140)}` : shortPaths(summarize(b.name, b.input), thread.cwd), input: lightInput(b.name, b.input), status: 'running' });
        }
      }
    } else if (m.type === 'user') {
      const content = m.message?.content;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c.type !== 'tool_result') continue;
          const id = tools.get(c.tool_use_id);
          if (!id) continue;
          emit.update(id, { status: c.is_error ? 'error' : 'done', output: toolText(c.content).slice(0, 8000), ...(c.is_error ? {} : patchOf(m.tool_use_result) || {}) });
          imagesOf(c.content, id).then((images) => { if (images) emit.update(id, { images }); });
        }
      }
    } else if (m.type === 'rate_limit_event') {
      onRateLimit?.('claude', m.rate_limit_info);
    } else if (m.type === 'result') {
      if (m.is_error) {
        // a failed turn (like an expired login): the SDK raises it next, so no "Done" row here
      } else if (m.subtype === 'success') {
        // total_cost_usd is a running total for the session; this turn costs what it grew by.
        const total = Number(m.total_cost_usd) || 0;
        const turn = total >= costBase ? total - costBase : total;
        costBase = total; thread.state.ccCost = total;
        emit.add({ t: 'done', id: uid(), cost: m.total_cost_usd, turnCost: turn, usage: tokensOf(m.modelUsage), ms: m.duration_ms });
        readContext();
      } else {
        emit.add({ t: 'error', id: uid(), text: (m.errors && m.errors.join('\n')) || 'Claude Code stopped: ' + m.subtype });
      }
    }
  }
  } finally { clearTimeout(closeTimer); input.close(); }
}
