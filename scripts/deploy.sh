#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="${PLATO_DEPLOY_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"

REMOTE_HOST="${REMOTE_HOST:-imkdir}"
REMOTE_USER="${REMOTE_USER:-}"
SSH_KEY_PATH="${SSH_KEY_PATH:-}"
REMOTE_APP_DIR="${REMOTE_APP_DIR:-/srv/imkdiread/current}"
REMOTE_DB_PATH="${REMOTE_DB_PATH:-/srv/imkdiread/shared/database.sqlite}"
REMOTE_BACKUP_DIR="${REMOTE_BACKUP_DIR:-/srv/imkdiread/shared/backups}"
REMOTE_RELEASES_DIR="${REMOTE_RELEASES_DIR:-}"
DEPLOY_REF="${DEPLOY_REF:-HEAD}"

LOCAL_MODE=0
FRONTEND_ONLY=0
BACKEND_RELEASE_REF="refs/plato/backend-release"
FRONTEND_RELEASE_REF="refs/plato/frontend-release"
INCOMING_REF=""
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
  --skip-backup         Reuse the current verified VPS backup if it exists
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
  REMOTE_BACKUP_DIR, REMOTE_RELEASES_DIR, DEPLOY_REF, SYSTEMD_SERVICE, HEALTHCHECK_URL, DB_PATH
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
    --incoming-ref)
      [[ $# -ge 2 && "$2" =~ ^refs/plato/incoming/[0-9]+-[0-9]+-[a-f0-9]{12}$ ]] || fail "Invalid incoming release ref."
      INCOMING_REF="$2"
      LOCAL_MODE=1
      shift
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
REMOTE_RELEASES_DIR="${REMOTE_RELEASES_DIR:-$(dirname "$REMOTE_APP_DIR")/releases}"

if [[ $LOCAL_MODE -eq 0 && "$ROOT_DIR" == "$REMOTE_APP_DIR" ]] && command -v systemctl >/dev/null 2>&1; then
  LOCAL_MODE=1
fi

if [[ $SKIP_HEALTHCHECK -eq 0 && $HEALTHCHECK_SET -eq 0 ]]; then
  if [[ $LOCAL_MODE -eq 1 ]]; then
    HEALTHCHECK_URL="http://127.0.0.1:3001/api/health"
  else
    HEALTHCHECK_URL="https://imkdiread.com/api/health"
  fi
fi

# A checkout can advance even when a release fails. Track the backend commit
# separately, and never infer the running backend version from HEAD alone.
run_local_deploy() {
  cd "$ROOT_DIR"
  local previous_revision="$1"
  local backend_release=""
  local full_release_commit=""
  local dependencies_verified="$RUN_INSTALL"
  local next_dist="$STAGED_ROLLBACK/next-frontend-dist"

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

    if [[ $RUN_INSTALL -eq 0 ]] &&
       git diff --quiet "$previous_revision" HEAD -- package.json package-lock.json backend/package.json backend/package-lock.json frontend/package.json frontend/package-lock.json; then
      dependencies_verified=1
    fi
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
    ./node_modules/.bin/vite build --outDir "$next_dist"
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
    log "Checking backend database schema (read-only)"
    npm run db:check --prefix backend

    if [[ $RUN_SMOKE -eq 1 ]]; then
      log "Running backend smoke tests"
      npm run test:smoke --prefix backend
    else
      log "Skipping backend smoke tests"
    fi

  fi

  log "Installing the verified frontend build"
  [[ -s "$next_dist/index.html" ]] || fail "Frontend build is missing index.html."
  chmod -R a+rX "$next_dist"
  local previous_dist="$STAGED_ROLLBACK/replaced-frontend-dist"
  if [[ -d "$FRONTEND_DIR/dist" ]]; then
    mv -T -- "$FRONTEND_DIR/dist" "$previous_dist"
  fi
  if ! mv -T -- "$next_dist" "$FRONTEND_DIR/dist"; then
    [[ ! -d "$previous_dist" ]] || mv -T -- "$previous_dist" "$FRONTEND_DIR/dist"
    fail "Could not install the frontend build."
  fi
  if [[ -d "$previous_dist" ]]; then
    rm -rf --one-file-system -- "$previous_dist"
  fi

  if [[ $FRONTEND_ONLY -eq 0 ]]; then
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
      if curl --fail --silent --show-error --max-time 5 "$HEALTHCHECK_URL"; then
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

  if [[ $FRONTEND_ONLY -eq 0 && -n "$full_release_commit" && $RUN_RESTART -eq 1 && $dependencies_verified -eq 1 && $SKIP_HEALTHCHECK -eq 0 ]]; then
    if [[ "$(git rev-parse HEAD)" == "$full_release_commit" && -z "$(git status --porcelain --untracked-files=normal -- . ':(exclude)frontend/**')" ]]; then
      git update-ref "$BACKEND_RELEASE_REF" "$full_release_commit"
      log "Recorded backend release ${full_release_commit:0:7}"
    else
      log "Backend release not recorded: non-frontend checkout changed during release"
    fi
  elif [[ $FRONTEND_ONLY -eq 0 ]]; then
    log "Backend release not recorded: requires clean backend sources, verified dependencies, restart, and a health check"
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

  local remote_target="${REMOTE_USER:+${REMOTE_USER}@}$REMOTE_HOST"
  local incoming_ref="refs/plato/incoming/$(date -u +%s)-$$-${commit_sha:0:12}"
  local ssh_args=()
  if [[ -n "$SSH_KEY_PATH" ]]; then
    ssh_args=(-i "$SSH_KEY_PATH")
    local git_ssh_cmd
    printf -v git_ssh_cmd 'ssh -i %q' "$SSH_KEY_PATH"
    export GIT_SSH_COMMAND="$git_ssh_cmd"
  fi

  log "Uploading ${DEPLOY_REF} (${commit_sha:0:7}) to $REMOTE_HOST"
  git -C "$ROOT_DIR" push "ssh://${remote_target}${REMOTE_APP_DIR}" "${commit_sha}:$incoming_ref"

  local remote_flags=(--local --incoming-ref "$incoming_ref" --service "$SYSTEMD_SERVICE")
  [[ $FRONTEND_ONLY -eq 1 ]] && remote_flags+=(--frontend-only)
  [[ $RUN_BACKUP -eq 0 ]] && remote_flags+=(--skip-backup)
  [[ $RUN_INSTALL -eq 0 ]] && remote_flags+=(--skip-install)
  [[ $RUN_SMOKE -eq 0 ]] && remote_flags+=(--skip-smoke)
  [[ $RUN_LINT -eq 0 ]] && remote_flags+=(--skip-lint)
  [[ $RUN_RESTART -eq 0 ]] && remote_flags+=(--skip-restart)
  if [[ $SKIP_HEALTHCHECK -eq 1 ]]; then
    remote_flags+=(--skip-healthcheck)
  else
    remote_flags+=(--health-url "$HEALTHCHECK_URL")
  fi
  local remote_command
  printf -v remote_command '%q ' /bin/bash -s -- "$REMOTE_APP_DIR" "$REMOTE_DB_PATH" "$REMOTE_RELEASES_DIR" "$REMOTE_BACKUP_DIR" "$incoming_ref" "${remote_flags[@]}"

  log "Running release on $REMOTE_HOST"
  ssh ${ssh_args[@]+"${ssh_args[@]}"} "$remote_target" "$remote_command" <<'EOF'
set -euo pipefail
app_dir="$1"
db_path="$2"
releases_dir="$3"
backup_dir="$4"
incoming_ref="$5"
shift 5
cd "$app_dir"
launcher="$(mktemp)"
cleanup_launcher() {
  rm -f -- "$launcher"
  git update-ref -d "$incoming_ref"
}
trap cleanup_launcher EXIT
git show "$incoming_ref:scripts/deploy.sh" > "$launcher"
PLATO_DEPLOY_ROOT="$app_dir" DB_PATH="$db_path" REMOTE_RELEASES_DIR="$releases_dir" REMOTE_BACKUP_DIR="$backup_dir" bash "$launcher" "$@"
EOF
}

run_host_release() {
  cd "$ROOT_DIR"
  if [[ $FRONTEND_ONLY -eq 0 && -f "$BACKEND_DIR/.env" ]]; then
    local explicit_db_path="${DB_PATH:-}"
    log "Loading backend environment from backend/.env"
    set -a
    # shellcheck disable=SC1091
    source "$BACKEND_DIR/.env"
    set +a
    [[ -z "$explicit_db_path" ]] || export DB_PATH="$explicit_db_path"
  fi
  export DB_PATH="${DB_PATH:-$REMOTE_DB_PATH}"
  DB_PATH="$(realpath "$DB_PATH")"
  RELEASES_DIR="$REMOTE_RELEASES_DIR"
  BACKUP_DIR="$REMOTE_BACKUP_DIR"

  command -v flock >/dev/null 2>&1 || fail "flock is required on the deployment host."
  exec 9>>"$(dirname "$DB_PATH")/deployment.lock"
  flock -n -x 9 || fail "Another deployment is already running."

  local previous_revision backend_release retention_source
  previous_revision="$(git rev-parse --verify "$FRONTEND_RELEASE_REF^{commit}" 2>/dev/null ||
    git rev-parse --verify "$BACKEND_RELEASE_REF^{commit}" 2>/dev/null || git rev-parse HEAD)"
  if [[ -s "$FRONTEND_DIR/dist/index.html" ]] && ! git show-ref --verify --quiet "$FRONTEND_RELEASE_REF"; then
    git update-ref "$FRONTEND_RELEASE_REF" "$previous_revision"
  fi
  if [[ $FRONTEND_ONLY -eq 1 ]]; then
    backend_release="$(git rev-parse --verify "$BACKEND_RELEASE_REF^{commit}" 2>/dev/null)" \
      || fail "No verified backend release recorded. Run a full deployment first."
    for revision in HEAD "${INCOMING_REF:-HEAD}"; do
      git diff --quiet "$backend_release" "$revision" -- . ':(exclude)frontend/**' \
        || fail "Changes outside frontend/ since the last backend release; run a full deployment."
    done
  fi
  if [[ -n "$INCOMING_REF" ]]; then
    git merge-base --is-ancestor HEAD "$INCOMING_REF" || fail "Incoming release must fast-forward the server checkout."
    if [[ $FRONTEND_ONLY -eq 0 ]]; then
      git restore --worktree -- package-lock.json frontend/package-lock.json backend/package-lock.json
    fi
    [[ -z "$(git status --porcelain --untracked-files=normal)" ]] || fail "Remote checkout has uncommitted changes."
  fi

  if [[ -n "$INCOMING_REF" ]]; then
    retention_source="$(git show "$INCOMING_REF:scripts/deploy-retention.sh")"
    # shellcheck disable=SC1091
    source /dev/stdin <<< "$retention_source"
  else
    # shellcheck source=deploy-retention.sh
    source "$ROOT_DIR/scripts/deploy-retention.sh"
  fi
  prepare_release_retention "$previous_revision" "$FRONTEND_DIR/dist" "$DB_PATH" "$RUN_BACKUP"
  if [[ -n "$INCOMING_REF" ]]; then
    git merge --ff-only "$INCOMING_REF"
  fi

  export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1024}"
  run_local_deploy "$previous_revision"
  if [[ $SKIP_HEALTHCHECK -eq 0 && ($RUN_RESTART -eq 1 || $FRONTEND_ONLY -eq 1) ]]; then
    git update-ref "$FRONTEND_RELEASE_REF" HEAD
    publish_release_retention
  else
    log "Release was not verified. Prior rollback and backup were retained."
  fi
}

if [[ $LOCAL_MODE -eq 1 ]]; then
  run_host_release
else
  run_remote_deploy
fi
