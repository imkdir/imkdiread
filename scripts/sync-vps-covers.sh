#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_MEDIA_DIR="${LOCAL_MEDIA_DIR:-${MEDIA_DIR:-$ROOT_DIR/data/media}}"
REMOTE_HOST="${REMOTE_HOST:-imkdir}"
REMOTE_USER="${REMOTE_USER:-}"
REMOTE_MEDIA_DIR="${REMOTE_MEDIA_DIR:-/srv/imkdiread/shared/media}"
SSH_KEY_PATH="${SSH_KEY_PATH:-}"
SYNC_SUBDIR="imgs/covers"

DRY_RUN=0
DELETE_REMOTE=0

usage() {
  cat <<EOF
Usage: scripts/sync-vps-covers.sh [options]

Sync Plato media to the VPS.

Defaults:
  - syncs only imgs/covers
  - local root:  $LOCAL_MEDIA_DIR
  - remote root: ${REMOTE_USER:+${REMOTE_USER}@}$REMOTE_HOST:$REMOTE_MEDIA_DIR

Options:
  --media            Sync the entire media tree
  --subdir PATH      Sync only a specific subdirectory of the media directory
                     Examples: imgs/covers, imgs/screensavers, imgs/avatars, files
  --dry-run          Show what would change without uploading
  --delete           Delete remote files that no longer exist locally
  --host HOST        Override remote host or SSH alias (default: $REMOTE_HOST)
  --user USER        Override remote user (default: from SSH config)
  --local-root DIR   Override local media root
  --remote-root DIR  Override remote media root
  --key PATH         Override SSH key path (default: from SSH config)
  --help             Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --media|--public)
      SYNC_SUBDIR=""
      ;;
    --subdir)
      [[ $# -ge 2 ]] || { echo "--subdir requires a value" >&2; exit 1; }
      SYNC_SUBDIR="${2#/}"
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    --delete)
      DELETE_REMOTE=1
      ;;
    --host)
      [[ $# -ge 2 ]] || { echo "--host requires a value" >&2; exit 1; }
      REMOTE_HOST="$2"
      shift
      ;;
    --user)
      [[ $# -ge 2 ]] || { echo "--user requires a value" >&2; exit 1; }
      REMOTE_USER="$2"
      shift
      ;;
    --local-root)
      [[ $# -ge 2 ]] || { echo "--local-root requires a value" >&2; exit 1; }
      LOCAL_MEDIA_DIR="$2"
      shift
      ;;
    --remote-root)
      [[ $# -ge 2 ]] || { echo "--remote-root requires a value" >&2; exit 1; }
      REMOTE_MEDIA_DIR="$2"
      shift
      ;;
    --key)
      [[ $# -ge 2 ]] || { echo "--key requires a value" >&2; exit 1; }
      SSH_KEY_PATH="$2"
      shift
      ;;
    --help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
  shift
done

if [[ ! -d "$LOCAL_MEDIA_DIR" ]]; then
  echo "Local media root not found: $LOCAL_MEDIA_DIR" >&2
  exit 1
fi

if [[ -n "$SSH_KEY_PATH" && ! -f "$SSH_KEY_PATH" ]]; then
  echo "SSH key not found: $SSH_KEY_PATH" >&2
  exit 1
fi

LOCAL_SOURCE="$LOCAL_MEDIA_DIR/"
REMOTE_TARGET="$REMOTE_MEDIA_DIR/"
TARGET_LABEL="entire media tree"

if [[ -n "$SYNC_SUBDIR" ]]; then
  LOCAL_SOURCE="$LOCAL_MEDIA_DIR/$SYNC_SUBDIR/"
  REMOTE_TARGET="$REMOTE_MEDIA_DIR/$SYNC_SUBDIR/"
  TARGET_LABEL="$SYNC_SUBDIR"
fi

if [[ ! -d "$LOCAL_SOURCE" ]]; then
  echo "Local sync source not found: $LOCAL_SOURCE" >&2
  exit 1
fi

RSYNC_ARGS=(
  -av
  --progress
  --exclude='.plato-image-*'
)

if [[ -n "$SSH_KEY_PATH" ]]; then
  RSYNC_ARGS+=(-e "ssh -i $SSH_KEY_PATH")
fi

if [[ $DRY_RUN -eq 1 ]]; then
  RSYNC_ARGS+=(--dry-run)
fi

if [[ $DELETE_REMOTE -eq 1 ]]; then
  RSYNC_ARGS+=(--delete)
fi

remote_target="${REMOTE_USER:+${REMOTE_USER}@}${REMOTE_HOST}"

echo "Syncing $TARGET_LABEL"
echo "from:"
echo "  $LOCAL_SOURCE"
echo "to:"
echo "  $remote_target:$REMOTE_TARGET"

rsync "${RSYNC_ARGS[@]}" \
  "$LOCAL_SOURCE" \
  "$remote_target:$REMOTE_TARGET"
