#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"

REMOTE_HOST="${REMOTE_HOST:-imkdir}"
REMOTE_USER="${REMOTE_USER:-}"
SSH_KEY_PATH="${SSH_KEY_PATH:-}"
REMOTE_APP_DIR="${REMOTE_APP_DIR:-/srv/imkdiread/current}"
REMOTE_DB_PATH="${REMOTE_DB_PATH:-/srv/imkdiread/shared/database.sqlite}"
REMOTE_BACKUP_DIR="${REMOTE_BACKUP_DIR:-/srv/imkdiread/shared/backups}"
DEPLOY_REF="${DEPLOY_REF:-HEAD}"

LOCAL_MODE=0
FRONTEND_ONLY=0
BACKEND_RELEASE_REF="refs/plato/backend-release"
ALLOW_DIRTY=0
RUN_BACKUP=1
RUN_INSTALL=1
RUN_SMOKE=1
RUN_LINT=1
RUN_RESTART=1
SKIP_HEALTHCHECK=0
SYSTEMD_SERVICE="${SYSTEMD_SERVICE:-imkdiread}"
HEALTHCHECK_URL="${HEALTHCHECK_URL:-}"
HEALTHCHECK_SET=0
[[ -n "$HEALTHCHECK_URL" ]] && HEALTHCHECK_SET=1

usage() {
  cat <<EOF
Usage: scripts/deploy.sh [options]

Deploy Plato end-to-end from a local checkout to the VPS, or run on-host
release steps directly on the VPS (--local or auto-detected).

Remote orchestration options (default when run locally):
  --host HOST           Override remote host or SSH alias (default: $REMOTE_HOST)
  --user USER           Override remote user (default: from SSH config)
  --key PATH            Override SSH key path (default: from SSH config)
  --remote-dir DIR      Override remote app directory (default: $REMOTE_APP_DIR)
  --remote-db PATH      Override remote SQLite path (default: $REMOTE_DB_PATH)
  --ref GIT_REF         Git ref or commit to deploy (default: $DEPLOY_REF)
  --allow-dirty         Allow deploying with uncommitted local changes
                        (still pushes committed --ref, not working tree edits)
  --frontend-only       Deploy only frontend/ changes; no backend install,
                        database backup/schema, smoke tests or service restart
                        (requires a recorded successful full deployment)
  --skip-backup         Skip pre-deploy remote snapshot and local DB backup
  --skip-healthcheck    Skip post-release HTTP health check

On-host / pass-through options:
  --local               Run on-host release steps directly on this machine
  --skip-install        Skip dependency installation
  --skip-smoke          Skip backend smoke tests
  --skip-lint           Skip frontend lint
  --skip-restart        Skip systemd restart
  --service NAME        Override the systemd service name (default: $SYSTEMD_SERVICE)
  --health-url URL      Verify the deployed app with GET URL after release
                        (default in remote mode: https://imkdiread.com/api/health)
  --help                Show this help

Environment:
  REMOTE_HOST, REMOTE_USER, SSH_KEY_PATH, REMOTE_APP_DIR, REMOTE_DB_PATH,
  REMOTE_BACKUP_DIR, DEPLOY_REF, SYSTEMD_SERVICE, HEALTHCHECK_URL, DB_PATH
EOF
}

log() {
  printf '\n==> %s\n' "$1"
}

fail() {
  printf '\nERROR: %s\n' "$1" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      [[ $# -ge 2 ]] || fail "--host requires a value"
      REMOTE_HOST="$2"
      shift
      ;;
    --user)
      [[ $# -ge 2 ]] || fail "--user requires a value"
      REMOTE_USER="$2"
      shift
      ;;
    --key)
      [[ $# -ge 2 ]] || fail "--key requires a value"
      SSH_KEY_PATH="$2"
      shift
      ;;
    --remote-dir)
      [[ $# -ge 2 ]] || fail "--remote-dir requires a value"
      REMOTE_APP_DIR="$2"
      shift
      ;;
    --remote-db)
      [[ $# -ge 2 ]] || fail "--remote-db requires a value"
      REMOTE_DB_PATH="$2"
      shift
      ;;
    --ref)
      [[ $# -ge 2 ]] || fail "--ref requires a value"
      DEPLOY_REF="$2"
      shift
      ;;
    --allow-dirty)
      ALLOW_DIRTY=1
      ;;
    --frontend-only)
      FRONTEND_ONLY=1
      ;;
    --skip-backup)
      RUN_BACKUP=0
      ;;
    --skip-healthcheck)
      SKIP_HEALTHCHECK=1
      ;;
    --local)
      LOCAL_MODE=1
      ;;
    --skip-install)
      RUN_INSTALL=0
      ;;
    --skip-smoke)
      RUN_SMOKE=0
      ;;
    --skip-lint)
      RUN_LINT=0
      ;;
    --skip-restart)
      RUN_RESTART=0
      ;;
    --service)
      [[ $# -ge 2 ]] || fail "--service requires a value"
      SYSTEMD_SERVICE="$2"
      shift
      ;;
    --health-url)
      [[ $# -ge 2 ]] || fail "--health-url requires a value"
      HEALTHCHECK_URL="$2"
      HEALTHCHECK_SET=1
      shift
      ;;
    --help)
      usage
      exit 0
      ;;
    *)
      fail "Unknown option: $1"
      ;;
  esac
  shift
done

if [[ $FRONTEND_ONLY -eq 1 ]]; then
  RUN_BACKUP=0
  RUN_SMOKE=0
  RUN_RESTART=0
fi

if [[ $LOCAL_MODE -eq 0 && "$ROOT_DIR" == "$REMOTE_APP_DIR" ]] && command -v systemctl >/dev/null 2>&1; then
  LOCAL_MODE=1
fi

# A checkout can advance even when a release fails. Track the backend commit
# separately, and never infer the running backend version from HEAD alone.
run_local_deploy() {
  cd "$ROOT_DIR"
  local backend_release=""
  local full_release_commit=""
  local explicit_db_path="${DB_PATH:-}"

  if [[ $FRONTEND_ONLY -eq 1 ]]; then
    backend_release="$(git rev-parse --verify "${BACKEND_RELEASE_REF}^{commit}" 2>/dev/null)" \
      || fail "No verified backend release recorded. Run a full deployment first."
    [[ -z "$(git status --porcelain --untracked-files=normal)" ]] \
      || fail "Frontend-only deployment requires a clean on-host checkout."
    if ! git diff --quiet --no-ext-diff "$backend_release" HEAD -- . ':(exclude)frontend/**'; then
      fail "Changes outside frontend/ since the last backend release; run a full deployment."
    fi
    log "Frontend-only release (backend stays at ${backend_release:0:7})"
  else
    if git rev-parse --verify HEAD >/dev/null 2>&1; then
      # Invalidate before any backend work; a failed or partial release must
      # not authorize a subsequent frontend-only deployment.
      git update-ref -d "$BACKEND_RELEASE_REF"
      if [[ -z "$(git status --porcelain --untracked-files=normal -- . ':(exclude)frontend/**')" ]]; then
        full_release_commit="$(git rev-parse HEAD)"
      fi
    fi

    if [[ -f "$BACKEND_DIR/.env" ]]; then
      log "Loading backend environment from backend/.env"
      set -a
      # shellcheck disable=SC1091
      source "$BACKEND_DIR/.env"
      set +a
    fi

    if [[ -n "$explicit_db_path" ]]; then
      export DB_PATH="$explicit_db_path"
    fi

    log "Preparing backend media directories"
    mkdir -p \
      "$BACKEND_DIR/public/files" \
      "$BACKEND_DIR/public/imgs/covers" \
      "$BACKEND_DIR/public/imgs/avatars" \
      "$BACKEND_DIR/public/imgs/users/avatars" \
      "$BACKEND_DIR/public/imgs/screensavers" \
      "$BACKEND_DIR/public/imgs/genres"
  fi

  if [[ $RUN_INSTALL -eq 1 ]]; then
    if [[ $FRONTEND_ONLY -eq 1 ]]; then
      log "Installing frontend dependencies"
      npm ci --prefix frontend --include=dev
    else
      log "Installing dependencies"
      npm install
    fi
  else
    log "Skipping dependency install"
  fi

  log "Type-checking frontend"
  (
    cd "$FRONTEND_DIR"
    ./node_modules/.bin/tsc -b
  )

  log "Bundling frontend"
  (
    cd "$FRONTEND_DIR"
    ./node_modules/.bin/vite build
  )

  if [[ $RUN_LINT -eq 1 ]]; then
    log "Linting frontend"
    npm run lint --prefix frontend
  else
    log "Skipping frontend lint"
  fi

  if [[ $FRONTEND_ONLY -eq 1 ]]; then
    log "Skipping backend schema, smoke tests and service restart (frontend-only)"
  else
    log "Ensuring backend database schema"
    npm run db:ensure --prefix backend

    if [[ $RUN_SMOKE -eq 1 ]]; then
      log "Running backend smoke tests"
      npm run test:smoke --prefix backend
    else
      log "Skipping backend smoke tests"
    fi

    if [[ $RUN_RESTART -eq 1 ]]; then
      log "Restarting systemd service: $SYSTEMD_SERVICE"
      if [[ "$(id -u)" -eq 0 ]]; then
        systemctl restart "$SYSTEMD_SERVICE"
        systemctl status "$SYSTEMD_SERVICE" --no-pager
      else
        sudo systemctl restart "$SYSTEMD_SERVICE"
        sudo systemctl status "$SYSTEMD_SERVICE" --no-pager
      fi
    else
      log "Skipping service restart"
    fi
  fi

  if [[ $SKIP_HEALTHCHECK -eq 0 && -n "$HEALTHCHECK_URL" ]]; then
    log "Checking health endpoint: $HEALTHCHECK_URL"
    local attempt=1
    local max_attempts=10
    while true; do
      if curl --fail --silent --show-error "$HEALTHCHECK_URL"; then
        printf '\n'
        break
      fi
      if [[ $attempt -ge $max_attempts ]]; then
        fail "Health check failed after $max_attempts attempts: $HEALTHCHECK_URL"
      fi
      attempt=$((attempt + 1))
      sleep 1
    done
  fi

  if [[ $FRONTEND_ONLY -eq 0 && -n "$full_release_commit" && $RUN_RESTART -eq 1 && $RUN_INSTALL -eq 1 ]]; then
    if [[ "$(git rev-parse HEAD)" == "$full_release_commit" && -z "$(git status --porcelain --untracked-files=normal -- . ':(exclude)frontend/**')" ]]; then
      git update-ref "$BACKEND_RELEASE_REF" "$full_release_commit"
      log "Recorded backend release ${full_release_commit:0:7}"
    else
      log "Backend release not recorded: non-frontend checkout changed during release"
    fi
  elif [[ $FRONTEND_ONLY -eq 0 ]]; then
    log "Backend release not recorded: requires clean backend sources, dependency installation and restart"
  fi

  log "Deployment automation complete"
}

run_remote_deploy() {
  command -v git >/dev/null 2>&1 || fail "git is required"
  command -v ssh >/dev/null 2>&1 || fail "ssh is required"
  if [[ -n "$SSH_KEY_PATH" && ! -f "$SSH_KEY_PATH" ]]; then
    fail "SSH key not found: $SSH_KEY_PATH"
  fi

  local commit_sha
  commit_sha="$(git -C "$ROOT_DIR" rev-parse --verify "${DEPLOY_REF}^{commit}")" \
    || fail "Unable to resolve git ref: $DEPLOY_REF"

  if [[ $ALLOW_DIRTY -eq 0 && -n "$(git -C "$ROOT_DIR" status --porcelain)" ]]; then
    fail "Working tree has uncommitted changes. Deploy pushes committed git history (${DEPLOY_REF}); commit or stash changes first, or pass --allow-dirty."
  fi

  if [[ $SKIP_HEALTHCHECK -eq 0 && $HEALTHCHECK_SET -eq 0 ]]; then
    HEALTHCHECK_URL="https://imkdiread.com/api/health"
  fi

  local ssh_args=()
  if [[ -n "$SSH_KEY_PATH" ]]; then
    ssh_args=(-i "$SSH_KEY_PATH")
  fi
  local remote_target="${REMOTE_USER:+${REMOTE_USER}@}${REMOTE_HOST}"

  if [[ $RUN_BACKUP -eq 1 ]]; then
    local timestamp
    timestamp="$(date '+%Y%m%d-%H%M%S')"
    local remote_snapshot="${REMOTE_BACKUP_DIR}/database-pre-deploy-${timestamp}.sqlite"

    log "Creating pre-deploy SQLite snapshot on $REMOTE_HOST"
    ssh ${ssh_args[@]+"${ssh_args[@]}"} "$remote_target" /bin/bash -ls -- "$REMOTE_DB_PATH" "$REMOTE_BACKUP_DIR" "$remote_snapshot" <<'EOF'
set -euo pipefail
remote_db_path="$1"
remote_backup_dir="$2"
remote_snapshot="$3"

command -v sqlite3 >/dev/null 2>&1 || {
  echo "sqlite3 is not installed on the remote host" >&2
  exit 1
}
[[ -f "$remote_db_path" ]] || {
  echo "Remote database not found: $remote_db_path" >&2
  exit 1
}

mkdir -p "$remote_backup_dir"
sqlite3 "$remote_db_path" ".backup '$remote_snapshot'"
chmod 600 "$remote_snapshot" || true
echo "Saved remote snapshot: $remote_snapshot"
EOF

    log "Downloading verified local SQLite backup"
    local sync_args=(--host "$REMOTE_HOST" --remote-db "$REMOTE_DB_PATH")
    [[ -n "$REMOTE_USER" ]] && sync_args+=(--user "$REMOTE_USER")
    [[ -n "$SSH_KEY_PATH" ]] && sync_args+=(--key "$SSH_KEY_PATH")
    bash "$ROOT_DIR/scripts/sync-vps-database.sh" "${sync_args[@]}"
  else
    log "Skipping pre-deploy database backup"
  fi

  log "Pushing ${DEPLOY_REF} (${commit_sha:0:7}) to ${REMOTE_HOST}:${REMOTE_APP_DIR}"
  if [[ -n "$SSH_KEY_PATH" ]]; then
    local git_ssh_cmd
    printf -v git_ssh_cmd 'ssh -i %q' "$SSH_KEY_PATH"
    GIT_SSH_COMMAND="$git_ssh_cmd" git -C "$ROOT_DIR" push --force \
      "ssh://${remote_target}${REMOTE_APP_DIR}" \
      "${commit_sha}:refs/heads/deploy-incoming"
  else
    git -C "$ROOT_DIR" push --force \
      "ssh://${remote_target}${REMOTE_APP_DIR}" \
      "${commit_sha}:refs/heads/deploy-incoming"
  fi

  log "Fast-forwarding remote checkout in $REMOTE_APP_DIR"
  ssh ${ssh_args[@]+"${ssh_args[@]}"} "$remote_target" /bin/bash -ls -- "$REMOTE_APP_DIR" "$FRONTEND_ONLY" "$BACKEND_RELEASE_REF" <<'EOF'
set -euo pipefail
remote_app_dir="$1"
frontend_only="$2"
backend_release_ref="$3"
cd "$remote_app_dir"

cleanup_incoming() {
  git show-ref --verify --quiet refs/heads/deploy-incoming && git branch -D deploy-incoming >/dev/null 2>&1 || true
}
trap cleanup_incoming EXIT

if [[ $frontend_only -eq 1 ]]; then
  backend_release="$(git rev-parse --verify "${backend_release_ref}^{commit}" 2>/dev/null)" || {
    echo "No verified backend release recorded. Run a full deployment first." >&2
    exit 1
  }
  if [[ -n "$(git status --porcelain --untracked-files=normal)" ]]; then
    echo "Frontend-only deployment requires a clean on-host checkout." >&2
    exit 1
  fi
  if ! git merge-base --is-ancestor HEAD deploy-incoming; then
    echo "Frontend-only deployment requires a fast-forward from the current checkout." >&2
    exit 1
  fi
  for revision in HEAD deploy-incoming; do
    if ! git diff --quiet --no-ext-diff "$backend_release" "$revision" -- . ':(exclude)frontend/**'; then
      echo "Changes outside frontend/ since the last backend release; run a full deployment." >&2
      git diff --name-status --no-renames "$backend_release" "$revision" -- . ':(exclude)frontend/**' >&2
      exit 1
    fi
  done
else
  git checkout -- package-lock.json frontend/package-lock.json backend/package-lock.json 2>/dev/null || true

  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "Remote checkout $remote_app_dir has uncommitted tracked changes; aborting deploy." >&2
    exit 1
  fi

  # A full release may change backend sources before its on-host steps run.
  git update-ref -d "$backend_release_ref"
fi

git merge --ff-only deploy-incoming
git branch -D deploy-incoming
EOF

  local remote_flags=(--local --service "$SYSTEMD_SERVICE")
  [[ $FRONTEND_ONLY -eq 1 ]] && remote_flags+=(--frontend-only)
  [[ $RUN_INSTALL -eq 0 ]] && remote_flags+=(--skip-install)
  [[ $RUN_SMOKE -eq 0 ]] && remote_flags+=(--skip-smoke)
  [[ $RUN_LINT -eq 0 ]] && remote_flags+=(--skip-lint)
  [[ $RUN_RESTART -eq 0 ]] && remote_flags+=(--skip-restart)
  if [[ $SKIP_HEALTHCHECK -eq 1 ]]; then
    remote_flags+=(--skip-healthcheck)
  elif [[ -n "$HEALTHCHECK_URL" ]]; then
    remote_flags+=(--health-url "$HEALTHCHECK_URL")
  fi

  log "Running remote release steps on $REMOTE_HOST"
  ssh ${ssh_args[@]+"${ssh_args[@]}"} "$remote_target" /bin/bash -ls -- "$REMOTE_APP_DIR" "$REMOTE_DB_PATH" "${remote_flags[@]}" <<'EOF'
set -euo pipefail
remote_app_dir="$1"
remote_db_path="$2"
shift 2
cd "$remote_app_dir"
DB_PATH="$remote_db_path" bash scripts/deploy.sh "$@"
EOF
}

if [[ $LOCAL_MODE -eq 1 ]]; then
  run_local_deploy
else
  run_remote_deploy
fi
