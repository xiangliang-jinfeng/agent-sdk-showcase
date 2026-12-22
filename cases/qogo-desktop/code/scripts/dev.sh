#!/usr/bin/env bash
# Runs Qogo Dev with live reload (go tool mygo dev) beside the everyday
# Qogo, with its own settings in QOGO_DATA_DIR.
# Usage: scripts/dev.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export QOGO_DATA_DIR="${QOGO_DATA_DIR:-$HOME/Library/Application Support/Qogo-dev}"
mkdir -p "$QOGO_DATA_DIR"

echo "==> mygo dev (data in $QOGO_DATA_DIR)"
cd "$ROOT"
exec go tool mygo dev
