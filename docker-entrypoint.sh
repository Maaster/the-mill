#!/bin/sh
set -e

DATA_DIR="${DATA_DIR:-/data}"

if [ "$(id -u)" = "0" ]; then
  TARGET_UID="${PUID:-$(id -u node)}"
  TARGET_GID="${PGID:-$(id -g node)}"
  mkdir -p "$DATA_DIR"
  CURRENT_OWNER="$(stat -c '%u:%g' "$DATA_DIR" 2>/dev/null || true)"
  if [ "$CURRENT_OWNER" != "${TARGET_UID}:${TARGET_GID}" ]; then
    chown -h "${TARGET_UID}:${TARGET_GID}" "$DATA_DIR" 2>/dev/null || true
  fi
  for entry in "$DATA_DIR"/* "$DATA_DIR"/.[!.]* "$DATA_DIR"/..?*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    if [ "$(basename "$entry")" = "card-images" ] && [ "$CURRENT_OWNER" = "${TARGET_UID}:${TARGET_GID}" ]; then
      continue
    fi
    chown -Rh "${TARGET_UID}:${TARGET_GID}" "$entry" 2>/dev/null || true
  done
  exec su-exec "${TARGET_UID}:${TARGET_GID}" "$@"
fi

exec "$@"
