#!/usr/bin/env python3
"""S3 开放 API 验收断言（O1–O6）：/openapi/v1 的身份、会话、SSE、幂等、删除与审计。

只用标准库发 HTTP/SSE；身份走网关头 X-User-Id（gateway 形态用 E2E_USER，local 形态被忽略）。
用法：
    python3 backend/tools/openapi_accept.py
    python3 backend/tools/openapi_accept.py --base http://127.0.0.1:8000
    E2E_USER=u1 python3 backend/tools/openapi_accept.py      # gateway 形态
退出码 0 = 全部断言通过。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CHECKS: list[tuple[str, bool, str]] = []
USER = (os.environ.get("E2E_USER") or "local").strip().lower()


def check(name: str, ok: bool, detail: str = "") -> bool:
    CHECKS.append((name, bool(ok), detail))
    print(f"  {'✅' if ok else '❌'} {name}" + (f" —— {detail}" if detail and not ok else ""))
    return bool(ok)


def skip(name: str, why: str) -> None:
    print(f"  ⏭  {name} SKIP（{why}）")


def http(
    base: str,
    method: str,
    path: str,
    body: dict | None = None,
    *,
    auth: bool = True,
    timeout: int = 120,
) -> tuple[int, bytes]:
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
    headers = {"Content-Type": "application/json"}
    if auth:
        headers["X-User-Id"] = USER
    req = urllib.request.Request(base.rstrip("/") + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def json_of(base: str, method: str, path: str, body: dict | None = None, *, auth: bool = True, timeout: int = 120):
    status, raw = http(base, method, path, body, auth=auth, timeout=timeout)
    try:
        return status, json.loads(raw or b"{}")
    except json.JSONDecodeError:
        return status, {"_raw": raw.decode("utf-8", "replace")[:400]}


def chat(base: str, session_id: str, message: str, request_id: str, timeout: int = 180) -> list[tuple[str, dict]]:
    status, raw = http(
        base,
        "POST",
        "/openapi/v1/chat",
        {"sessionId": session_id, "message": message, "requestId": request_id},
        timeout=timeout,
    )
    if status != 200:
        return [("http_error", {"status": status, "body": raw.decode("utf-8", "replace")[:400]})]
    events: list[tuple[str, dict]] = []
    for block in raw.decode("utf-8", "replace").split("\n\n"):
        name = data_line = None
        for line in block.splitlines():
            if line.startswith("event: "):
                name = line[len("event: ") :].strip()
            elif line.startswith("data: "):
                data_line = line[len("data: ") :].strip()
        if not name:
            continue
        try:
            events.append((name, json.loads(data_line) if data_line else {}))
        except json.JSONDecodeError:
            events.append((name, {"_raw": data_line}))
    return events


def first(events: list[tuple[str, dict]], event: str) -> dict:
    for name, data in events:
        if name == event:
            return data
    return {}


def audit_has(runtime_dir: Path, request_id: str) -> tuple[bool | None, str]:
    """审计 JSONL 是否含该 requestId；找不到审计文件返回 (None, 原因) 由调用方 SKIP。"""
    files = sorted((runtime_dir / "logs").glob("openapi-audit-*.jsonl"))
    if not files:
        return None, f"未找到 {runtime_dir}/logs/openapi-audit-*.jsonl（服务端 runtime 可能不在本机）"
    hit = any(request_id in f.read_text(encoding="utf-8", errors="replace") for f in files[-2:])
    return hit, ""


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8000")
    parser.add_argument("--runtime-dir", default=str(REPO / "runtime"))
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()
    base = args.base
    print(f"S3 开放 API 验收 base={base} user={USER}")

    _, health = json_of(base, "GET", "/api/health")
    mode = (health.get("auth") or {}).get("mode") or "?"

    # ---------------------------------------------------------------- O1
    status, _ = json_of(base, "GET", "/openapi/v1/sessions", auth=False)
    if mode == "gateway":
        check("O1 无头 401（gateway）", status == 401, f"status={status}")
    else:
        check("O1 无头可达且 uid=local（local）", status == 200, f"status={status} mode={mode}")

    # ---------------------------------------------------------------- O2
    status, body = json_of(base, "GET", "/openapi/v1/apps")
    ids = [i.get("id") for i in body.get("items") or []]
    check("O2 apps 含 demo 与 qingpu", status == 200 and {"demo", "qingpu"} <= set(ids), f"status={status} ids={ids}")

    created: list[str] = []
    try:
        # ------------------------------------------------------------ O3
        status, s1 = json_of(base, "POST", "/openapi/v1/sessions", {"title": "openapi-accept", "appId": "demo"})
        sid = s1.get("sessionId")
        if sid:
            created.append(sid)
        check(
            "O3 建会话 201",
            status == 201 and bool(sid) and s1.get("appId") == "demo" and s1.get("userId") == USER,
            f"status={status} body={s1}",
        )
        if not sid:
            raise SystemExit(1)

        # ------------------------------------------------------------ O4
        request_id = f"accept_{int(time.time() * 1000)}"
        events = chat(base, sid, "你好，简单介绍一下你能做什么", request_id, args.timeout)
        names = [n for n, _d in events]
        check(
            "O4 SSE 有 session_ready..done",
            bool(names) and names[0] == "session_ready" and names[-1] == "done" and bool(first(events, "final_answer")),
            f"events={names[:6]}..{names[-3:] if names else []}",
        )

        hit, why = audit_has(Path(args.runtime_dir), request_id)
        if hit is None:
            skip("O4 审计 JSONL 含 requestId", why)
        else:
            check("O4 审计 JSONL 含 requestId", hit, f"requestId={request_id}")

        # ------------------------------------------------------------ O5
        status, body = json_of(
            base, "POST", "/openapi/v1/chat", {"sessionId": sid, "message": "hi", "requestId": request_id}
        )
        code = (body.get("error") or {}).get("code")
        check("O5 同 requestId 409", status == 409 and code == "DUPLICATE_REQUEST", f"status={status} body={body}")

        # ------------------------------------------------------------ O6
        status, _ = json_of(base, "DELETE", f"/openapi/v1/sessions/{sid}")
        if status == 204:
            created.clear()
        check("O6 DELETE 204", status == 204, f"status={status}")
    finally:
        for sid in created:
            try:
                http(base, "DELETE", f"/openapi/v1/sessions/{sid}", timeout=30)
            except (urllib.error.URLError, OSError):
                pass

    failed = [c for c in CHECKS if not c[1]]
    print(f"\n结论：{len(CHECKS) - len(failed)}/{len(CHECKS)} 项通过")
    if failed:
        for name, _, detail in failed:
            print(f"  ❌ {name} —— {detail}")
        return 1
    print("PASS ✅ openapi")
    return 0


if __name__ == "__main__":
    sys.exit(main())
