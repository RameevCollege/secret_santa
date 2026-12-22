FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --include=optional --no-audit --no-fund \
    && node -e "require('sharp');require('node:sqlite')" \
    && mkdir -p /app/data/live /app/data/demo \
    && chown -R node:node /app/data
COPY --chown=node:node . .
USER node
ENV NODE_ENV=production
VOLUME ["/app/data"]
CMD ["node", "bot/main.ts"]
