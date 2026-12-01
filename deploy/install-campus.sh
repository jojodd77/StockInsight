#!/usr/bin/env bash
# Install only in this release directory. No sudo/global packages/firewall changes.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p runtime/deps runtime/data
PIP_MIRROR="${PIP_INDEX_URL:-https://pypi.tuna.tsinghua.edu.cn/simple}"
python3 -m pip install --disable-pip-version-check --no-warn-script-location -i "$PIP_MIRROR" --target "$ROOT/runtime/deps" -r backend/requirements.txt
PYTHONPATH="$ROOT/backend:$ROOT/runtime/deps:$ROOT" python3 -c 'from deploy.campus_app import app; print("Campus application imports successfully")'
printf 'Dependencies ready. Configure the assigned Web port before starting the public service.\n'
