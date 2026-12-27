#!/bin/sh
# `backup list|create|verify|restore ...` inside the container, run as the app's user so new files keep the right owner.
if [ "$(id -u)" = "0" ]; then
  exec su-exec "${PUID:-1000}:${PGID:-1000}" node /app/src/backup.js "$@"
fi
exec node /app/src/backup.js "$@"
