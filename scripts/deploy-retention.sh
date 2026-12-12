#!/usr/bin/env bash

# Deployment artifacts are staged alongside their final paths so publication
# uses renames on the same filesystem. Previous verified copies survive failure.
prepare_release_retention() {
  local previous_revision="$1"
  local dist="$2"
  local database="$3"
  local create_backup="$4"
  local retired

  mkdir -p -- "$RELEASES_DIR" "$BACKUP_DIR"
  [[ ! -L "$RELEASES_DIR" && ! -L "$BACKUP_DIR" ]] || fail "Release and backup roots must be real directories."
  ROLLBACK_PATH="$RELEASES_DIR/rollback"
  BACKUP_PATH="$BACKUP_DIR/database-pre-deploy.sqlite"
  [[ ! -L "$ROLLBACK_PATH" && ! -L "$BACKUP_PATH" ]] || fail "Managed rollback and backup must not be symlinks."
  if [[ -e "$ROLLBACK_PATH" && ! -f "$ROLLBACK_PATH/previous-revision" ]]; then
    fail "Unrecognized rollback directory: $ROLLBACK_PATH"
  fi
  if [[ -e "$BACKUP_PATH" && ! -f "$BACKUP_PATH" ]]; then
    fail "Unrecognized database backup: $BACKUP_PATH"
  fi
  shopt -s nullglob
  for retired in "$RELEASES_DIR"/rollback-*; do
    if [[ -e "$retired/screensaver-sync" ]]; then
      fail "Move archived screensaver originals out of $retired before rotating rollback copies."
    fi
  done
  shopt -u nullglob

  STAGED_ROLLBACK="$(mktemp -d "$RELEASES_DIR/.deploy-rollback.XXXXXXXX")"
  printf '%s\n' "$previous_revision" > "$STAGED_ROLLBACK/previous-revision"
  if [[ -s "$dist/index.html" ]]; then
    cp -a -- "$dist" "$STAGED_ROLLBACK/frontend-dist"
  fi

  if [[ "$create_backup" -eq 1 || ! -s "$BACKUP_PATH" ]]; then
    log "Backing up the database"
    [[ -f "$database" ]] || fail "Database not found: $database"
    STAGED_BACKUP="$(mktemp "$BACKUP_DIR/.deploy-database.XXXXXXXX")"
    (
      cd "$BACKUP_DIR"
      sqlite3 -readonly "$database" ".backup ${STAGED_BACKUP##*/}"
    )
  else
    STAGED_BACKUP=""
  fi
  [[ "$(sqlite3 -readonly "${STAGED_BACKUP:-$BACKUP_PATH}" 'PRAGMA quick_check;')" == ok ]] \
    || fail "The database backup failed its SQLite integrity check."
}

publish_release_retention() {
  local retired retired_name old_rollback
  [[ -d "$STAGED_ROLLBACK" && -f "$STAGED_ROLLBACK/previous-revision" ]] || fail "Staged rollback is missing."

  printf '%s\n' "$BACKUP_PATH" > "$STAGED_ROLLBACK/database-backup"
  old_rollback="${STAGED_ROLLBACK}.previous"
  if [[ -d "$ROLLBACK_PATH" ]]; then
    mv -T -- "$ROLLBACK_PATH" "$old_rollback"
  fi
  if ! mv -T -- "$STAGED_ROLLBACK" "$ROLLBACK_PATH"; then
    [[ ! -d "$old_rollback" ]] || mv -T -- "$old_rollback" "$ROLLBACK_PATH"
    fail "Could not install the verified rollback."
  fi
  if [[ -n "${STAGED_BACKUP:-}" ]] && ! mv -T -- "$STAGED_BACKUP" "$BACKUP_PATH"; then
    mv -T -- "$ROLLBACK_PATH" "$STAGED_ROLLBACK"
    [[ ! -d "$old_rollback" ]] || mv -T -- "$old_rollback" "$ROLLBACK_PATH"
    fail "Could not install the verified database backup."
  fi
  if [[ -d "$old_rollback" ]]; then
    rm -rf --one-file-system -- "$old_rollback"
  fi

  # Migrate older deploy layouts. Leave unrelated archives and symlinks alone.
  shopt -s nullglob
  for retired in "$RELEASES_DIR"/.deploy-rollback.*; do
    retired_name="${retired##*/}"
    if [[ ! -L "$retired" && -f "$retired/previous-revision" &&
          "$retired_name" =~ ^\.deploy-rollback\.[a-zA-Z0-9]{8}(\.previous)?$ ]] && ! mountpoint -q "$retired"; then
      rm -rf --one-file-system -- "$retired"
    fi
  done
  for retired in "$BACKUP_DIR"/.deploy-database.*; do
    retired_name="${retired##*/}"
    if [[ ! -L "$retired" && -f "$retired" && "$retired_name" =~ ^\.deploy-database\.[a-zA-Z0-9]{8}$ ]]; then
      rm -- "$retired"
    fi
  done
  for retired in "$RELEASES_DIR"/rollback-*; do
    [[ ! -L "$retired" && -d "$retired" ]] && ! mountpoint -q "$retired" || continue
    if [[ -f "$retired/previous-revision" && -s "$retired/frontend-dist/index.html" ]] ||
       [[ -d "$retired/app" && -f "$retired/database.sqlite" ]]; then
      rm -rf --one-file-system -- "$retired"
    fi
  done
  for retired in "$BACKUP_DIR"/database-pre-deploy-*.sqlite; do
    retired_name="${retired##*/}"
    if [[ ! -L "$retired" && -f "$retired" && "$retired_name" =~ ^database-pre-deploy-[0-9]{8}-[0-9]{6}\.sqlite$ ]]; then
      rm -- "$retired"
    fi
  done
  for retired in "$BACKUP_DIR"/deploy-*; do
    if [[ ! -L "$retired" && -f "$retired/released" && -f "$retired/previous-revision" && -s "$retired/dist-previous/index.html" ]] && ! mountpoint -q "$retired"; then
      rm -rf --one-file-system -- "$retired"
    fi
  done
  shopt -u nullglob

  log "Retained one rollback at $ROLLBACK_PATH and one SQLite backup at $BACKUP_PATH"
}
