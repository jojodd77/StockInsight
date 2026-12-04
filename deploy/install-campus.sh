#!/usr/bin/env bash
# Install only in this release directory. No sudo/global packages/firewall changes.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p runtime/deps runtime/data
PIP_MIRROR="${PIP_INDEX_URL:-https://mirrors.pku.edu.cn/pypi/web/simple}"
python3 -m pip install --disable-pip-version-check --no-warn-script-location -i "$PIP_MIRROR" --target "$ROOT/runtime/deps" -r backend/requirements.txt
# 若当前 Python 环境尚未安装 playwright，自动安装并准备 Chromium（与本地三源抓取保持 100% 一致）
if ! PYTHONPATH="$ROOT/runtime/deps" python3 -c "import playwright" 2>/dev/null; then
  python3 -m pip install --disable-pip-version-check --no-warn-script-location -i "$PIP_MIRROR" --target "$ROOT/runtime/deps" playwright || true
fi
PYTHONPATH="$ROOT/runtime/deps" python3 -m playwright install chromium 2>/dev/null || true
PYTHONPATH="$ROOT/backend:$ROOT/runtime/deps:$ROOT" python3 -c 'from deploy.campus_app import app; print("Campus application imports successfully")'
printf 'Dependencies ready. Configure the assigned Web port before starting the public service.\n'
