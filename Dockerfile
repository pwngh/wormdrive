# Build dist/ on the host with npm ci && npm run build.
FROM node:22-bookworm-slim
WORKDIR /app
COPY LICENSE package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
COPY server/ server/
COPY dist/ dist/
USER node
ENV NODE_ENV=production WORMDRIVE_BIND=0.0.0.0
EXPOSE 8787
CMD ["node", "server/signaling.mjs"]
