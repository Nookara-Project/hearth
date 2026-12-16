// Background music for first-run setup. Lives outside React so it can keep fading out
// after setup closes and the main window takes over.
//  - full volume for the intro, then at 0:03 into the song it backs off under the setup
//  - plays once (no loop)
//  - fades out while Hearth isn't the window you're in, back in when you return
//  - fades out over 1 s when setup finishes
// The public source ships without the music file (setup-music.mp3): if it is missing, setup is silent.
let audio = null, timer = 0, level = 1, away = false, stopping = false, missing = false;
export const isMissing = () => missing;
const QUIET = 0.28;
// Timer-based (not requestAnimationFrame) so fades still finish when the window is minimized.
function fade(to, ms, done) {
  clearTimeout(timer);
  if (!audio) return;
  const a = audio, from = a.volume, t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    a.volume = Math.max(0, Math.min(1, from + (to - from) * (1 - Math.pow(1 - k, 2))));
    if (k < 1) timer = setTimeout(step, 16); else done?.();
  };
  step();
}
export function start() {
  if (audio) return;
  audio = new Audio('./setup-music.mp3');
  audio.addEventListener('error', () => { missing = true; audio = null; window.dispatchEvent(new Event('setup-music-missing')); }, { once: true });
  audio.loop = false;
  away = !document.hasFocus();
  audio.volume = away ? 0 : 1;
  if (!away) audio.play().catch((e) => console.warn('setup music', e?.message));
  window.__setupMusic = () => ({ paused: audio?.paused, volume: audio ? +audio.volume.toFixed(2) : null, t: audio ? +audio.currentTime.toFixed(1) : 0, away });
  const a = audio;
  const quiet = () => { if (a.currentTime >= 3) { a.removeEventListener('timeupdate', quiet); level = QUIET; if (audio === a && !away && !stopping) fade(QUIET, 1800); } };
  a.addEventListener('timeupdate', quiet);
}
window.addEventListener('blur', () => {
  away = true;
  if (audio && !stopping) { const a = audio; fade(0, 700, () => a.pause()); }
});
window.addEventListener('focus', () => {
  away = false;
  if (audio && !stopping && !audio.ended) { audio.play().catch(() => {}); fade(level, 900); }
});
export function setMuted(m) { if (audio) audio.muted = m; }
export const isMuted = () => !!audio?.muted;
export function stop(ms = 1000) {
  if (!audio || stopping) return;
  stopping = true;
  const a = audio;
  fade(0, ms, () => { a.pause(); a.src = ''; if (audio === a) audio = null; stopping = false; });
}
