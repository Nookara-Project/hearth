# Hearth

A Windows desktop app for AI coding agents, with an Overview page your agent builds for you.

![Hearth Overview](docs/overview.jpg)

Hearth runs Claude Code, Codex, the Anthropic API, OpenAI, OpenRouter, Ollama and Noki in one place, keeps your threads and projects together, and gives your agents a page (the Overview) they can fill with checks, status pages, project cards and small custom widgets.

- Download: https://cdn.nookara.cc/hearth/Hearth-Installer.exe
- Homepage: https://ikelene.net/hearth/

![Hearth Code tab](docs/code.jpg)

## Features

- **Code threads** with several providers: Claude Code (your own Claude subscription, through the Agent SDK), Codex (your ChatGPT plan), Anthropic API, OpenAI, OpenRouter, a local Ollama server, and Noki.
- **Permission modes** per thread: supervised, auto-accept edits, or full access. Approvals show as cards you answer in the app.
- **An Overview your agent builds**: ask for it in plain words and the agent adds service checks, status pages, project cards, notes and sandboxed custom widgets.
- **Quick prompt** (Alt+Space style hotkey): a small box that can open apps, start threads and answer short questions.
- **Hearth Browser**: a built-in browser your agents can drive (open, read, click, type), with logins you make yourself. Agents never type passwords.
- **Notifications** when a service goes down or a thread needs your OK.
- **Import** sessions, memories and a personality from Claude Code.
- **Usage and cost**: subscription limits, context meter and API-price estimates per thread.
- **Remote control** (optional): sign in with Nookara and drive your threads from https://ai.nookara.cc (Code tab).
- **Projects**: pinned project sessions with their own icon, colour and instructions. The project chat is a coordinator that splits work into threads running side by side; open any thread from the project's side panel to talk to it directly.
- **One session list across devices**: sessions on your other PCs and Cloud machines show in the Code tab under their device, and a new session can run on any of them.
- **Hearth Cloud**: a headless `hearth` command for Linux, macOS and Windows servers (or a Docker image). Sign in with a device code and it shows up as a Cloud device you control from the app or ai.nookara.cc.
- **Memory for every agent**: each message brings along the memories that match it, and agents can search the rest. Optional Cloud Memories keep memories and personalities in your Nookara account across devices.
- **Sessions that work together**: agents can search, read and message other sessions and start child sessions.
- **UI mockups**: agents can draw a mockup right in the chat.
- Dark, square-cornered look that follows your Nookara accent colour.

## Build

You need Node.js 22 or newer on Windows.

```
npm ci
npm run dev      # builds the window, then starts Electron
npm run check    # syntax-checks the main process
npm run build    # builds the renderer only
npm run dist     # builds the installer into release/
```

Installer note: `npm run dist` expects Windows with the .NET Framework compiler (csc) for the small custom installer in `installer/`.

## Privacy

- Your threads, settings and projects stay on your PC (in Hearth's app data folder). API keys are encrypted with Windows DPAPI.
- Hearth talks to the providers you choose, plus a few Nookara services: update checks from cdn.nookara.cc, the optional Nookara sign-in (sync of your Overview and settings, and remote control), and optional anonymous usage statistics (no IP addresses stored; you can turn them off in Settings > Privacy).
- Agents never type into password fields.

## Layout

- `main/`: Electron main process (window, threads, providers, browser, Overview data, notifications).
- `main/providers/`: Claude Code, Codex, Anthropic API and OpenAI-compatible runners.
- `renderer/`: React + Vite interface.
- `installer/`: the custom Windows installer.

## License

Hearth is free software under the [GNU Affero General Public License v3.0](LICENSE).
Copyright (C) 2026 Ikelene / Nookara Project.
