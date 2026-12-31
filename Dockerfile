FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
RUN apk upgrade --no-cache

FROM base AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY src/ ./src/
COPY server/table.js ./server/
COPY public/ ./public/
COPY index.html ./
RUN npm run build && for pkg in react react-dom scheduler lucide-react @fontsource-variable/inter; do \
      echo "$pkg" && cat "node_modules/$pkg/LICENSE" && echo || exit 1; \
    done > THIRD_PARTY_NOTICES && npm prune --omit=dev

FROM base
LABEL org.opencontainers.image.source="https://github.com/wranglatang/Reel" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.description="Media libraries, requests and playback history for Unraid"
# Keep the runtime independent of npm, npx, Corepack and Yarn.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/THIRD_PARTY_NOTICES ./
COPY server/ ./server/
COPY LICENSE package.json config.example.json ./
RUN mkdir /config && chown node:node /config
VOLUME ["/config"]
USER node
EXPOSE 8796
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+require('/config/config.json').port+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","server/main.js","--container","--data=/config"]
