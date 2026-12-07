# Engage OS API. Built from a `turbo prune` output, not the repo root:
#   pnpm deploy:prepare api      -> deploy/.out/api (this Dockerfile + json/, full/, lockfile)
# See docs/DEPLOYMENT.md.

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo

# Dependencies first, from package.json files only, so code changes reuse this layer.
FROM base AS deps
COPY json/ .
COPY pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY full/ .
RUN pnpm turbo run build --filter=@engage/api...
# A self-contained copy of the API with production dependencies only.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @engage/api deploy --legacy --prod /out

FROM node:24-alpine AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 8080
# The API drains on SIGTERM (SHUTDOWN_DRAIN_MS) before closing; run node as PID 1 to receive it.
CMD ["node", "--enable-source-maps", "dist/main.js"]
