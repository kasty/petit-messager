# wrangler installé hors du dossier monté : le dépôt reste sans node_modules.
FROM node:22-bookworm-slim
# workerd refuse de démarrer sans certificats racines (appels sortants, dont CallMeBot).
RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/wrangler
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
ENV PATH="/opt/wrangler/node_modules/.bin:$PATH" WRANGLER_SEND_METRICS=false
WORKDIR /app
CMD ["sh", "/app/docker/worker-entrypoint.sh"]
