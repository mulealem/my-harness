# The builder container: Node 22 + the Claude Agent SDK (with its bundled CLI).
# It holds no secrets; ANTHROPIC_BASE_URL points at the harness gateway, which
# holds the DeepSeek key and forwards only deepseek-flash.
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY docker/builder-package.json /app/package.json
RUN npm install --no-audit --no-fund && npm cache clean --force
COPY src/sandbox/sdk-runner.mjs /app/sdk-runner.mjs
RUN useradd --create-home --uid 10001 agent && mkdir -p /agent-home /work && chown -R agent:agent /agent-home /work
USER agent
WORKDIR /work
ENTRYPOINT ["node", "/app/sdk-runner.mjs"]
