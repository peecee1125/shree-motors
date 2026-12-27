FROM node:26-alpine
LABEL org.opencontainers.image.source="https://github.com/peecee1125/shree-motors" \
      org.opencontainers.image.description="Shree Motors service bill archive"
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data/db \
    PHOTOS_DIR=/data/photos \
    BACKUP_DIR=/data/backups \
    TZ=Asia/Kolkata
WORKDIR /app
RUN apk add --no-cache tzdata su-exec
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/entrypoint
COPY --chmod=755 docker/backup.sh /usr/local/bin/backup
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
ENTRYPOINT ["entrypoint"]
CMD ["node", "src/server.js"]
