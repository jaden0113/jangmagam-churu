#!/usr/bin/env bash
# Generate one brief. Optional first argument: YYYY-MM-DD.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PYTHON_BIN:-python3}"
OUT="${DATA_DIR:-$ROOT/data}/briefs"
DATE="${1:-}"
ARGS=(--out "$OUT")
if [[ -n "$DATE" ]]; then
  ARGS+=(--date "$DATE")
fi
exec "$PY" "$ROOT/pipeline/generate.py" "${ARGS[@]}"
