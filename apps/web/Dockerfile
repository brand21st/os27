# Engage OS web app (site, dashboard, festival screens) as a Node server. Built from a
# `turbo prune` output:  pnpm deploy:prepare web  -> deploy/.out/web
# See docs/DEPLOYMENT.md.

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

FROM base AS deps
COPY json/ .
COPY pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY full/ .
# NEXT_PUBLIC_* values are compiled into the browser bundle, so they must exist at build time.
# public.env holds only those public keys (written by the prepare script); no server secrets.
COPY public.env ./public.env
RUN set -a && . ./public.env && set +a \
 && NEXT_OUTPUT=standalone pnpm turbo run build --filter=@engage/web...

FROM node:24-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=8080
WORKDIR /app
# The standalone output keeps the monorepo layout: the server lives at apps/web/server.js.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 8080
CMD ["node", "apps/web/server.js"]
