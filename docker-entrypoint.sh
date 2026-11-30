#!/bin/sh
# Living Table container entrypoint.
#
# The app always runs as the unprivileged `node` user (UID 1000 in the official Node image).
# - Started as root (the image default): fixes ownership ONLY of the app's own data that is not
#   already owned by `node` (installs created before the image dropped root), then drops privileges
#   for good with `setpriv` (util-linux, part of the Debian base image) and execs the app.
# - Started as any other user (e.g. `user: "1000:1000"` in compose): just execs the app.
#
# Paths touched (never anything else): the database file and its -wal/-shm, session-secret next to
# it, the database directory itself (SQLite creates -wal/-shm there), GENERATED_DIR, AUDIO_DIR and
# the temp dir used for uploads and document parsing (TMPDIR, default /tmp).
set -eu

APP_USER=node

if [ "$(id -u)" != "0" ]; then
  exec "$@"
fi

NODE_UID=$(id -u "$APP_USER")
NODE_GID=$(id -g "$APP_USER")

log() {
  echo "[entrypoint] $*" >&2
}

# Absolute path (relative paths are resolved from the working directory, like the app does).
abspath() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *) printf '%s/%s\n' "$(pwd)" "$1" ;;
  esac
}

# Refuses system directories: a wrong variable must never make us chown half the filesystem.
check_safe() {
  case "$1" in
    "" | / | /bin | /bin/* | /boot | /boot/* | /dev | /dev/* | /etc | /etc/* | /lib | /lib/* | /lib64 | /lib64/* | \
    /proc | /proc/* | /root | /root/* | /sbin | /sbin/* | /sys | /sys/* | /usr | /usr/* | /var | /var/lib | /var/lib/* | \
    /home | /app | /app/node_modules | /app/node_modules/* | /app/dist-server | /app/dist-server/* | /app/dist-client | /app/dist-client/*)
      log "refusing to change ownership of '$1': point DB_PATH, GENERATED_DIR, AUDIO_DIR and TMPDIR at data directories"
      exit 78
      ;;
  esac
}

# The path itself (not recursive), only if it exists and is not owned by node.
fix_one() {
  check_safe "$1"
  [ -e "$1" ] || [ -L "$1" ] || return 0
  find "$1" -maxdepth 0 ! -uid "$NODE_UID" -exec chown -h "$NODE_UID:$NODE_GID" {} +
}

# The path and everything below it, only entries not owned by node.
fix_tree() {
  check_safe "$1"
  [ -e "$1" ] || return 0
  find "$1" ! -uid "$NODE_UID" -exec chown -h "$NODE_UID:$NODE_GID" {} +
}

DB_FILE=$(abspath "${DB_PATH:-./data/living-table.db}")
DATA_DIR=$(dirname "$DB_FILE")
GEN_DIR=$(abspath "${GENERATED_DIR:-./data/generated}")
AUDIO=$(abspath "${AUDIO_DIR:-./public/audio}")
TMP_DIR=$(abspath "${TMPDIR:-/tmp}")

for p in "$DATA_DIR" "$GEN_DIR" "$AUDIO" "$TMP_DIR"; do
  check_safe "$p"
done

mkdir -p "$DATA_DIR" "$GEN_DIR" "$AUDIO" "$TMP_DIR"

fix_one "$DATA_DIR"
for f in "$DB_FILE" "$DB_FILE-wal" "$DB_FILE-shm" "$DATA_DIR/session-secret"; do
  fix_one "$f"
done
if [ -f "$DATA_DIR/session-secret" ]; then
  chmod 600 "$DATA_DIR/session-secret"
fi
fix_tree "$GEN_DIR"
fix_tree "$AUDIO"

# Temp dir: a shared sticky world-writable dir (/tmp, tmpfs) is fine as it is; otherwise it must be
# node's. Leftovers of the app (lt-*) from a root run are handed over so node can clean them up.
if [ -z "$(find "$TMP_DIR" -maxdepth 0 -perm -1777)" ]; then
  fix_one "$TMP_DIR"
fi
find "$TMP_DIR" -mindepth 1 -maxdepth 1 -name 'lt-*' ! -uid "$NODE_UID" -exec chown -R -h "$NODE_UID:$NODE_GID" {} +

if ! command -v setpriv >/dev/null 2>&1; then
  log "setpriv not found: refusing to run the app as root"
  exit 1
fi

export HOME=/home/$APP_USER
exec setpriv --reuid="$NODE_UID" --regid="$NODE_GID" --clear-groups --no-new-privs -- "$@"
