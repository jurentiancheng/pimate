#!/usr/bin/env python3
"""M1 验收断言（A1–A8）：`apps/<id>/` 真的成了一等实体。

只用标准库发 HTTP/SSE；A8 核库：--store pg 需要 psycopg2（后端 requirements 已有），
--store sqlite 用标准库 sqlite3 直读本地库（默认 runtime/murre.db，或 MURRE_DB）。
用法：
    python3 backend/tools/accept_chain.py --app qingpu
    python3 backend/tools/accept_chain.py --app demo --base http://127.0.0.1:5173
    python3 backend/tools/accept_chain.py --app demo --store sqlite
    python3 backend/tools/accept_chain.py --app qingpu --skip-mutate   # 不改 AGENTS.md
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

REPO = Path(__file__).resolve().parents[2]
CHECKS: list[tuple[str, bool, str]] = []
# 身份走网关头（账号体系已移除，docs/36 §4）：local 模式被忽略，gateway 模式必须带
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
        {"sessionId": session_id, "message": message, "requestId": "accept_m1"},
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


def expected_skills(base: str, app: dict) -> set[str]:
    """app 声明的技能集合；`skills: null` = 继承平台全部已启用技能。"""
    declared = app.get("skills")
    if declared is not None:
        return set(declared)
    items = json_of(base, "GET", "/api/skills")[1].get("items") or []
    return {i["name"] for i in items if i.get("enabled")}


def session_skills(base: str, sid: str) -> set[str]:
    _, body = json_of(base, "GET", f"/api/sessions/{sid}")
    return {s.get("name") for s in body.get("skills") or []}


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
    """与 Settings.sqlite_path 同口径：MURRE_DB > backend/.env MURRE_DB > <runtime>/murre.db。"""
    raw = os.environ.get("MURRE_DB", "").strip() or _env_file_value("MURRE_DB")
    if raw:
        p = Path(raw).expanduser()
        return p if p.is_absolute() else (REPO / p)
    return Path(runtime_dir) / "murre.db"


def db_app_id(sid: str, store: str, runtime_dir: str) -> tuple[dict | None, str]:
    """A8：直接核库（不是看接口返回）：sessions.app_id / user_id / message_count。

    返回 (row_dict, why)；why 非空表示跳过（未配置库）。
    """
    if store == "sqlite":
        import sqlite3

        path = _sqlite_path(runtime_dir)
        if not path.is_file():
            return None, f"SQLite 库不存在：{path}"
        conn = sqlite3.connect(str(path), timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            row = conn.execute(
                "select app_id, user_id, message_count from sessions where id = ?", (sid,)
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
                f"select app_id, user_id, message_count from {schema or 'agent_demo'}.sessions where id = %s",
                (sid,),
            )
            row = cur.fetchone()
    finally:
        conn.close()
    if not row:
        return None, ""
    return {"app_id": row[0], "user_id": row[1], "message_count": row[2]}, ""


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", required=True)
    parser.add_argument("--base", default="http://127.0.0.1:8000")
    parser.add_argument("--apps-dir", default=str(REPO / "apps"))
    parser.add_argument("--runtime-dir", default=str(REPO / "runtime"))
    parser.add_argument("--skip-mutate", action="store_true")
    parser.add_argument("--store", choices=["pg", "sqlite"], default=os.environ.get("ACCEPT_STORE") or "pg")
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()
    base, app_id = args.base, args.app
    print(f"M1 验收 app={app_id} base={base}")

    created: list[str] = []
    try:
        # ---------------------------------------------------------------- A1
        _, body = json_of(base, "GET", "/api/apps")
        apps = body.get("items") or []
        app = next((i for i in apps if i.get("id") == app_id), None)
        ok = check(
            "A1 加载器生效",
            app is not None and len(str(app.get("instructionsHash") or "")) == 12,
            f"app {app_id} 未加载或 instructionsHash 非法：检查 apps/{app_id}/app.yaml 的 id 是否与目录名一致；实际 items={[i.get('id') for i in apps]}",
        )
        if not ok or app is None:
            raise SystemExit(1)
        hash0 = str(app["instructionsHash"])

        # ---------------------------------------------------------------- A2
        _, health = json_of(base, "GET", "/api/health")
        apps_meta = health.get("apps") or {}
        ids = apps_meta.get("ids") or []
        check(
            "A2 服务健康带 app 计数",
            int(apps_meta.get("count") or 0) >= 2 and app_id in ids and "demo" in ids,
            f"实际 apps={apps_meta}",
        )

        # ---------------------------------------------------------------- A3
        status, s1 = json_of(base, "POST", "/api/sessions", {"title": f"accept:{app_id}", "appId": app_id})
        sid = s1.get("sessionId")
        if sid:
            created.append(sid)
        check(
            "A3 建会话绑定 app",
            status == 201 and s1.get("appId") == app_id and s1.get("instructionsHash") == hash0,
            f"status={status} body={s1}",
        )
        if not sid:
            raise SystemExit(1)

        # ---------------------------------------------------------------- A4
        events = chat(base, sid, "你好，简单介绍一下你能做什么", args.timeout)
        ready = first(events, "session_ready")
        check(
            "A4 SSE 首帧一致",
            ready.get("appId") == app_id and ready.get("instructionsHash") == hash0 and ready.get("seq") == 1,
            f"session_ready={json.dumps(ready, ensure_ascii=False)[:300]}",
        )

        # ---------------------------------------------------------------- A5
        other = next((i for i in apps if i.get("id") != app_id), None)
        if other is None:
            check("A5 能力隔离", False, "只有一个 app，无法交叉验证（M1 需要 demo + 第二个 app）")
        else:
            status, s2 = json_of(base, "POST", "/api/sessions", {"title": f"accept:{other['id']}", "appId": other["id"]})
            sid2 = s2.get("sessionId")
            if sid2:
                created.append(sid2)
            mine = session_skills(base, sid)
            theirs = session_skills(base, sid2) if sid2 else set()
            want_mine = expected_skills(base, app)
            want_theirs = expected_skills(base, other)
            check(
                "A5 能力隔离",
                status == 201 and mine == want_mine and theirs == want_theirs and mine != theirs,
                f"{app_id} 实际 {sorted(mine)} 期望 {sorted(want_mine)}；"
                f"{other['id']} 实际 {sorted(theirs)} 期望 {sorted(want_theirs)}",
            )

        # ---------------------------------------------------------------- A6
        status, s3 = json_of(base, "POST", "/api/sessions", {})
        sid3 = s3.get("sessionId")
        if sid3:
            created.append(sid3)
        legacy_events = chat(base, sid3, "1+1 等于几？", args.timeout) if sid3 else []
        legacy_names = [n for n, _ in legacy_events]
        check(
            "A6 无 appId 不回归",
            status == 201 and s3.get("appId") == "demo" and "done" in legacy_names,
            f"status={status} appId={s3.get('appId')} last={legacy_names[-1] if legacy_names else None}",
        )

        # ---------------------------------------------------------------- A7
        agents = Path(args.apps_dir) / app_id / "AGENTS.md"
        copy_path = Path(args.runtime_dir) / "users" / USER / "agents" / sid / "AGENTS.md"
        if args.skip_mutate:
            skip("A7 指令真进 prompt", "--skip-mutate")
        elif not agents.is_file():
            check("A7 指令真进 prompt", False, f"指令文件不存在：{agents}")
        else:
            original = agents.read_text(encoding="utf-8")
            before = sha12(agents)
            try:
                agents.write_text(original + "<!-- accept probe -->\n", encoding="utf-8")
                after = sha12(agents)
            finally:
                agents.write_text(original, encoding="utf-8")
            restored = sha12(agents) == before
            # 会话 agent-dir 里的副本必须与 app 指令文件一致（pi 的 --append-system-prompt 指向它）
            copy_ok = copy_path.is_file() and copy_path.read_text(encoding="utf-8") == original
            check(
                "A7 指令真进 prompt（文件哈希链 + 会话副本）",
                before == hash0 and after != before and restored and copy_ok,
                f"api={hash0} 文件={before} 追加后={after} 还原={restored} 会话副本={copy_ok} path={copy_path}",
            )

        # ---------------------------------------------------------------- A8
        row, why = db_app_id(sid, args.store, args.runtime_dir)
        if why:
            skip("A8 库落库", why)
        else:
            actual = row or {}
            ok = (
                actual.get("app_id") == app_id
                and actual.get("user_id") == USER
                and int(actual.get("message_count") or 0) >= 2
            )
            check(
                f"A8 库落库（{args.store}）",
                ok,
                f"sessions 实际={actual} 期望 app_id={app_id!r} user_id={USER!r} message_count>=2",
            )
    finally:
        for sid in created:
            try:
                http(base, "DELETE", f"/api/sessions/{sid}", timeout=30)
            except (urllib.error.URLError, OSError):
                pass

    failed = [c for c in CHECKS if not c[1]]
    print(f"\n结论：{len(CHECKS) - len(failed)}/{len(CHECKS)} 项通过")
    if failed:
        for name, _, detail in failed:
            print(f"  ❌ {name} —— {detail}")
        return 1
    print(f"PASS ✅ app={app_id}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
