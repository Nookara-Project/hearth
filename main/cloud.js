// Hearth Cloud: the same engine running headless on a server (hearth CLI / Docker image, see cli/).
// HEARTH_CLOUD=1 is set by the CLI before anything else loads.
import os from 'node:os';
import path from 'node:path';
import * as store from './store.js';

export const isCloud = () => process.env.HEARTH_CLOUD === '1';
export const cloudName = () => process.env.HEARTH_NAME || store.getSettings().cloudName || os.hostname();
// Where Cloud projects live: every folder in here is a project. Docker: /workspace.
export const workspaceDir = () => process.env.HEARTH_WORKSPACE || path.join(os.homedir(), 'hearth-projects');
const osName = () => (process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : process.env.HEARTH_DOCKER === '1' ? 'Linux (a Docker container)' : 'Linux');

// Told to every agent on a Cloud machine, on top of its usual prompt.
export function cloudNote() {
  if (!isCloud()) return '';
  return `# You are on a Hearth Cloud machine
You run headless on "${cloudName()}" (${osName()}, ${os.arch()}). The user is not at this machine: they control you remotely from Hearth or ai.nookara.cc, and see only this chat.
- There is no screen. Don't open apps, windows or desktop browsers, and don't wait for anything graphical. Use the command line.
- Work like a cloud coding agent: clone with git, work on a branch, commit and push, and open pull requests (gh) when the work belongs in a repository. Say where the result lives (branch, PR, URL) when you finish.
- Deploying: to another server, use its usual deploy (ssh, rsync, scripts in the repo). If the thing should run on THIS machine, you may install and run it here (as a service if it must keep running).
- Anything only on this machine is invisible to the user unless you push it, deploy it, or attach it with attach_file.
- Ask before deleting data, rewriting git history, or touching things outside the project that other services depend on.`;
}
