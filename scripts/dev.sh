#!/usr/bin/env bash
# dev.sh — start all SiliconScope AI services for local development.
#
# Services started (each in a separate terminal pane if supported, otherwise
# as background jobs with output prefixed by service name):
#
#   backend   — Node.js/Express on http://localhost:3000
#   companion — Local Companion on http://127.0.0.1:2727
#   dashboard — Vite dev server on http://localhost:5173 (proxies /api and
#               /dashboard to backend)
#
# Prerequisites:
#   1. backend/.env     — DATABASE_URL, SSCOPE_DASHBOARD_PASSWORD,
#                         COMPANION_SECRET, COMPANION_URL set
#   2. companion/.env   — COMPANION_SECRET (matching backend), and either
#                         SSCOPE_BINARY_PATH or SSCOPE_PROJECT_ROOT set
#   3. Node >= 20 and npm installed
#   4. PostgreSQL running and schema applied
#   5. sscope binary built (agent/build/sscope)
#
# Usage:
#   ./scripts/dev.sh                 # start all three services
#   ./scripts/dev.sh backend         # start only the backend
#   ./scripts/dev.sh companion       # start only the companion
#   ./scripts/dev.sh dashboard       # start only the dashboard

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() { printf '\033[1;36m[dev]\033[0m %s\n' "$*"; }
err() { printf '\033[1;31m[dev]\033[0m %s\n' "$*" >&2; }

start_backend() {
  log "Starting backend (port 3000)…"
  cd "$REPO_ROOT/backend"
  if [[ ! -f .env ]]; then
    err "backend/.env not found. Copy backend/.env.example and fill in the values."
    exit 1
  fi
  set -a; source .env; set +a
  npm run dev
}

start_companion() {
  log "Starting Local Companion (port 2727)…"
  cd "$REPO_ROOT/companion"
  if [[ ! -f .env ]]; then
    err "companion/.env not found. Copy companion/.env.example and fill in the values."
    exit 1
  fi
  # Load companion env vars for validation feedback, but let ts-node read .env directly.
  set -a; source .env; set +a
  if [[ -z "${COMPANION_SECRET:-}" ]]; then
    err "COMPANION_SECRET is not set in companion/.env."
    exit 1
  fi
  npm run dev
}

start_dashboard() {
  log "Starting dashboard dev server (port 5173)…"
  cd "$REPO_ROOT/dashboard"
  npm run dev
}

# ── Service selection ─────────────────────────────────────────────────────────

TARGET="${1:-all}"

case "$TARGET" in
  backend)   start_backend ;;
  companion) start_companion ;;
  dashboard) start_dashboard ;;
  all)
    # Start backend and companion as background processes, dashboard in foreground.
    # Each process prefixes its output with a colour label.
    BACKEND_PID='' COMPANION_PID='' DASHBOARD_PID=''
    cleanup() {
      log "Shutting down services…"
      local pids=()
      [[ -n "$BACKEND_PID"   ]] && pids+=("$BACKEND_PID")
      [[ -n "$COMPANION_PID" ]] && pids+=("$COMPANION_PID")
      [[ -n "$DASHBOARD_PID" ]] && pids+=("$DASHBOARD_PID")
      (( ${#pids[@]} )) && kill "${pids[@]}" 2>/dev/null || true
      (( ${#pids[@]} )) && wait "${pids[@]}" 2>/dev/null || true
    }
    trap cleanup EXIT INT TERM

    (
      cd "$REPO_ROOT/backend"
      if [[ ! -f .env ]]; then
        err "backend/.env not found. Copy backend/.env.example and fill in the values."
        exit 1
      fi
      set -a; source .env; set +a
      npm run dev 2>&1 | sed 's/^/\033[1;33m[backend]\033[0m /'
    ) &
    BACKEND_PID=$!

    (
      cd "$REPO_ROOT/companion"
      if [[ ! -f .env ]]; then
        err "companion/.env not found. Copy companion/.env.example and fill in the values."
        exit 1
      fi
      set -a; source .env; set +a
      if [[ -z "${COMPANION_SECRET:-}" ]]; then
        err "COMPANION_SECRET is not set in companion/.env."
        exit 1
      fi
      npm run dev 2>&1 | sed 's/^/\033[1;35m[companion]\033[0m /'
    ) &
    COMPANION_PID=$!

    (
      cd "$REPO_ROOT/dashboard"
      npm run dev 2>&1 | sed 's/^/\033[1;32m[dashboard]\033[0m /'
    ) &
    DASHBOARD_PID=$!

    log "All services started."
    log "  Backend:   http://localhost:3000"
    log "  Companion: http://127.0.0.1:2727  (loopback only)"
    log "  Dashboard: http://localhost:5173"
    log "Press Ctrl+C to stop all services."

    # Wait for any service to exit (failure) or for Ctrl+C.
    wait "$BACKEND_PID" "$COMPANION_PID" "$DASHBOARD_PID"
    ;;
  *)
    err "Unknown target: $TARGET. Valid values: all, backend, companion, dashboard."
    exit 1
    ;;
esac
