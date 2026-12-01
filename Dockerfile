# Multi-arch ARM-compatible Node.js LTS image (supports linux/amd64, linux/arm64, linux/arm/v7)
FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# Install only production dependencies (pure JS, no native compilation required)
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY src ./src

# Prepare persistent data directory owned by non-root node user
RUN mkdir -p /app/data && chown -R node:node /app

USER node

ENV DB_PATH=/app/data/wordle-pinger.db
VOLUME ["/app/data"]

CMD ["node", "src/index.js"]
