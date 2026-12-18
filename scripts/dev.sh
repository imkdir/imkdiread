#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"

# Session launchers can select isolated storage without editing backend/.env.
explicit_db_path="${DB_PATH-}"
explicit_media_dir="${MEDIA_DIR-}"
has_db_path="${DB_PATH+x}"
has_media_dir="${MEDIA_DIR+x}"
if [[ -f "$BACKEND_DIR/.env" ]]; then
  printf '==> Loading backend environment from backend/.env\n'
  set -a
  # shellcheck disable=SC1091
  source "$BACKEND_DIR/.env"
  set +a
fi
if [[ "$has_db_path" ]]; then export DB_PATH="$explicit_db_path"; fi
if [[ "$has_media_dir" ]]; then export MEDIA_DIR="$explicit_media_dir"; fi

cd "$ROOT_DIR"
exec npx concurrently "npm run dev --prefix frontend" "npm run dev --prefix backend"
