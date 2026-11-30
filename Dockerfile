FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json tsconfig.server.json vite.config.ts ./
COPY client ./client
COPY server ./server
RUN npm run build

FROM node:24-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

# openssh-client opzionale se si usa VISUAL_ADAPTER=ssh
RUN apt-get update && apt-get install -y --no-install-recommends openssh-client && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist-client ./dist-client
COPY --from=builder /app/dist-server ./dist-server

# L'app gira come utente `node` (UID 1000), mai come root. setpriv (util-linux, già nell'immagine
# Debian) serve all'entrypoint per lasciare root: la build fallisce se mancasse.
COPY docker-entrypoint.sh /usr/local/bin/living-table-entrypoint
RUN command -v setpriv \
  && chmod 0755 /usr/local/bin/living-table-entrypoint \
  && mkdir -p /app/data /app/data/generated /app/public/audio \
  && chown -R node:node /app/data /app/public

EXPOSE 3001
# Avviato come root (predefinito): sistema una volta il proprietario dei dati delle installazioni
# precedenti, poi passa per sempre all'utente node. Avviato come node: esegue direttamente l'app.
ENTRYPOINT ["/usr/local/bin/living-table-entrypoint"]
CMD ["node", "dist-server/index.js"]
