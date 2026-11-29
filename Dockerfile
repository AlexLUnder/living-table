FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install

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
RUN npm install --omit=dev

COPY --from=builder /app/dist-client ./dist-client
COPY --from=builder /app/dist-server ./dist-server

RUN mkdir -p /app/data /app/data/generated /app/public/audio

EXPOSE 3001
CMD ["node", "dist-server/index.js"]
