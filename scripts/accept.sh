#!/usr/bin/env bash
# P0 验收：`bash scripts/accept.sh [--base URL] [--skip-mutate] [--store pg|sqlite]`
# 单实例（业务系统已降级为部署单位，docs/requirements/01_product_framework.md §3.4）；没起栈就自己拉起（复用 scripts/e2e.sh --ensure-only）。
# 断言在 backend/tools/accept_chain.py（A1–A8），产物落 docs/acceptance/e2e/accept-<时间戳>.log（.log 已 gitignore）。
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"
LOG_DIR="$REPO/.dev-logs"
mkdir -p "$LOG_DIR"

BASE=""
SKIP_MUTATE=0
STORE="${ACCEPT_STORE:-pg}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --base) BASE="${2:?--base 需要 URL}"; shift 2 ;;
    --store) STORE="${2:?--store 需要 pg|sqlite}"; shift 2 ;;
    --skip-mutate) SKIP_MUTATE=1; shift ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) echo "未知参数：$1（用法：bash scripts/accept.sh [--base URL] [--store pg|sqlite] [--skip-mutate]）" >&2; exit 2 ;;
  esac
done

OUT_DIR="docs/acceptance/e2e"
mkdir -p "$OUT_DIR"
LOG="$OUT_DIR/accept-$(date +%Y%m%d-%H%M%S).log"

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
python3 backend/tools/accept_chain.py --base "$BASE" --store "$STORE" \
  $( [[ "$SKIP_MUTATE" == "1" ]] && printf '%s' --skip-mutate ) 2>&1 | tee "$LOG"
