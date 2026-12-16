// Stop a process and everything it started. On Windows, killing a process leaves its
// children running (a shell's dev server, a sleep, a build), so the whole tree goes.
import { execFile } from 'node:child_process';

export function killTree(pid) {
  if (!pid) return Promise.resolve(false);
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch {} }
      return resolve(true);
    }
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 }, (err) => resolve(!err));
  });
}
