#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
: "${WEB_PORT:?Set WEB_PORT to the teacher-assigned Web port}"
BIND_ADDRESS="${BIND_ADDRESS:-127.0.0.1}"
export PYTHONPATH="$ROOT/backend:$ROOT/runtime/deps:$ROOT"
export STOCKINSIGHT_DB="${STOCKINSIGHT_DB:-$ROOT/runtime/data/research.sqlite3}"
exec python3 -m uvicorn deploy.campus_app:app --host "$BIND_ADDRESS" --port "$WEB_PORT" --workers 1
