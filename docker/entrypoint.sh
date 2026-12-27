#!/bin/sh
# Starts as root only to make the NAS folders writable, then runs the app as PUID:PGID.
set -e
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

if [ "$(id -u)" = "0" ]; then
  for dir in "$DATA_DIR" "$PHOTOS_DIR" "$BACKUP_DIR"; do
    mkdir -p "$dir"
    # Only walk the folder when its owner is wrong, so a large photo folder doesn't slow every start.
    if [ "$(stat -c %u:%g "$dir")" != "$PUID:$PGID" ]; then
      echo "Setting owner of $dir to $PUID:$PGID"
      chown -R "$PUID:$PGID" "$dir"
    fi
  done
  exec su-exec "$PUID:$PGID" "$@"
fi
exec "$@"
