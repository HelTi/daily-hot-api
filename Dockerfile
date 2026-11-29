FROM node:24-alpine AS workspace
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/admin-web/package.json ./apps/admin-web/package.json
RUN corepack enable pnpm

FROM workspace AS builder
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build

FROM workspace AS prod-deps
RUN pnpm --filter @ttkit/daily-hot-api install --prod --frozen-lockfile

FROM node:24-alpine AS production

ENV NODE_ENV=production

RUN apk upgrade --no-cache && \
    addgroup -g 1001 -S nodejs && \
    adduser -S nestjs -u 1001 -G nodejs

WORKDIR /app

COPY --chown=nestjs:nodejs package.json ./
COPY --from=prod-deps --chown=nestjs:nodejs /app/node_modules ./node_modules

COPY --chown=nestjs:nodejs --from=builder /app/dist ./dist
COPY --chown=nestjs:nodejs --from=builder /app/healthcheck.js .
COPY --chown=nestjs:nodejs --from=builder /app/views ./views

USER nestjs

EXPOSE 6689

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD node healthcheck.js || exit 1

CMD ["node", "dist/main.js"]
