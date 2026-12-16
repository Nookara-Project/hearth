// Provider marks: the real brand logos, plus a plain chip for unknown models.
import { BRAND } from './brand-icons.js';

function Chip() {
  return (
    <g stroke="currentColor" strokeWidth="1.8" fill="none">
      <rect x="6" y="6" width="12" height="12" />
      <rect x="9.5" y="9.5" width="5" height="5" />
      <path d="M9 2.5v3.5M15 2.5v3.5M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5" />
    </g>
  );
}

// Provider id (claude-code, anthropic, codex, openai, openrouter, nkai) or a model id -> mark key.
// A provider hint wins over the model name, so "anthropic/claude-..." on OpenRouter stays OpenRouter.
export function providerOf(idOrModel, providerHint) {
  const s = String(providerHint || idOrModel || '').toLowerCase();
  if (s === 'claude-code') return 'claudecode';
  if (/^(anthropic|anthropic-api)$/.test(s)) return 'anthropic';
  if (s === 'codex') return 'codex';
  if (/^(openai|openai-api)$/.test(s)) return 'openai';
  if (s === 'openrouter') return 'openrouter';
  if (s === 'noki') return 'noki';
  if (/^(nkai|ollama)/.test(s)) return 'ollama';
  const m = String(idOrModel || '').toLowerCase();
  if (!m) return 'chip';
  if (m.includes('/')) return 'openrouter';
  if (m.startsWith('claude')) return 'claude';
  if (/^(gpt|o\d|codex)/.test(m)) return 'openai';
  if (m.includes(':')) return 'ollama';
  return 'chip';
}

export default function ProviderIcon({ id, model, size = 15, style }) {
  const b = BRAND[providerOf(model || id, model ? id : undefined)];
  const common = { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: 'false', style: { flexShrink: 0, display: 'block', ...style } };
  if (!b) return <svg {...common}><Chip /></svg>;
  return <svg {...common} fill={b.fill || undefined} fillRule={b.evenodd ? 'evenodd' : undefined} dangerouslySetInnerHTML={{ __html: b.inner }} />;
}
