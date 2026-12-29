#!/usr/bin/env bash
# gateway 形态验收 G1–G9（docs/specs/07_acceptance_and_testing.md §1）：自己拉起 AUTH_MODE=gateway + HMAC + SQLite 临时库的服务，
# 跑完即关。断言在 backend/tools/gateway_accept.py；产物写 .dev-logs/（不入库）。
#
# 用法：bash scripts/gateway_accept.sh [--keep]
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"
LOG_DIR="$REPO/.dev-logs"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/gateway-accept-$(date +%Y%m%d-%H%M%S).log"

echo "→ 产物：$LOG"
set +e
python3 backend/tools/gateway_accept.py "$@" 2>&1 | tee "$LOG"
code="${PIPESTATUS[0]}"
set -e
exit "$code"
