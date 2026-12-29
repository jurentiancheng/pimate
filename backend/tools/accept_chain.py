#!/usr/bin/env python3
"""P0 验收断言（A1–A8）：单实例 + 项目维度（docs/requirements/01_product_framework.md §3.7、§4 P0）。

只跑一个实例（业务系统已降级为部署单位，docs/requirements/01_product_framework.md §3.4）；A8 核库：
--store pg 要 psycopg2，--store sqlite 用标准库 sqlite3 直读本地库（MURRE_DB 或 <runtime>/murre.db）。
用法：
    python3 backend/tools/accept_chain.py
    python3 backend/tools/accept_chain.py --base http://127.0.0.1:5173
    python3 backend/tools/accept_chain.py --store sqlite
    python3 backend/tools/accept_chain.py --skip-mutate     # 不改项目说明
退出码 0 = 全部断言通过。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import quote

REPO = Path(__file__).resolve().parents[2]
CHECKS: list[tuple[str, bool, str]] = []
# 身份走网关头（docs/specs/02_architecture.md §4）：local 模式被忽略，gateway 模式必须带
USER = (os.environ.get("E2E_USER") or "local").strip().lower()


def check(name: str, ok: bool, detail: str = "") -> bool:
    CHECKS.append((name, bool(ok), detail))
    print(f"  {'✅' if ok else '❌'} {name}" + (f" —— {detail}" if detail and not ok else ""))
    return bool(ok)


def skip(name: str, why: str) -> None:
    print(f"  ⏭  {name} SKIP（{why}）")


def http(base: str, method: str, path: str, body: dict | None = None, timeout: int = 120) -> tuple[int, bytes]:
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
    req = urllib.request.Request(
        base.rstrip("/") + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json", "X-User-Id": USER},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def json_of(base: str, method: str, path: str, body: dict | None = None, timeout: int = 120):
    status, raw = http(base, method, path, body, timeout)
    try:
        return status, json.loads(raw or b"{}")
    except json.JSONDecodeError:
        return status, {"_raw": raw.decode("utf-8", "replace")[:400]}


def chat(base: str, session_id: str, message: str, timeout: int = 180) -> list[tuple[str, dict]]:
    status, raw = http(
        base,
        "POST",
        "/api/chat",
        {"sessionId": session_id, "message": message, "requestId": "accept_p0"},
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


def sha12(path: Path) -> str | None:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()[:12]
    except OSError:
        return None


def _env_file_value(key: str) -> str:
    env_file = REPO / "backend" / ".env"
    if not env_file.exists():
        return ""
    for line in env_file.read_text(encoding="utf-8").splitlines():
        k, _, val = line.partition("=")
        if k.strip() == key:
            return val.strip()
    return ""


def _sqlite_path(runtime_dir: str) -> Path:
    raw = os.environ.get("MURRE_DB", "").strip() or _env_file_value("MURRE_DB")
    if raw:
        p = Path(raw).expanduser()
        return p if p.is_absolute() else (REPO / p)
    return Path(runtime_dir) / "murre.db"


def db_session_row(sid: str, store: str, runtime_dir: str) -> tuple[dict | None, str]:
    """A8：直接核库（不是看接口返回）：sessions.project_id / user_id / message_count。"""
    if store == "sqlite":
        import sqlite3

        path = _sqlite_path(runtime_dir)
        if not path.is_file():
            return None, f"SQLite 库不存在：{path}"
        conn = sqlite3.connect(str(path), timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            row = conn.execute(
                "select project_id, user_id, message_count from sessions where id = ?", (sid,)
            ).fetchone()
        finally:
            conn.close()
        return (dict(row) if row else None), ""

    dsn = os.environ.get("PG_DSN", "")
    schema = os.environ.get("PG_SCHEMA", "")
    env_file = REPO / "backend" / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            key, _, val = line.partition("=")
            if not dsn and key.strip() == "PG_DSN":
                dsn = val.strip()
            if not schema and key.strip() == "PG_SCHEMA":
                schema = val.strip()
    if not dsn:
        return None, "未配置 PG_DSN（单机模式）"
    import psycopg2  # 后端依赖，核库用

    conn = psycopg2.connect(dsn, connect_timeout=8)
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"select project_id, user_id, message_count from {schema or 'agent_demo'}.sessions"
                " where id = %s",
                (sid,),
            )
            row = cur.fetchone()
    finally:
        conn.close()
    if not row:
        return None, ""
    return {"project_id": row[0], "user_id": row[1], "message_count": row[2]}, ""


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8000")
    parser.add_argument("--runtime-dir", default=str(REPO / "runtime"))
    parser.add_argument("--skip-mutate", action="store_true")
    parser.add_argument("--store", choices=["pg", "sqlite"], default=os.environ.get("ACCEPT_STORE") or "pg")
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()
    base = args.base
    runtime = Path(args.runtime_dir)
    print(f"P0 验收 base={base} user={USER} store={args.store}")

    created_sessions: list[str] = []
    created_projects: list[str] = []
    try:
        # ---------------------------------------------------------------- A1
        status, project = json_of(base, "POST", "/api/projects", {"name": "验收项目", "description": "P0 验收用"})
        pid = project.get("id")
        if pid:
            created_projects.append(pid)
        root = runtime / "users" / USER / "projects" / str(pid)
        check(
            "A1 项目创建生效（表 + 目录 + AGENTS.md）",
            status == 201
            and bool(pid)
            and (root / "AGENTS.md").is_file()
            and (root / "docs").is_dir()
            and "验收项目" in (root / "AGENTS.md").read_text(encoding="utf-8"),
            f"status={status} pid={pid} root={root}",
        )
        if not pid:
            raise SystemExit(1)

        # ---------------------------------------------------------------- A2
        status, health = json_of(base, "GET", "/api/health")
        auth = health.get("auth") or {}
        check(
            "A2 健康检查（auth.mode/canWrite，无 apps）",
            status == 200 and auth.get("mode") in {"local", "gateway"} and "canWrite" in auth and "apps" not in health,
            f"status={status} auth={auth} 有 apps={'apps' in health}",
        )

        # ---------------------------------------------------------------- A3
        status, s1 = json_of(base, "POST", "/api/sessions", {"title": "accept:p0", "projectId": pid})
        sid = s1.get("sessionId")
        if sid:
            created_sessions.append(sid)
        check(
            "A3 建会话绑定项目",
            status == 201 and s1.get("projectId") == pid and len(str(s1.get("instructionsHash") or "")) == 12,
            f"status={status} body={s1}",
        )
        if not sid:
            raise SystemExit(1)

        # ---------------------------------------------------------------- A4
        events = chat(base, sid, "你好，简单介绍一下你能做什么", args.timeout)
        ready = first(events, "session_ready")
        check(
            "A4 SSE 首帧一致（projectId + instructionsHash + seq=1）",
            ready.get("projectId") == pid and ready.get("seq") == 1 and ready.get("instructionsHash"),
            f"session_ready={json.dumps(ready, ensure_ascii=False)[:300]}",
        )

        # ---------------------------------------------------------------- A5（文档 = 项目内 md，落盘为事实源）
        doc_name = "验收文档"
        status, doc = json_of(base, "POST", f"/api/projects/{pid}/docs", {"name": doc_name, "content": "# 验收\n"})
        doc_path = root / "docs" / f"{doc_name}.md"
        status2, read = json_of(base, "GET", f"/api/projects/{pid}/docs/{quote(doc_name + '.md')}")
        check(
            "A5 文档落盘（POST → docs/*.md → GET 回读）",
            status == 201 and doc_path.is_file() and status2 == 200 and read.get("content") == "# 验收\n",
            f"status={status} path={doc_path} 存在={doc_path.exists()} get={status2}",
        )

        # ---------------------------------------------------------------- A6（文件树 + 路径穿越）
        status, tree = json_of(base, "GET", f"/api/projects/{pid}/files")
        names = {n.get("name") for n in tree.get("items") or []}
        status2, _ = http(base, "GET", f"/api/projects/{pid}/file?path=../etc/passwd")
        check(
            "A6 文件树只含本项目 + 穿越 400",
            status == 200 and {"AGENTS.md", "docs"} <= names and status2 == 400,
            f"status={status} names={sorted(names)} 穿越={status2}",
        )

        # ---------------------------------------------------------------- A7（项目说明真进 prompt）
        agents = root / "AGENTS.md"
        agents_copy = runtime / "users" / USER / "agents" / sid / "AGENTS.md"
        if args.skip_mutate:
            skip("A7 项目说明真进 prompt", "--skip-mutate")
        else:
            before = sha12(agents)
            probe = "P0 验收探针说明"
            status, _ = json_of(base, "PATCH", f"/api/projects/{pid}", {"description": probe})
            after = sha12(agents)
            content_ok = probe in agents.read_text(encoding="utf-8")
            # 新建会话才会重新拷说明（已有会话要等下次启动/重启）
            status2, s2 = json_of(base, "POST", "/api/sessions", {"title": "accept:p0-prompt", "projectId": pid})
            sid2 = s2.get("sessionId")
            if sid2:
                created_sessions.append(sid2)
            copy_path = runtime / "users" / USER / "agents" / str(sid2) / "AGENTS.md"
            copy_ok = copy_path.is_file() and probe in copy_path.read_text(encoding="utf-8")
            check(
                "A7 项目说明真进 prompt（改说明 → AGENTS.md → 会话副本）",
                status == 200 and before != after and content_ok and status2 == 201 and copy_ok,
                f"before={before} after={after} content={content_ok} 新会话={status2} 副本={copy_ok} path={copy_path}",
            )
            _ = agents_copy  # 老会话副本只在重启时刷新，这里不按它断言

        # ---------------------------------------------------------------- A8
        row, why = db_session_row(sid, args.store, args.runtime_dir)
        if why:
            skip("A8 库落库", why)
        else:
            actual = row or {}
            check(
                f"A8 库落库（{args.store}）",
                actual.get("project_id") == pid
                and actual.get("user_id") == USER
                and int(actual.get("message_count") or 0) >= 2,
                f"sessions 实际={actual} 期望 project_id={pid!r} user_id={USER!r} message_count>=2",
            )
    finally:
        for sid in created_sessions:
            try:
                http(base, "DELETE", f"/api/sessions/{sid}", timeout=30)
            except (urllib.error.URLError, OSError):
                pass
        for pid in created_projects:
            try:
                http(base, "DELETE", f"/api/projects/{pid}", timeout=30)
            except (urllib.error.URLError, OSError):
                pass

    failed = [c for c in CHECKS if not c[1]]
    print(f"\n结论：{len(CHECKS) - len(failed)}/{len(CHECKS)} 项通过")
    if failed:
        for name, _, detail in failed:
            print(f"  ❌ {name} —— {detail}")
        return 1
    print("PASS ✅ 单实例 P0")
    return 0


if __name__ == "__main__":
    sys.exit(main())
