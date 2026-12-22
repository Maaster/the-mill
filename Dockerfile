FROM node:24-alpine AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine AS runtime

RUN apk add --no-cache su-exec

WORKDIR /app
ENV NODE_ENV=production
ENV SOCKET_PORT=3001
ENV TABLE_STATE_PATH=/data/table-state.json

COPY --chown=node:node package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node --from=build /app/server.mjs ./server.mjs
COPY --chown=node:node --from=build /app/server ./server
COPY --chown=node:node --from=build /app/shared ./shared
COPY --chown=node:node --from=build /app/scripts/sync-card-images.mjs ./scripts/sync-card-images.mjs
COPY --chown=node:node --from=build /app/dist ./dist
COPY --chown=node:node --from=build /app/data/cards.sqlite.gz ./seed/cards.sqlite.gz
COPY --chown=node:node --from=build /app/docs/reference/MagicCompRules.txt ./docs/reference/MagicCompRules.txt
COPY --chown=node:node docker-entrypoint.sh ./docker-entrypoint.sh

RUN chmod +x /app/docker-entrypoint.sh && mkdir -p /data && chown -R node:node /app /data

EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.SOCKET_PORT || 3001) + '/api/auth/status').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "server.mjs"]