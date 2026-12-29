#!/usr/bin/env python3
"""gateway 形态验收 G1–G9（docs/specs/07_acceptance_and_testing.md §1）：真实 HTTP，自起 sidecar 进程（stdlib，无新依赖）。

环境：AUTH_MODE=gateway + GATEWAY_HMAC_SECRET + WRITE_USER_IDS=e2e + PI_TRUSTED_NETS=127.0.0.1/32
      + SQLite 临时库 + PI_DRIVER=mock；端口随机（`python -m app.server --port 0` 的 MURRE_READY）。

用法：
    bash scripts/gateway_accept.sh                 # 自己拉起服务、跑完即关
    python3 backend/tools/gateway_accept.py --keep  # 调试：跑完不杀，打印端口

注意：本工具的 PASS/FAIL 行即产物，被 `scripts/gateway_accept.sh` tee 到 `.dev-logs/`（不入库）。
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND = REPO_ROOT / "backend"
SECRET = "test-secret-20261228"

results: list[tuple[bool, str, str]] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    results.append((ok, name, detail))
    print(f"  {'✅ PASS' if ok else '❌ FAIL'}  {name}" + (f"   [{detail}]" if detail else ""))
    return ok


def sign(uid: str, ts: int | None = None, secret: str = SECRET) -> dict[str, str]:
    stamp = str(int(time.time()) if ts is None else ts)
    digest = hmac.new(secret.encode(), f"{uid}\n{stamp}".encode(), hashlib.sha256).hexdigest()
    return {"X-User-Id": uid, "X-Auth-Ts": stamp, "X-Auth-Sign": f"v1={digest}"}


def http(
    base: str,
    method: str,
    path: str,
    *,
    headers: dict[str, str] | None = None,
    body: dict[str, Any] | None = None,
    timeout: int = 60,
) -> tuple[int, bytes]:
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        f"{base}{path}",
        data=data,
        method=method,
        headers={"Content-Type": "application/json", **(headers or {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def body_of(raw: bytes) -> dict[str, Any]:
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return {}


def code_of(raw: bytes) -> str | None:
    try:
        return json.loads(raw)["error"]["code"]
    except (ValueError, KeyError, TypeError):
        return None


def start_server(work: Path) -> tuple[subprocess.Popen, int]:
    (work / "runtime").mkdir(parents=True, exist_ok=True)
    (work / "runtime" / "mcp.json").write_text(
        json.dumps({"mcpServers": {"probe-srv": {"url": "http://127.0.0.1:3009/mcp"}}}), encoding="utf-8"
    )
    env = {
        **os.environ,
        "PI_LOAD_DOTENV": "0",
        "PI_DRIVER": "mock",
        "PI_BIN": str(work / "no-such-pi"),
        "PI_MODEL_BASE_URL": "",
        "PI_RUNTIME_DIR": str(work / "runtime"),
        "MURRE_DB": str(work / "app.db"),
        "AUTH_MODE": "gateway",
        "GATEWAY_HMAC_SECRET": SECRET,
        "WRITE_USER_IDS": "e2e",
        "PI_TRUSTED_NETS": "127.0.0.1/32",
        "PG_DSN": "",
    }
    proc = subprocess.Popen(
        [sys.executable, "-m", "app.server", "--port", "0", "--log-level", "warning"],
        cwd=str(BACKEND),
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    deadline = time.time() + 40
    while time.time() < deadline:
        line = proc.stdout.readline() if proc.stdout else ""
        if not line:
            if proc.poll() is not None:
                err = proc.stderr.read() if proc.stderr else ""
                raise SystemExit(f"sidecar 提前退出：{err[-2000:]}")
            continue
        if line.startswith("MURRE_READY"):
            return proc, int(json.loads(line.split(" ", 1)[1])["port"])
    raise SystemExit("40s 内没有 MURRE_READY")


def chat(base: str, sid: str, headers: dict[str, str], message: str, request_id: str | None = None) -> tuple[int, bytes]:
    body: dict[str, Any] = {"sessionId": sid, "message": message}
    if request_id:
        body["requestId"] = request_id
    return http(base, "POST", "/api/chat", headers=headers, body=body, timeout=120)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="gateway 形态 G1–G9 验收")
    parser.add_argument("--keep", action="store_true", help="跑完不杀服务（调试）")
    args = parser.parse_args(argv)

    work = Path(tempfile.mkdtemp(prefix="murre-gw-"))
    proc, port = start_server(work)
    base = f"http://127.0.0.1:{port}"
    runtime = work / "runtime"
    users = runtime / "users"
    alice = {"X-User-Id": "alice"}
    bob = {"X-User-Id": "bob"}
    print(f"gateway 验收 base={base} work={work}")

    try:
        # ---------------------------------------------------------------- G1
        print("[G1] 无身份头")
        st, raw = http(base, "GET", "/api/sessions")
        check("G1 /api/sessions 无头 → 401 UNAUTHORIZED", st == 401 and code_of(raw) == "UNAUTHORIZED", f"{st} {code_of(raw)}")
        st, raw = http(base, "GET", "/openapi/v1/sessions")
        check("G1 /openapi/v1/sessions 无头 → 401", st == 401, f"{st} {code_of(raw)}")

        # ---------------------------------------------------------------- G2
        print("[G2] 仅 X-User-Id、无签名：控制台免 HMAC")
        st, raw = http(base, "GET", "/api/sessions", headers=alice)
        check("G2 GET /api/sessions 仅带头 → 200", st == 200, str(st))
        st, raw = http(base, "POST", "/api/sessions", headers=alice, body={})
        sid_main = json.loads(raw)["sessionId"] if st == 201 else ""
        proj = body_of(raw).get("projectId") if st == 201 else None
        check(
            "G2 POST /api/sessions 仅带头 → 201（落默认项目）",
            st == 201 and isinstance(proj, str) and proj.startswith("p_"),
            f"{st} sid={sid_main} projectId={proj}",
        )
        conn = sqlite3.connect(work / "app.db")
        row = conn.execute("select user_id from sessions where id = ?", (sid_main,)).fetchone()
        conn.close()
        check("G2 sessions.user_id = alice", bool(row) and row[0] == "alice", str(row))

        # ---------------------------------------------------------------- G3
        print("[G3] /openapi/v1 必须验签")
        st, raw = http(base, "GET", "/openapi/v1/sessions", headers=alice)
        check("G3 仅带头打 openapi → 401 GATEWAY_SIG_INVALID",
              st == 401 and code_of(raw) == "GATEWAY_SIG_INVALID", f"{st} {code_of(raw)}")
        st, _ = http(base, "GET", "/openapi/v1/sessions", headers=sign("alice"))
        check("G3 对签 → 200", st == 200, str(st))
        forged = sign("bob")
        forged["X-User-Id"] = "alice"
        st, raw = http(base, "GET", "/openapi/v1/sessions", headers=forged)
        check("G3 签 bob 头写 alice → 401", st == 401, f"{st} {code_of(raw)}")
        now = int(time.time())
        skewed = [http(base, "GET", "/openapi/v1/sessions", headers=sign("alice", ts=ts))[0] for ts in (now - 301, now + 301)]
        check("G3 ts±301 → 401", skewed == [401, 401], str(skewed))
        bare = sign("alice")
        bare["X-Auth-Sign"] = bare["X-Auth-Sign"][3:]
        st, raw = http(base, "GET", "/openapi/v1/sessions", headers=bare)
        check("G3 裸 hex（无 v1=）→ 401", st == 401 and code_of(raw) == "GATEWAY_SIG_INVALID", f"{st} {code_of(raw)}")

        # ---------------------------------------------------------------- G4
        print("[G4] 非法 uid")
        before = {p.name for p in users.iterdir()} if users.exists() else set()
        bad = ["../etc", "a/b", "x" * 65, ""]
        codes = []
        for value in bad:
            st, raw = http(base, "GET", "/api/sessions", headers={"X-User-Id": value})
            codes.append((value, st, code_of(raw)))
        after = {p.name for p in users.iterdir()} if users.exists() else set()
        check("G4 非法 uid 全 401 UNAUTHORIZED",
              all(c[1] == 401 and c[2] == "UNAUTHORIZED" for c in codes), str(codes))
        check("G4 非法 uid 未建新目录", after == before, f"{sorted(after - before)}")
        st, raw = http(base, "POST", "/api/sessions", headers={"X-User-Id": "Alice"}, body={})
        check("G4 Alice → 200/201 且归一化 alice",
              st == 201 and json.loads(raw)["userId"] == "alice" and (users / "alice").is_dir(), f"{st}")
        st, _ = http(base, "GET", "/api/sessions", headers={"X-User-Id": " Alice "})
        check("G4 ' Alice ' 前后空格归一化 → 200", st == 200, str(st))

        # ---------------------------------------------------------------- G5
        print("[G5] 跨用户越权（alice 的会话给 bob）")
        st, raw = chat(base, sid_main, alice, "北京天气怎么样？", request_id="R-main")
        check("G5 alice 对话 200 且含 session_ready..done",
              st == 200 and b"session_ready" in raw and b"done" in raw, f"{st} bytes={len(raw)}")
        probes = [
            ("GET", f"/api/sessions/{sid_main}", bob, None),
            ("GET", f"/api/sessions/{sid_main}/detail", bob, None),
            ("GET", f"/api/sessions/{sid_main}/messages", bob, None),
            ("POST", "/api/chat", bob, {"sessionId": sid_main, "message": "hi"}),
            ("DELETE", f"/api/sessions/{sid_main}", bob, None),
        ]
        bad_codes = []
        for method, path, headers, body in probes:
            st, raw = http(base, method, path, headers=headers, body=body)
            bad_codes.append((method, path.split("/")[-1], st, code_of(raw)))
        check("G5 bob 打 alice 会话（5 条路径）全 404 SESSION_NOT_FOUND",
              all(c[2] == 404 and c[3] == "SESSION_NOT_FOUND" for c in bad_codes), str(bad_codes))
        st, raw = http(base, "GET", f"/openapi/v1/sessions/{sid_main}", headers=sign("bob"))
        check("G5 bob 打 /openapi/v1/sessions/{id} → 404", st == 404 and code_of(raw) == "SESSION_NOT_FOUND",
              f"{st} {code_of(raw)}")
        st, raw = http(base, "GET", "/api/sessions", headers=bob)
        ids = [i["sessionId"] for i in json.loads(raw).get("items", [])] if st == 200 else []
        check("G5 bob 列表不含 alice 会话", sid_main not in ids, str(ids))

        # ---------------------------------------------------------------- G6
        print("[G6] 磁盘按 uid 分层")
        alice_dir = users / "alice"
        agents = list((alice_dir / "agents").glob(sid_main))
        check("G6 alice 的 agents/<sid> 存在", bool(agents), str(alice_dir))
        mode = oct(alice_dir.stat().st_mode & 0o777) if alice_dir.exists() else "missing"
        check("G6 users/alice 权限 0700", mode == "0o700", mode)
        http(base, "POST", "/api/sessions", headers=bob, body={})  # 给 bob 建目录，再验不交叉
        bob_dir = users / "bob"
        leaked = [p.name for p in bob_dir.rglob("*") if p.is_file() and sid_main in p.name] if bob_dir.exists() else []
        check("G6 users/bob 下无 alice 会话文件", not leaked, str(leaked))

        # ---------------------------------------------------------------- G7
        print("[G7] MCP 只读 + 探针（凭据不回显）")
        st, raw = http(base, "GET", "/openapi/v1/mcp-servers", headers=sign("alice"))
        body = json.loads(raw) if st == 200 else {}
        item = next((i for i in body.get("items", []) if i["name"] == "probe-srv"), None)
        check("G7 GET /openapi/v1/mcp-servers 200（实例级）", st == 200, str(st))
        check("G7 字段集恰为 7 个（无 env/headers）",
              item is not None and set(item) == {"name", "transport", "url", "state", "exposure", "tools", "error"},
              str(sorted(item)) if item else "missing")
        st, raw = http(base, "POST", "/openapi/v1/mcp-servers/probe-srv/probe", headers=sign("alice"))
        check("G7 POST probe 已存在 → 200", st == 200 and json.loads(raw)["item"]["name"] == "probe-srv", str(st))
        st, raw = http(base, "POST", "/openapi/v1/mcp-servers/nope/probe", headers=sign("alice"))
        check("G7 POST probe 不存在 → 404 MCP_NOT_FOUND", st == 404 and code_of(raw) == "MCP_NOT_FOUND",
              f"{st} {code_of(raw)}")

        # ---------------------------------------------------------------- G8
        print("[G8] 删除会话清磁盘三处")
        rt_alice = alice_dir
        (rt_alice / "pi-sessions").mkdir(parents=True, exist_ok=True)
        (rt_alice / "logs").mkdir(parents=True, exist_ok=True)
        pi_file = rt_alice / "pi-sessions" / f"20261228T000000_{sid_main}.jsonl"
        log_file = rt_alice / "logs" / f"{sid_main}.jsonl"
        pi_file.write_text('{"type":"session"}\n', encoding="utf-8")
        log_file.write_text('{"event":"run_started"}\n', encoding="utf-8")
        agent_dir = rt_alice / "agents" / sid_main
        check("G8 准备：三处文件都存在",
              pi_file.exists() and log_file.exists() and agent_dir.exists(),
              f"pi={pi_file.exists()} log={log_file.exists()} agents={agent_dir.exists()}")
        st, _ = http(base, "DELETE", f"/api/sessions/{sid_main}", headers=alice)
        check("G8 DELETE → 204", st == 204, str(st))
        check("G8 删后 pi-sessions/logs/agents 三处无残留",
              not pi_file.exists() and not log_file.exists() and not agent_dir.exists(),
              f"pi={pi_file.exists()} log={log_file.exists()} agents={agent_dir.exists()}")

        # ---------------------------------------------------------------- G9
        print("[G9] 幂等不跨用户")
        st, raw = http(base, "POST", "/api/sessions", headers=alice, body={})
        sid_g9 = json.loads(raw)["sessionId"]
        st, _ = chat(base, sid_g9, alice, "记住暗号 42", request_id="R-dup")
        check("G9 alice 首轮 200", st == 200, str(st))
        st, raw = http(base, "POST", "/openapi/v1/chat", headers=sign("bob"),
                       body={"sessionId": sid_g9, "message": "hi", "requestId": "R-dup"})
        check("G9 bob 同 sessionId+requestId → 404（不是 409）",
              st == 404 and code_of(raw) == "SESSION_NOT_FOUND", f"{st} {code_of(raw)}")
        st, raw = http(base, "POST", "/openapi/v1/chat", headers=sign("alice"),
                       body={"sessionId": sid_g9, "message": "hi", "requestId": "R-dup"})
        check("G9 alice 重发同 requestId → 409 DUPLICATE_REQUEST",
              st == 409 and code_of(raw) == "DUPLICATE_REQUEST", f"{st} {code_of(raw)}")
    finally:
        if args.keep:
            print(f"[keep] 服务仍在跑：{base}（pid={proc.pid}）")
        else:
            proc.stdin.close() if proc.stdin else None
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.kill(proc.pid, signal.SIGKILL)

    passed = sum(1 for ok, _, _ in results if ok)
    print(f"\n结论：{passed}/{len(results)} 项通过")
    failed = [name for ok, name, _ in results if not ok]
    if failed:
        print("未通过：" + "; ".join(failed))
    if not args.keep:
        shutil.rmtree(work, ignore_errors=True)
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
