#!/usr/bin/env bash
# 打包前把运行时依赖放进 desktop/.build/runtime/（docs/specs/10_desktop_packaging.md §1）：
#   murre-server（PyInstaller onefile）· node（本机 v22）· pi（npm --omit=dev）· pi-cli（启动脚本）
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="$REPO/desktop/.build/runtime"
PI_PKG="@earendil-works/pi-coding-agent@1.8.0"
PI_ENTRY="node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"

mkdir -p "$OUT"

# 1) sidecar：复用既有构建脚本，产物 dist/murre-server 拷进 runtime/
bash "$REPO/scripts/build_sidecar.sh"
cp "$REPO/dist/murre-server" "$OUT/murre-server"
chmod +x "$OUT/murre-server"

# 2) node：打包机版本要对得上 pi 的运行时（v22.*），否则直接报错退出
NODE_BIN="$(command -v node)"
NODE_VERSION="$("$NODE_BIN" -v)"
case "$NODE_VERSION" in
  v22.*) ;;
  *) echo "node 版本不符：$NODE_VERSION（要求 v22.*，与 pi 1.8.0 运行时对齐）" >&2; exit 1 ;;
esac
cp "$NODE_BIN" "$OUT/node"
chmod +x "$OUT/node"

# 3) pi：--omit=dev 只装运行期依赖
npm install --omit=dev --no-audit --no-fund --prefix "$OUT/pi" "$PI_PKG"
[ -f "$OUT/pi/$PI_ENTRY" ] || { echo "pi 入口不存在：$OUT/pi/$PI_ENTRY" >&2; exit 1; }

# 4) pi-cli：自带 node，不依赖系统 PATH
cat > "$OUT/pi-cli" <<'SH'
#!/bin/sh
DIR="$(cd "$(dirname "$0")" && pwd)"
exec "$DIR/node" "$DIR/pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js" "$@"
SH
chmod 0755 "$OUT/pi-cli"

echo "runtime ready: $OUT"
"$OUT/pi-cli" --version
