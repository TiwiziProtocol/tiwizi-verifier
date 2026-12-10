# Tiwizi Web Verifier v0.1 — synthetic engineering preview, not a production image.
#
# Reproducibility: the base image is pinned by multi-arch index digest (the same Node 24 base as the
# reference server image), dependencies are installed with `npm ci` from the committed lockfile and
# lifecycle scripts are disabled.
# Secrets: the image contains no verifier token, API key, TLS key, configuration or credential data.
# The operator supplies TIWIZI_VERIFIER_API_URL and the token (as TIWIZI_VERIFIER_API_TOKEN_FILE, a
# mounted file) at runtime. It contains no issuer code, issuer storage or signing material.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

FROM ${NODE_IMAGE} AS build
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1 \
    npm_config_audit=false \
    npm_config_fund=false \
    npm_config_update_notifier=false
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json next.config.ts server-entry.mjs ./
COPY src ./src
RUN npm run build

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
RUN groupadd --system --gid 10002 tiwizi-web \
 && useradd --system --uid 10002 --gid tiwizi-web --home-dir /nonexistent --shell /usr/sbin/nologin tiwizi-web
COPY --from=build /src/.next/standalone ./
COPY --from=build /src/.next/static ./.next/static
COPY --from=build /src/server-entry.mjs ./server-entry.mjs
USER 10002:10002
EXPOSE 3000
STOPSIGNAL SIGTERM
# Readiness: configuration is valid and the configured verifier reports itself ready.
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["node", "server-entry.mjs"]
