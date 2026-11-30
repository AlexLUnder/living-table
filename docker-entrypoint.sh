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
# the temp dir used for uploads and document parsing (TMPDIR, default /tmp). Every directory is
# canonicalised with `realpath -m` and must be inside an allowlist: <workdir>/data or
# <workdir>/public/audio (workdir is /app in the image), and /tmp or /tmp/living-table for TMPDIR. Anything else -> exit 78.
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

# Canonical absolute path: relative paths are resolved from the working directory (like the app does),
# `.` and `..` are collapsed and symlinks in existing components are followed (`realpath -m`), so
# `/app/data/../../etc` or a symlink to /etc is checked as what it really is.
canon() {
  realpath -m -- "$1"
}

refuse() {
  log "refusing to change ownership of '$1' ($2): DB_PATH, GENERATED_DIR and AUDIO_DIR must be inside $ALLOWED_DATA or $ALLOWED_AUDIO, TMPDIR /tmp, inside $ALLOWED_TMP_APP or inside $ALLOWED_DATA"
  exit 78
}

# True if $1 is $2 or below it (both canonical).
inside() {
  case "$1" in
    "$2" | "$2"/*) return 0 ;;
  esac
  return 1
}

# Second line of defence: never a system directory, even if an allowed root were itself a symlink to one.
check_safe() {
  case "$1" in
    "" | / | /bin | /bin/* | /boot | /boot/* | /dev | /dev/* | /etc | /etc/* | /lib | /lib/* | /lib64 | /lib64/* | \
    /proc | /proc/* | /root | /root/* | /sbin | /sbin/* | /sys | /sys/* | /usr | /usr/* | /var | /var/lib | /var/lib/* | \
    /home | /app | /app/node_modules | /app/node_modules/* | /app/dist-server | /app/dist-server/* | /app/dist-client | /app/dist-client/*)
      refuse "$1" "system directory"
      ;;
  esac
}

# Allowlist check for a canonical data directory (database dir, GENERATED_DIR, AUDIO_DIR).
check_data_dir() {
  check_safe "$1"
  inside "$1" "$ALLOWED_DATA" || inside "$1" "$ALLOWED_AUDIO" || refuse "$1" "outside the allowed directories"
}

# Allowlist check for the canonical temp dir: /tmp itself (not recursive: only lt-* leftovers are
# touched there), a dedicated /tmp/living-table folder, or inside the data directory.
check_tmp_dir() {
  check_safe "$1"
  [ "$1" = "$ALLOWED_TMP" ] || inside "$1" "$ALLOWED_TMP_APP" || inside "$1" "$ALLOWED_DATA" ||
    refuse "$1" "outside the allowed directories"
}

# The path itself (not recursive), only if it exists and is not owned by node. Callers pass only
# checked directories or a file name directly inside one; `chown -h` never follows a symlink.
fix_one() {
  [ -e "$1" ] || [ -L "$1" ] || return 0
  find "$1" -maxdepth 0 ! -uid "$NODE_UID" -exec chown -h "$NODE_UID:$NODE_GID" {} +
}

# The path and everything below it, only entries not owned by node (`find` does not follow symlinks).
fix_tree() {
  [ -e "$1" ] || return 0
  find "$1" ! -uid "$NODE_UID" -exec chown -h "$NODE_UID:$NODE_GID" {} +
}

if ! command -v realpath >/dev/null 2>&1; then
  log "realpath not found: refusing to change ownership of anything"
  exit 78
fi

# Allowlist, relative to the working directory (/app in the image): the app's data and audio folders,
# plus /tmp (or /tmp/living-table) for the temp dir. Everything else is refused before any chown.
APP_DIR=$(canon "$(pwd)")
ALLOWED_DATA=$(canon "$APP_DIR/data")
ALLOWED_AUDIO=$(canon "$APP_DIR/public/audio")
ALLOWED_TMP=$(canon /tmp)
ALLOWED_TMP_APP=$(canon /tmp/living-table)

# Directories are canonicalised; the database file keeps its own name inside its (canonical)
# directory, so a database path that is a symlink is handled with `chown -h`, never followed.
DB_RAW=${DB_PATH:-./data/living-table.db}
DB_NAME=$(basename -- "$DB_RAW")
case "$DB_NAME" in
  "" | . | .. | /) refuse "$DB_RAW" "not a file name" ;;
esac
DATA_DIR=$(canon "$(dirname -- "$DB_RAW")")
DB_FILE="$DATA_DIR/$DB_NAME"
GEN_DIR=$(canon "${GENERATED_DIR:-./data/generated}")
AUDIO=$(canon "${AUDIO_DIR:-./public/audio}")
TMP_DIR=$(canon "${TMPDIR:-/tmp}")

for p in "$DATA_DIR" "$GEN_DIR" "$AUDIO"; do
  check_data_dir "$p"
done
check_tmp_dir "$TMP_DIR"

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
