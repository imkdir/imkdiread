#!/usr/bin/env bash

set -euo pipefail
umask 077

usage() {
  cat <<'EOF'
Usage: bash scripts/dev-mirror-session.sh [--prepare-only] [--fresh]

Launch dev against a private local copy of the verified Plato mirror.
Reuse sessions/active by default, including saved edits.
--prepare-only  Prepare/validate the session and print paths without starting dev.
--fresh         Archive the existing session, then start from the current baseline.

Mirror root: ${PLATO_DEV_MIRROR_ROOT:-$HOME/.local/share/plato-dev-mirror}
EOF
}

die() { printf '%s\n' "$*" >&2; exit 1; }

fresh=false
launch=true
for arg in "$@"; do
  case "$arg" in
    --prepare-only) launch=false ;;
    --fresh) fresh=true ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; die "Unknown option: $arg" ;;
  esac
done

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
mirror="${PLATO_DEV_MIRROR_ROOT:-$HOME/.local/share/plato-dev-mirror}"
[[ -d "$mirror" ]] || die "No verified Plato mirror found at $mirror."
mirror="$(cd "$mirror" && pwd -P)"
sessions="$mirror/sessions"
active="$sessions/active"
stage=""
archived=""

require_local_disk() {
  local directory="$1" mount_device
  if [[ "$(uname -s)" == Darwin ]]; then
    mount_device="$(df -P "$directory" | awk 'NR==2 {print $1}')"
    [[ "$mount_device" == /dev/disk* ]] || die "Mirror storage must be on a local Mac disk: $directory"
  fi
}

require_local_media() {
  local tree="$1" unexpected device devices
  [[ -d "$tree" && ! -L "$tree" ]] || die "Not a real local media directory: $tree"
  require_local_disk "$tree"
  unexpected="$(find "$tree" -xdev ! -type d ! -type f -print -quit)" || die "Couldn’t inspect media: $tree"
  [[ -z "$unexpected" ]] || die "Media contains a symlink or special file: $unexpected"
  if [[ "$(uname -s)" == Darwin ]]; then
    device="$(stat -f '%d' "$tree")"
    devices="$(find "$tree" -xdev -type d -exec stat -f '%d' {} + | sort -u)"
    [[ "$devices" == "$device" ]] || die "Media contains another mounted filesystem: $tree"
  fi
}

require_storage() {
  local directory="$1"
  [[ -d "$directory" && ! -L "$directory" ]] || die "Storage must be a real directory: $directory"
  require_local_disk "$directory"
  [[ -f "$directory/database.sqlite" && ! -L "$directory/database.sqlite" ]] ||
    die "No regular SQLite database at $directory/database.sqlite."
  [[ -f "$directory/verified.json" && ! -L "$directory/verified.json" ]] ||
    die "Missing verified baseline manifest: $directory/verified.json"
  local suffix
  for suffix in -wal -shm -journal; do
    local sidecar="$directory/database.sqlite$suffix"
    [[ ! -L "$sidecar" && ( ! -e "$sidecar" || -f "$sidecar" ) ]] || die "Database sidecar is not a regular local file: $sidecar"
  done
  require_local_media "$directory/media"
}

[[ ! -L "$sessions" ]] || die "Sessions cannot be a symlink: $sessions"
require_local_disk "$mirror"
mkdir -p "$sessions"
lock="$sessions/.session-lock"
mkdir "$lock" 2>/dev/null || die "Another mirror session is starting or running. Stop it before continuing: $lock"
cleanup() {
  [[ -z "$stage" || ! -d "$stage" ]] || rm -rf "$stage"
  rmdir "$lock"
}
trap cleanup EXIT

if "$fresh" || [[ ! -d "$active" ]]; then
  [[ ! -L "$active" ]] || die "Active session cannot be a symlink: $active"
  if [[ -f "$active/database.sqlite" ]] && command -v lsof >/dev/null && lsof -t -- "$active/database.sqlite" >/dev/null 2>&1; then
    die "Stop the running dev server before replacing its active session."
  fi
  [[ -d "$mirror/current" ]] || die "No baseline at $mirror/current."
  baseline="$(cd "$mirror/current" && pwd -P)"
  case "$baseline" in
    "$sessions"|"$sessions/"*) die "A writable session cannot be used as a baseline." ;;
    "$mirror/"*) ;;
    *) die "Baseline resolves outside the local mirror: $baseline" ;;
  esac
  require_storage "$baseline"
  for suffix in -wal -shm -journal; do
    [[ ! -e "$baseline/database.sqlite$suffix" ]] || die "Baseline must be a closed SQLite snapshot."
  done
  stage="$(mktemp -d "$sessions/.stage.XXXXXX")"
  if [[ "$(uname -s)" == Darwin ]]; then
    # macOS cp -c uses an APFS clone when available, and copies when not.
    cp -cp "$baseline/database.sqlite" "$stage/database.sqlite"
    cp -cRpP "$baseline/media" "$stage/media"
  else
    cp -p "$baseline/database.sqlite" "$stage/database.sqlite"
    cp -RpP "$baseline/media" "$stage/media"
  fi
  cp "$baseline/verified.json" "$stage/verified.json"
  require_storage "$stage"
  chmod u+rw "$stage/database.sqlite"
  chmod -R u+rwX "$stage/media"
  [[ "$(sqlite3 -readonly "$stage/database.sqlite" 'PRAGMA quick_check;')" == ok ]] ||
    die "The staged SQLite snapshot failed its integrity check."
  if [[ -e "$active" ]]; then
    [[ -d "$active" ]] || die "Active storage is not a directory: $active"
    if command -v lsof >/dev/null && lsof -t -- "$active/database.sqlite" >/dev/null 2>&1; then
      die "Dev reopened the session while the new copy was prepared. The current session is unchanged."
    fi
    archived="$(mktemp -d "$sessions/archive-$(date +%Y%m%d-%H%M%S).XXXXXX")"
    rmdir "$archived"
    mv "$active" "$archived"
  fi
  if ! mv "$stage" "$active"; then
    [[ -z "$archived" ]] || mv "$archived" "$active"
    die "Couldn’t activate the prepared session."
  fi
  stage=""
fi

require_storage "$active"
[[ -z "$archived" ]] || printf 'Previous session: %s\n' "$archived"
export DB_PATH="$active/database.sqlite" MEDIA_DIR="$active/media"
printf 'DB_PATH=%s\nMEDIA_DIR=%s\n' "$DB_PATH" "$MEDIA_DIR"
if "$launch"; then bash "$repo/scripts/dev.sh"; fi
