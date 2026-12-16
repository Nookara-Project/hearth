# Hearth Cloud in Docker. Build: npm run cloud (makes release/cloud/), then
#   docker build -t hearth-cloud -f cloud/Dockerfile release/cloud
# Sign in once, then run it in the background:
#   docker run -it --rm -v hearth:/data hearth-cloud login
#   docker run -it --rm -v hearth:/data hearth-cloud auth claude
#   docker run -d --name hearth --restart unless-stopped -v hearth:/data -v hearth-projects:/workspace hearth-cloud
FROM node:22-bookworm-slim

# What agents usually need on a server: git + gh for pushes and pull requests, ssh/rsync for deploys,
# build tools, Python, and the usual command-line helpers.
RUN apt-get update && apt-get install -y --no-install-recommends \
      git gh openssh-client rsync curl wget ca-certificates bash less nano jq ripgrep unzip zip \
      build-essential python3 python3-pip python3-venv procps tini \
  && rm -rf /var/lib/apt/lists/*

# Claude Code and Codex, the agents Hearth drives
RUN npm install -g @anthropic-ai/claude-code @openai/codex --no-audit --no-fund --loglevel=error

COPY hearth-cloud.tgz /tmp/hearth-cloud.tgz
RUN mkdir -p /opt/hearth \
  && tar --no-same-owner -xzf /tmp/hearth-cloud.tgz -C /opt/hearth --strip-components=1 \
  && cd /opt/hearth && npm install --omit=dev --omit=optional --no-audit --no-fund --loglevel=error \
  && chmod +x /opt/hearth/cli/hearth.mjs && ln -s /opt/hearth/cli/hearth.mjs /usr/local/bin/hearth \
  && rm /tmp/hearth-cloud.tgz \
  && mkdir -p /data/home /workspace && chown -R node:node /data /workspace

# Everything that has to survive a restart lives in /data: Hearth's own data, plus the agents' logins
# (~/.claude, ~/.codex, gh, git config, ssh keys), because HOME is in there too. Projects go in /workspace.
ENV HEARTH_HOME=/data HEARTH_WORKSPACE=/workspace HEARTH_DOCKER=1 HOME=/data/home \
    NPM_CONFIG_PREFIX=/data/home/.npm-global PATH=/data/home/.local/bin:/data/home/.npm-global/bin:$PATH
USER node
WORKDIR /workspace
VOLUME ["/data", "/workspace"]
ENTRYPOINT ["/usr/bin/tini", "--", "hearth"]
CMD ["up"]
