# Engage OS worker (outbox relay, BullMQ consumers, stats roll-ups). Built from a
# `turbo prune` output:  pnpm deploy:prepare worker  -> deploy/.out/worker
# See docs/DEPLOYMENT.md.

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo

FROM base AS deps
COPY json/ .
COPY pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY full/ .
RUN pnpm turbo run build --filter=@engage/worker...
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @engage/worker deploy --legacy --prod /out

FROM node:24-alpine AS runtime
# The health server (GET /health/live, /health/ready) is the only port; it tells the
# platform whether the relay and consumers are running.
ENV NODE_ENV=production HEALTH_HOST=0.0.0.0 HEALTH_PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "dist/main.js"]
