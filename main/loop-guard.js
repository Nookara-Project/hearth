// Keeps the built-in agent (API / Noki / Ollama models) from retrying the same failing tool call
// over and over. Small models do this a lot. A call that already failed twice in this turn isn't
// run a third time: the model gets a note to change approach instead. Too many of those, or too
// many failures in a row, ends the turn.
const key = (name, input) => {
  const sort = (v) => (Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  return name + ' ' + JSON.stringify(sort(input ?? {}));
};
export function loopGuard({ maxSame = 2, maxBlocked = 3, maxStreak = 8 } = {}) {
  const failed = new Map();
  let blocked = 0, streak = 0;
  return {
    // null = go ahead; otherwise the text to hand back instead of running the call
    check(name, input) {
      const f = failed.get(key(name, input));
      if (!f || f.n < maxSame) return null;
      blocked++;
      return `Not run: you already ran exactly this ${f.n} times in this turn and it failed every time (last error: ${String(f.err).replace(/\s+/g, ' ').slice(0, 300)}). Running it again won't change that. Try a different approach: question your assumptions (the host, the path, the command), look things up first, or ask the user what's right.`;
    },
    note(name, input, ok, text) {
      if (ok) { streak = 0; return; }
      streak++;
      const k = key(name, input);
      const f = failed.get(k) || { n: 0, err: '' };
      f.n++; f.err = text || f.err;
      failed.set(k, f);
    },
    stuck() {
      if (blocked >= maxBlocked) return 'Stopped: the agent kept retrying the same failing call. Tell it what to do differently, or try a stronger model.';
      if (streak >= maxStreak) return `Stopped after ${maxStreak} failed tool calls in a row. Tell it what to do differently, or try a stronger model.`;
      return null;
    },
  };
}
