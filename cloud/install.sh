#!/bin/sh
# Hearth Cloud installer for Linux and macOS:  curl -fsSL https://cdn.nookara.cc/hearth/cloud/install.sh | sh
set -eu
BASE="${HEARTH_CDN:-https://cdn.nookara.cc/hearth/cloud}"
say() { printf '%s\n' "$*"; }
die() { say "Hearth Cloud: $*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "needs Node.js 22 or newer: https://nodejs.org (or: curl -fsSL https://fnm.vercel.app/install | bash, then fnm install 22)"
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 22 ] || die "needs Node.js 22 or newer (this machine has $(node -v))"
command -v npm >/dev/null 2>&1 || die "needs npm (it comes with Node.js)"
command -v tar >/dev/null 2>&1 || die "needs tar"
command -v git >/dev/null 2>&1 || say "Note: git isn't installed. Agents work best with it (and gh for pull requests)."

meta=$(curl -fsSL "$BASE/latest.json") || die "couldn't reach $BASE"
ver=$(printf '%s' "$meta" | sed -n 's/.*"version" *: *"\([^"]*\)".*/\1/p')
file=$(printf '%s' "$meta" | sed -n 's/.*"file" *: *"\([^"]*\)".*/\1/p')
sum=$(printf '%s' "$meta" | sed -n 's/.*"sha256" *: *"\([^"]*\)".*/\1/p')
[ -n "$ver" ] && [ -n "$file" ] || die "the release list looks wrong"

APP="${HEARTH_APP:-$HOME/.hearth/app}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
say "Downloading Hearth Cloud $ver..."
curl -fsSL "$BASE/$file" -o "$tmp/h.tgz" || die "download failed"
if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum "$tmp/h.tgz" | cut -d' ' -f1); else got=$(shasum -a 256 "$tmp/h.tgz" | cut -d' ' -f1); fi
[ "$got" = "$sum" ] || die "the download didn't match its checksum; try again"

mkdir -p "$tmp/x" && tar --no-same-owner -xzf "$tmp/h.tgz" -C "$tmp/x"
src="$tmp/x/hearth-cloud"
say "Installing its packages..."
(cd "$src" && npm install --omit=dev --omit=optional --no-audit --no-fund --loglevel=error) || die "npm install failed"
mkdir -p "$(dirname "$APP")"
rm -rf "$APP.old"; [ -d "$APP" ] && mv "$APP" "$APP.old"
mv "$src" "$APP" && rm -rf "$APP.old"
chmod +x "$APP/cli/hearth.mjs"

if [ "$(id -u)" = 0 ]; then BIN=/usr/local/bin; else BIN="$HOME/.local/bin"; fi
mkdir -p "$BIN" && ln -sf "$APP/cli/hearth.mjs" "$BIN/hearth"
say ""
say "Hearth Cloud $ver is installed: $BIN/hearth"
case ":$PATH:" in *":$BIN:"*) ;; *) say "Add it to your PATH:  export PATH=\"$BIN:\$PATH\"";; esac
say ""
say "Next:"
say "  hearth login            sign in with Nookara (enter a code at nookara.cc/device)"
say "  hearth auth claude      sign in Claude Code (or: hearth key set anthropic)"
say "  hearth service install  run it in the background, now and at boot"
