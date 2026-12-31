FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY src/ ./src/
COPY server/table.js ./server/
COPY public/ ./public/
COPY index.html ./
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY server/ ./server/
COPY package.json config.example.json ./
RUN mkdir /config && chown node:node /config
VOLUME ["/config"]
USER node
EXPOSE 8796
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+require('/config/config.json').port+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","server/main.js","--container","--data=/config"]
