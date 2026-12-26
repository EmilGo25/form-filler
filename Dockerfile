# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
# `npm ci` runs the `prepare` script, which writes the pdf.js worker and the font to public/.
COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci

FROM deps AS build
COPY . .
# The Agent SDK's bundled CLI (~335 MB) only serves local subscription mode, never a hosted app.
RUN npm run build \
  && npm prune --omit=dev --ignore-scripts \
  && rm -rf node_modules/@anthropic-ai/claude-agent-sdk-linux-*

FROM base AS run
ENV NODE_ENV=production PORT=3000
COPY --from=build /app/package.json /app/next.config.mjs ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/public ./public
# Next writes its cache under .next at runtime.
COPY --from=build --chown=node:node /app/.next ./.next
USER node
EXPOSE 3000
CMD ["sh", "-c", "exec node_modules/.bin/next start -H 0.0.0.0 -p \"$PORT\""]
