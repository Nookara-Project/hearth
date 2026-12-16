// The built-in agent on the Anthropic API with your own key (pay per token).
// Manual streaming tool loop, so every risky tool call can stop for your OK.
import Anthropic from '@anthropic-ai/sdk';
import { anthropicContent } from '../uploads.js';
import { TOOL_DEFS, needsApproval, runTool, summarize, SYSTEM_PROMPT } from '../tools.js';
import { loopGuard } from '../loop-guard.js';
import { lightInput } from '../mockup.js';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
];

// Server-side refusal fallback ("default" lets the API pick the fallback
// model). Haiku 5.5 has no server-side fallback, so it runs without one.
const WITH_FALLBACK = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);

// List prices in USD per million tokens: input, output, cache read. Cache writes cost 1.25x input.
const PRICES = { 'claude-opus-5-5': [4, 20, 0.2], 'claude-sonnet-5-5': [2, 10, 0.1], 'claude-haiku-5-5': [0.1, 0.5, 0.01] };
function priceOf(model, u) {
  const p = PRICES[model];
  if (!p || !u) return null;
  return ((u.input_tokens || 0) * p[0] + (u.cache_creation_input_tokens || 0) * p[0] * 1.25 + (u.cache_read_input_tokens || 0) * p[2] + (u.output_tokens || 0) * p[1]) / 1e6;
}
const EFFORT = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max', ultracode: 'max' };

const toAnthropic = (defs) => defs.map((d) => ({
  name: d.name,
  description: d.description,
  input_schema: d.schema,
  eager_input_streaming: true,
}));
const tools = toAnthropic(TOOL_DEFS);

export async function run({ thread, text, files, emit, ask, signal, uid, getKey, agentTools, extras, onContext, onInput }) {
  // Messages sent while it works go in at the next step (after the tools that are running), not at the end of the turn.
  const late = [];
  let open = true;
  onInput?.((more, moreFiles) => { if (!open) return false; late.push({ text: more, files: moreFiles || [] }); return true; });
  const lateBlocks = () => {
    const l = late.splice(0);
    if (!l.length) return [];
    const c = anthropicContent('[Sent by the user while you were working. Take it into account now:]\n' + l.map((x) => x.text).filter(Boolean).join('\n\n'), l.flatMap((x) => x.files));
    return typeof c === 'string' ? [{ type: 'text', text: c }] : c;
  };
  try {
  const apiKey = getKey('anthropic');
  if (!apiKey) throw new Error('No Anthropic API key yet. Add one in Settings > Providers.');
  const client = new Anthropic({ apiKey });
  const allTools = agentTools ? [...tools, ...toAnthropic(agentTools.defs)] : tools;
  const history = (thread.state.messages ||= []);
  history.push({ role: 'user', content: anthropicContent(text, files) });
  const guard = loopGuard();

  let retries = 0;
  let cost = 0, tokIn = 0, tokOut = 0;
  for (let turn = 0; turn < 60; turn++) {
    if (signal.aborted) return;
    const fallback = WITH_FALLBACK.has(thread.model);
    const stream = client.beta.messages.stream(
      {
        model: thread.model,
        max_tokens: 64000,
        system: [{ type: 'text', text: SYSTEM_PROMPT(thread.cwd) + (extras ? '\n\n' + extras : ''), cache_control: { type: 'ephemeral' } }],
        output_config: { effort: EFFORT[thread.effort] || 'high' },
        tools: allTools,
        messages: history,
        ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
      },
      { signal },
    );

    let liveText = null;
    stream.on('streamEvent', (ev) => {
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') {
        liveText = uid();
        emit.add({ t: 'text', id: liveText, text: '' });
      } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && liveText) {
        emit.append(liveText, ev.delta.text);
      } else if (ev.type === 'content_block_stop') {
        liveText = null;
      }
    });

    let msg;
    try {
      msg = await stream.finalMessage();
      retries = 0;
    } catch (err) {
      if (signal.aborted) return;
      // An API error is final; an unparseable tool input or dropped connection gets the turn re-sent.
      if (err instanceof Anthropic.APIError || retries++ >= 2) throw err;
      continue;
    }

    if (msg.stop_reason === 'refusal') {
      emit.add({ t: 'error', id: uid(), text: 'The model declined this request.' });
      return;
    }
    history.push({ role: 'assistant', content: msg.content });
    const u = msg.usage || {};
    cost += priceOf(thread.model, u) || 0;
    const ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
    tokIn += ctx - (u.output_tokens || 0); tokOut += u.output_tokens || 0;
    onContext?.({ used: ctx, max: 1000000, pct: ctx / 10000 });

    const uses = msg.content.filter((b) => b.type === 'tool_use');
    if (msg.stop_reason === 'pause_turn') continue;
    if (!uses.length || msg.stop_reason === 'end_turn') {
      const more = lateBlocks();
      if (more.length) { history.push({ role: 'user', content: more }); continue; }
      open = false;
      emit.add({ t: 'done', id: uid(), turnCost: PRICES[thread.model] ? cost : undefined, usage: { input: tokIn, output: tokOut } });
      return;
    }
    if (msg.stop_reason === 'max_tokens') throw new Error('A tool call was cut off (max_tokens).');

    const results = [];
    for (const u of uses) {
      const no = guard.check(u.name, u.input);
      if (no) { emit.add({ t: 'tool', id: uid(), name: u.name, summary: summarize(u.name, u.input), input: lightInput(u.name, u.input), status: 'error', output: no }); results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: no }); continue; }
      const id = uid();
      emit.add({ t: 'tool', id, name: u.name, summary: summarize(u.name, u.input), input: lightInput(u.name, u.input), status: 'running' });
      const allow = (thread.state.allow ||= []);
      if (needsApproval(u.name, thread.perm) && !allow.includes(u.name)) {
        const answer = await ask({ tool: u.name, summary: summarize(u.name, u.input), input: u.input }, signal);
        if (answer === 'deny') {
          emit.update(id, { status: 'error', output: 'You said no.' });
          results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'The user declined this tool call.' });
          continue;
        }
        if (answer === 'always') allow.push(u.name);
      }
      const r = agentTools?.has(u.name)
        ? await agentTools.run(u.name, u.input, (line) => emit.update(id, { output: line }))
        : await runTool(u.name, u.input, thread.cwd, signal, thread.work ? path.join(thread.cwd, thread.work) : thread.cwd);
      guard.note(u.name, u.input, r.ok, r.text);
      emit.update(id, { status: r.ok ? 'done' : 'error', output: r.text.slice(0, 8000), ...(r.diff ? { diff: r.diff } : {}) });
      results.push({ type: 'tool_result', tool_use_id: u.id, is_error: !r.ok, content: r.text });
    }
    // All results go back in one user message, so parallel calls keep working.
    history.push({ role: 'user', content: [...results, ...lateBlocks()] });
    const stop = guard.stuck();
    if (stop) { emit.add({ t: 'error', id: uid(), text: stop }); emit.add({ t: 'done', id: uid(), turnCost: PRICES[thread.model] ? cost : undefined, usage: { input: tokIn, output: tokOut } }); return; }
  }
  emit.add({ t: 'error', id: uid(), text: 'Stopped after 60 steps.' });
  } finally { open = false; }
}
