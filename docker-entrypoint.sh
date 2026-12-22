#!/bin/sh
set -e

DATA_DIR="${DATA_DIR:-/data}"
SEED_CATALOG_GZ="/app/seed/cards.sqlite.gz"
CARD_DB_PATH="${CARD_DATABASE_PATH:-$DATA_DIR/cards.sqlite}"
CARD_DB_GZ_PATH="${CARD_DB_PATH}.gz"

seed_card_catalog() {
  if [ -f "$SEED_CATALOG_GZ" ] && [ ! -e "$CARD_DB_PATH" ] && [ ! -e "$CARD_DB_GZ_PATH" ]; then
    mkdir -p "$(dirname "$CARD_DB_GZ_PATH")" 2>/dev/null || true
    cp "$SEED_CATALOG_GZ" "$CARD_DB_GZ_PATH"
    if [ -n "${TARGET_UID:-}" ] && [ -n "${TARGET_GID:-}" ]; then
      chown -h "${TARGET_UID}:${TARGET_GID}" "$CARD_DB_GZ_PATH" 2>/dev/null || true
    fi
  fi
}

if [ "$(id -u)" = "0" ]; then
  TARGET_UID="${PUID:-$(id -u node)}"
  TARGET_GID="${PGID:-$(id -g node)}"
  mkdir -p "$DATA_DIR"
  seed_card_catalog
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

seed_card_catalog
exec "$@"
