#!/usr/bin/env bash
# 打包 backend 为单文件 sidecar：dist/murre-server（PyInstaller onefile）。
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO/backend"
PY="${PYTHON:-python3}"
[ -x .venv/bin/python ] && PY=".venv/bin/python"

if ! "$PY" -m PyInstaller --version >/dev/null 2>&1; then
  echo "未安装 pyinstaller。请先执行： $PY -m pip install 'pyinstaller>=6.0'" >&2
  exit 1
fi

BUILD="$REPO/desktop/.build"
ENTRY="$BUILD/murre_server_entry.py"
mkdir -p "$BUILD"
cat > "$ENTRY" <<'PY'
from app.server import main

if __name__ == "__main__":
    raise SystemExit(main())
PY

# 依赖：backend/requirements.txt（fastapi / uvicorn[standard] / pydantic / PyYAML / psycopg2-binary）
# 打包需在同一 venv 里装齐 requirements + pyinstaller。
"$PY" -m PyInstaller \
  --onefile --clean --noconfirm \
  --name murre-server \
  --distpath "$REPO/dist" \
  --workpath "$BUILD/work" \
  --specpath "$BUILD" \
  --paths "$REPO/backend" \
  --collect-submodules app \
  --collect-submodules uvicorn \
  --hidden-import app.main \
  --hidden-import uvicorn.logging \
  --hidden-import uvicorn.loops.auto \
  --hidden-import uvicorn.protocols.http.auto \
  --hidden-import uvicorn.protocols.websockets.auto \
  --hidden-import uvicorn.lifespan.on \
  "$ENTRY"

echo "built: $REPO/dist/murre-server"
