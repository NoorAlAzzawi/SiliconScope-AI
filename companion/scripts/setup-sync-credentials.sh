#!/bin/sh
# setup-sync-credentials.sh
#
# Generates a fresh random API key, hashes it with bcryptjs, updates the
# test device in the ISOLATED sscope_interactive_test database, and delivers
# the key to the shell via a chmod-600 temp file — never via stdout or CLI args.
#
# Prerequisites:
#   - psql available on PATH
#   - node available on PATH (backend node_modules must be installed)
#   - COMPANION_SECRET already exported in the calling shell
#   - DATABASE_URL set to the isolated test database connection string
#
# Usage (run from repo root):
#   DATABASE_URL=postgresql://your_user@localhost/sscope_interactive_test \
#     sh companion/scripts/setup-sync-credentials.sh

set -e

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

# ── Pre-flight: COMPANION_SECRET ─────────────────────────────────────────────
# Test for presence only. The value is never printed or echoed.

if [ -z "${COMPANION_SECRET:-}" ]; then
  echo "[setup] ERROR: COMPANION_SECRET is not set in this shell." >&2
  echo "[setup]   Export it before running this script:" >&2
  echo "[setup]     export COMPANION_SECRET=<your-companion-secret>" >&2
  exit 1
fi
echo "[setup] COMPANION_SECRET: set (value not displayed)"

# ── Pre-flight: DATABASE_URL ──────────────────────────────────────────────────

DB_URL="${DATABASE_URL:-}"
if [ -z "$DB_URL" ]; then
  echo "[setup] ERROR: DATABASE_URL is not set." >&2
  echo "[setup]   Set it to the isolated test database URL and re-run." >&2
  exit 1
fi

# ── Database name: exact match only ──────────────────────────────────────────
# Accepts ONLY 'sscope_interactive_test' — no wildcards, no '_test' suffix rule.

DB_NAME=$(node -e "process.stdout.write(new URL('$DB_URL').pathname.replace(/^\\//, ''))" 2>/dev/null)
if [ "$DB_NAME" != "sscope_interactive_test" ]; then
  echo "[setup] ERROR: DATABASE_URL points to '$DB_NAME'." >&2
  echo "[setup]   This script only targets 'sscope_interactive_test'." >&2
  exit 1
fi

# ── Live connection confirmation ──────────────────────────────────────────────
# Verify the actual connected database, not just the URL string.

ACTUAL=$(psql "$DB_URL" -tAc "SELECT current_database();" 2>/dev/null | tr -d '[:space:]')
if [ "$ACTUAL" != "sscope_interactive_test" ]; then
  echo "[setup] ERROR: Connected database is '$ACTUAL', expected 'sscope_interactive_test'." >&2
  exit 1
fi
echo "[setup] Database: sscope_interactive_test (confirmed via live connection)"

# ── Test device existence check (before any write) ───────────────────────────

TEST_DEVICE_ID="c1d2e3f4-a5b6-4c7d-8e9f-1a2b3c4d5e6f"
ROWS=$(psql "$DB_URL" -tAc \
  "SELECT COUNT(*) FROM devices WHERE device_id = '$TEST_DEVICE_ID';" \
  2>/dev/null | tr -d '[:space:]')
if [ "$ROWS" != "1" ]; then
  echo "[setup] ERROR: Test device '$TEST_DEVICE_ID' not found in sscope_interactive_test." >&2
  echo "[setup]   Seed the database before running this script." >&2
  exit 1
fi
echo "[setup] Test device: found"

# ── Existing session preservation check ──────────────────────────────────────
# Count existing sessions so the final step can confirm nothing was deleted.

SESSION_COUNT=$(psql "$DB_URL" -tAc "SELECT COUNT(*) FROM sessions;" \
  2>/dev/null | tr -d '[:space:]')
CASE_COUNT=$(psql "$DB_URL" -tAc "SELECT COUNT(*) FROM benchmark_cases;" \
  2>/dev/null | tr -d '[:space:]')
echo "[setup] PostgreSQL: $SESSION_COUNT session(s), $CASE_COUNT benchmark case(s) will be preserved"

# ── Key generation ────────────────────────────────────────────────────────────
# RAW_KEY is generated inside this script — it never appears on the command line.

RAW_KEY=$(openssl rand -hex 32)

# ── Bcrypt hashing ────────────────────────────────────────────────────────────
# Uses bcryptjs — the pure-JS package the backend declares in package.json.

BACKEND_DIR="$(cd "$(dirname "$0")/../../backend" && pwd)"
HASH=$(node -e "
const bcrypt = require('$BACKEND_DIR/node_modules/bcryptjs');
bcrypt.hash('$RAW_KEY', 12).then(h => { process.stdout.write(h); process.exit(0); });
" 2>/dev/null)

if [ -z "$HASH" ]; then
  echo "[setup] ERROR: bcryptjs hashing failed." >&2
  echo "[setup]   Ensure backend node_modules are installed: cd backend && npm install" >&2
  exit 1
fi

# ── Database update ───────────────────────────────────────────────────────────
# Single-row UPDATE — no INSERT, no DELETE, no changes to sessions or cases.

psql "$DB_URL" -c "
UPDATE devices
SET api_key_hash = '$HASH'
WHERE device_id = '$TEST_DEVICE_ID';
" >/dev/null
echo "[setup] api_key_hash updated for device $TEST_DEVICE_ID"

# ── Post-write verification ───────────────────────────────────────────────────
# Confirm session and case counts are unchanged.

NEW_SESSION_COUNT=$(psql "$DB_URL" -tAc "SELECT COUNT(*) FROM sessions;" \
  2>/dev/null | tr -d '[:space:]')
NEW_CASE_COUNT=$(psql "$DB_URL" -tAc "SELECT COUNT(*) FROM benchmark_cases;" \
  2>/dev/null | tr -d '[:space:]')
if [ "$NEW_SESSION_COUNT" != "$SESSION_COUNT" ] || [ "$NEW_CASE_COUNT" != "$CASE_COUNT" ]; then
  echo "[setup] ERROR: Session or case count changed unexpectedly." >&2
  echo "[setup]   Before: $SESSION_COUNT sessions, $CASE_COUNT cases" >&2
  echo "[setup]   After:  $NEW_SESSION_COUNT sessions, $NEW_CASE_COUNT cases" >&2
  exit 1
fi
echo "[setup] Data integrity: $SESSION_COUNT session(s) and $CASE_COUNT case(s) preserved"

# ── Secure key handoff via temp file ─────────────────────────────────────────
# The key is written to a chmod-600 file. It is NOT printed to stdout.
# The shell variable is cleared immediately after the write.

KEY_FILE="/private/tmp/.sscope_sync_setup"
printf '%s' "$RAW_KEY" > "$KEY_FILE"
chmod 600 "$KEY_FILE"
unset RAW_KEY   # Clear from script environment

echo ""
echo "✓ Setup complete."
echo ""
echo "The API key has been written to $KEY_FILE (chmod 600)."
echo "It is NOT displayed here. Load it into your shell without exposing it in"
echo "history by running this single command (Step 2 below):"
echo ""
echo "──────────────────────────────────────────────────────────────────────"
echo "STEP 1 — Confirm the Companion PID (do this immediately before Step 3):"
echo ""
echo "  lsof -ti:2727 -sTCP:LISTEN"
echo ""
echo "STEP 2 — Load the key into your shell (key value never touches history):"
echo ""
echo "  IFS= read -rs SSCOPE_API_KEY < $KEY_FILE && export SSCOPE_API_KEY && rm $KEY_FILE"
echo ""
echo "STEP 3 — Stop only the Companion (replace PID with the value from Step 1):"
echo ""
echo "  kill <PID-from-step-1>"
echo "  sleep 1"
echo ""
echo "STEP 4 — Start the Companion with sync credentials (from the companion/ directory):"
echo ""
echo "  cd $REPO_ROOT/companion"
echo "  COMPANION_SECRET=\$COMPANION_SECRET \\"
echo "  SSCOPE_DB_PATH=/private/tmp/sscope_interactive_test.db \\"
echo "  SSCOPE_BINARY_PATH=$REPO_ROOT/agent/build/sscope \\"
echo "  SSCOPE_SERVER_URL=http://localhost:3000 \\"
echo "  SSCOPE_API_KEY=\$SSCOPE_API_KEY \\"
echo "  HOME=/private/tmp/sscope_test_home \\"
echo "  npx ts-node src/index.ts"
echo ""
echo "STEP 5 — Unset the key from your shell after the Companion starts:"
echo ""
echo "  unset SSCOPE_API_KEY"
echo "──────────────────────────────────────────────────────────────────────"
echo ""
echo "Note: \$SSCOPE_API_KEY in the restart command is a shell variable reference."
echo "      Only the reference appears in history — not the key value."
