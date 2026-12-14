#!/bin/bash
# Nightly Sussex Drive -> Documents sync - SOURCE COPY (not loaded by launchd directly).
#
# launchd cannot exec scripts inside ~/Documents/ (macOS TCC), so this file is
# copied to ~/bin/drive-sync-cron.sh and the plist points there. The sync
# itself (scripts/documents/drive-sync.mts) stays in the repo and reads
# .env.local from the pm-platform folder, same as a manual run.
#
# PREVIEW BY DEFAULT. Each night writes the full audit table to
#   ~/Library/Logs/drive-sync/preview-YYYY-MM-DD.txt
# and logs a 'dry_run' row in project_drive_syncs. Nothing is uploaded.
#
# To go live (Zarina, after she has approved a preview):
#   touch ~/.drive-sync-apply
# To go back to preview only:
#   rm ~/.drive-sync-apply
#
# A live run is refused, and the night falls back to a preview, unless the
# pm-platform folder is on main and has the file-name filter (siblingLosers).
# Without that filter the sync uploads drafts and redlines.
#
# Setup:
#   cp scripts/documents/drive-sync-cron.sh ~/bin/ && chmod +x ~/bin/drive-sync-cron.sh
#   cp scripts/documents/com.ahc.drive-sync.plist ~/Library/LaunchAgents/
#   launchctl load ~/Library/LaunchAgents/com.ahc.drive-sync.plist
#
# Manual run: bash ~/bin/drive-sync-cron.sh

set -uo pipefail

PM_DIR="/Users/amh_holdings/Documents/AMH Claude/pm-platform"
SCRIPT="scripts/documents/drive-sync.mts"
APPLY_FLAG="$HOME/.drive-sync-apply"
LOG_DIR="$HOME/Library/Logs/drive-sync"
LOG_FILE="$LOG_DIR/drive-sync.log"
mkdir -p "$LOG_DIR"

export PATH="/Users/amh_holdings/.nvm/versions/node/v24.15.0/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin"
export HOME="${HOME:-/Users/amh_holdings}"

ts() { date "+%Y-%m-%d %H:%M:%S"; }
log() { echo "[$(ts)] $*" >> "$LOG_FILE"; }

cd "$PM_DIR" || { log "Cannot cd to $PM_DIR"; exit 1; }
if [[ ! -f "$SCRIPT" ]]; then
  log "Missing $SCRIPT - is pm-platform on a branch without the Drive sync? (git -C \"$PM_DIR\" branch --show-current)"
  exit 1
fi

MODE="preview"
if [[ -f "$APPLY_FLAG" ]]; then
  BRANCH="$(git branch --show-current 2>/dev/null)"
  if [[ "$BRANCH" != "main" ]]; then
    log "Apply switch is on, but pm-platform is on '$BRANCH', not main. Running a preview instead."
  elif ! grep -q "siblingLosers" src/lib/drive-sync-config.ts; then
    log "Apply switch is on, but main has no file-name filter yet. Running a preview instead."
  else
    MODE="apply"
  fi
fi

OUT="$LOG_DIR/$([[ $MODE == apply ]] && echo applied || echo preview)-$(date +%Y-%m-%d).txt"
ARGS=()
[[ $MODE == apply ]] && ARGS=(--apply)

log "Starting Drive sync ($MODE) -> $OUT"
if node node_modules/.bin/tsx "$SCRIPT" "${ARGS[@]+"${ARGS[@]}"}" > "$OUT" 2>&1; then
  log "Done OK: $(grep -E '^new [0-9]+|^uploaded [0-9]+' "$OUT" | tr '\n' ' ')"
else
  rc=$?
  log "Failed with exit $rc - see $OUT"
  exit $rc
fi

# Keep 60 days of nightly output.
find "$LOG_DIR" -name '*-20*.txt' -mtime +60 -delete 2>/dev/null
exit 0
