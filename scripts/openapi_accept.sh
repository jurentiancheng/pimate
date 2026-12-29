#!/usr/bin/env bash
# S3 开放 API 验收：`bash scripts/openapi_accept.sh [--base URL]`
# 没起栈就自己拉起（复用 scripts/e2e.sh --ensure-only，不复制起栈逻辑）；
# 断言在 backend/tools/openapi_accept.py（O1–O6），产物落 docs/acceptance/e2e/openapi/openapi-accept-<时间戳>.log。
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"
LOG_DIR="$REPO/.dev-logs"
mkdir -p "$LOG_DIR"

BASE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --base) BASE="${2:?--base 需要 URL}"; shift 2 ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done

OUT_DIR="docs/acceptance/e2e/openapi"
mkdir -p "$OUT_DIR"
LOG="$OUT_DIR/openapi-accept-$(date +%Y%m%d-%H%M%S).log"

OWNED=0
if [[ -z "$BASE" ]]; then
  echo "→ 没有指定 --base：检查/拉起本机栈（bash scripts/e2e.sh --backend-only --ensure-only）"
  rm -f "$LOG_DIR/stack.pid" "$LOG_DIR/accept_base.txt"
  bash scripts/e2e.sh --backend-only --ensure-only >/dev/null
  BASE="$(cat "$LOG_DIR/accept_base.txt")"
  if [[ -f "$LOG_DIR/stack.pid" ]]; then OWNED=1; fi
fi

cleanup() {
  if [[ "$OWNED" == "1" ]]; then
    kill "$(cat "$LOG_DIR/stack.pid")" 2>/dev/null || true
    rm -f "$LOG_DIR/stack.pid" "$LOG_DIR/endpoints.env"
  fi
}
trap cleanup EXIT INT TERM

echo "→ 目标地址：$BASE    产物：$LOG"
python3 backend/tools/openapi_accept.py --base "$BASE" 2>&1 | tee "$LOG"
