// The built-in agent on any OpenAI-style chat completions endpoint:
// OpenAI (ChatGPT API key), OpenRouter, and your own Ollama (or any OpenAI-compatible server).
// Same tools and approvals as the Anthropic runner.
import { TOOL_DEFS, needsApproval, runTool, summarize, SYSTEM_PROMPT } from '../tools.js';
import { openaiContent } from '../uploads.js';
import { getSettings } from '../store.js';
import * as noki from '../noki.js';
import { accessToken } from '../nookara.js';

export const ENDPOINTS = {
  openai: { label: 'OpenAI API', base: 'https://api.openai.com/v1', key: 'openai', models: [{ id: 'gpt-5.5', label: 'GPT-5.5' }, { id: 'gpt-5.5-mini', label: 'GPT-5.5 mini' }] },
  openrouter: { label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: 'openrouter', models: [{ id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5' }, { id: 'openai/gpt-5.5', label: 'GPT-5.5' }, { id: 'qwen/qwen3-coder', label: 'Qwen3 Coder' }] },
  noki: { label: 'Noki', base: noki.BASE, account: true, models: [] },
  nkai: { label: 'Ollama', base: null, key: 'nkai', optionalKey: true, models: [{ id: 'qwen3:8b', label: 'qwen3 8b' }, { id: 'llama3.2:3b', label: 'llama3.2 3b' }] },
};

const toFn = (defs) => defs.map((d) => ({ type: 'function', function: { name: d.name, description: d.description, parameters: d.schema } }));
const tools = toFn(TOOL_DEFS);

export async function run({ thread, text, files, emit, ask, signal, uid, getKey, agentTools, extras, onContext }) {
  const ep = ENDPOINTS[thread.provider];
  const apiKey = ep.account ? accessToken() : getKey(ep.key) || (ep.optionalKey ? 'ollama' : '');
  const base = (ep.base || getSettings().ollamaUrl || 'http://localhost:11434/v1').replace(/\/+$/, '');
  if (!apiKey) throw new Error(ep.account ? 'Sign in to Nookara (your user menu, or Settings > Account) to use Noki.' : `No ${ep.label} key yet. Add one in Settings > Providers.`);
  const allTools = agentTools ? [...tools, ...toFn(agentTools.defs)] : tools;
  const history = (thread.state.oaMessages ||= [{ role: 'system', content: SYSTEM_PROMPT(thread.cwd) + (extras ? '\n\n' + extras : '') }]);
  history.push({ role: 'user', content: openaiContent(text, files) });

  let cost = 0, hasCost = false, tokIn = 0, tokOut = 0;
  for (let turn = 0; turn < 60; turn++) {
    if (signal.aborted) return;
    const res = await fetch(base + '/chat/completions', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey, 'User-Agent': 'Hearth/0.1' },
      body: JSON.stringify({ model: thread.model, messages: history, tools: allTools, ...(thread.provider === 'openrouter' ? { usage: { include: true } } : {}) }),
    });
    if (!res.ok) {
      const body = await res.text();
      let msg = null; try { msg = JSON.parse(body)?.error?.message; } catch {}
      if (ep.account && msg) { if (res.status === 402 || res.status === 429) noki.refreshUsage().catch(() => {}); throw new Error(msg); }
      throw new Error(`${ep.label} answered HTTP ${res.status}: ${(msg || body).slice(0, 400)}`);
    }
    const data = await res.json();
    if (ep.account) noki.noteUsage(data.noki);
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error(`${ep.label} sent no message back`);
    history.push(msg);
    const u = data.usage || {};
    if (typeof u.cost === 'number') { cost += u.cost; hasCost = true; }
    tokIn += u.prompt_tokens || 0; tokOut += u.completion_tokens || 0;
    if (u.total_tokens || u.prompt_tokens) onContext?.({ used: u.total_tokens || (u.prompt_tokens + (u.completion_tokens || 0)) });
    if (msg.content) emit.add({ t: 'text', id: uid(), text: msg.content });

    const calls = msg.tool_calls || [];
    if (!calls.length) {
      emit.add({ t: 'done', id: uid(), turnCost: hasCost ? cost : (thread.provider === 'nkai' ? 0 : undefined), usage: { input: tokIn, output: tokOut } });
      return;
    }
    for (const c of calls) {
      let input = {};
      try { input = JSON.parse(c.function.arguments || '{}'); } catch { input = { _raw: c.function.arguments }; }
      const name = c.function.name;
      const id = uid();
      emit.add({ t: 'tool', id, name, summary: summarize(name, input), input, status: 'running' });
      const allow = (thread.state.allow ||= []);
      if (needsApproval(name, thread.perm) && !allow.includes(name)) {
        const answer = await ask({ tool: name, summary: summarize(name, input), input }, signal);
        if (answer === 'deny') {
          emit.update(id, { status: 'error', output: 'You said no.' });
          history.push({ role: 'tool', tool_call_id: c.id, content: 'The user declined this tool call.' });
          continue;
        }
        if (answer === 'always') allow.push(name);
      }
      const r = agentTools?.has(name)
        ? await agentTools.run(name, input, (line) => emit.update(id, { output: line }))
        : await runTool(name, input, thread.cwd, signal, thread.work ? path.join(thread.cwd, thread.work) : thread.cwd);
      emit.update(id, { status: r.ok ? 'done' : 'error', output: r.text.slice(0, 8000), ...(r.diff ? { diff: r.diff } : {}) });
      history.push({ role: 'tool', tool_call_id: c.id, content: r.text });
    }
  }
  emit.add({ t: 'error', id: uid(), text: 'Stopped after 60 steps.' });
}
