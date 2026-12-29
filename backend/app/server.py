"""Sidecar 入口（docs/specs/02_architecture.md §3.3）：uvicorn + `MURRE_READY {"port":N}` 握手 + stdin EOF 自杀。

`uvicorn app.main:create_app --factory` 常规用法不受影响（本模块只被 `python -m app.server`
或 PyInstaller 单文件入口调用）。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time

import uvicorn


def _bound_port(server: uvicorn.Server) -> int | None:
    for srv in getattr(server, "servers", []) or []:
        for sock in getattr(srv, "sockets", None) or []:
            try:
                return int(sock.getsockname()[1])
            except OSError:
                continue
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="murre sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("MURRE_PORT", "0") or 0))
    parser.add_argument("--log-level", default="info")
    args = parser.parse_args(argv)

    config = uvicorn.Config(
        "app.main:create_app",
        factory=True,
        host=args.host,
        port=args.port,
        log_level=args.log_level,
    )
    server = uvicorn.Server(config)

    disabled = os.environ.get("MURRE_SIDECAR_DISABLED", "").strip().lower() in {"1", "true", "yes", "on"}
    if disabled:
        server.run()
        return 0

    t = threading.Thread(target=server.run, name="uvicorn", daemon=True)
    t.start()

    deadline = time.monotonic() + 30
    port = None
    while time.monotonic() < deadline:
        if not t.is_alive():
            return 1
        if getattr(server, "started", False):
            port = _bound_port(server)
            if port:
                break
        time.sleep(0.05)
    if not port:
        return 1
    print(f"MURRE_READY {json.dumps({'port': port})}", flush=True)

    def watch_stdin() -> None:
        try:
            while sys.stdin.readline() != "":
                pass
        except (OSError, ValueError):
            pass
        # 父进程死 → EOF → 优雅退出，最多等 5s 后硬退（docs/specs/02_architecture.md §3.3 / §7 S4）
        server.should_exit = True
        timer = threading.Timer(5.0, lambda: os._exit(0))
        timer.daemon = True
        timer.start()

    threading.Thread(target=watch_stdin, name="stdin-watch", daemon=True).start()
    t.join()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
