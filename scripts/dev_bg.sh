#!/usr/bin/env bash
# 后台启动 dev.sh（脱离终端进程组，避免 Hermes 后台会话清理连带杀掉子进程）
# 用法: bash scripts/dev_bg.sh [start|stop|status]
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIDFILE="$REPO/.dev-logs/dev.pid"
LOG="$REPO/.dev-logs/dev_run.log"

case "${1:-start}" in
  start)
    mkdir -p "$REPO/.dev-logs"
    export PATH="$REPO/.venv/bin:$PATH"
    setsid nohup bash "$REPO/scripts/dev.sh" >>"$LOG" 2>&1 &
    echo $! >"$PIDFILE"
    echo "started pid $(cat "$PIDFILE") log=$LOG"
    ;;
  stop)
    if [[ -f "$PIDFILE" ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
      # 杀整个进程组（dev.sh 及其子进程）
      PGID=$(ps -o pgid= -p "$(cat "$PIDFILE")" | tr -d ' ')
      kill -- "-$PGID" 2>/dev/null || true
      sleep 1
      kill -9 -- "-$PGID" 2>/dev/null || true
      rm -f "$PIDFILE"
      echo "stopped"
    else
      echo "not running"
      rm -f "$PIDFILE"
    fi
    ;;
  status)
    if [[ -f "$PIDFILE" ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
      echo "running pid $(cat "$PIDFILE")"
    else
      echo "not running"
    fi
    ;;
  *)
    echo "usage: $0 [start|stop|status]" >&2; exit 2
    ;;
esac