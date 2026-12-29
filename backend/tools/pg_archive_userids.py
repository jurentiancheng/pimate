#!/usr/bin/env python3
"""P1-4：drop users/tokens 前把老会话的 user_id 留档（docs/specs/02_architecture.md §4.5）。

新代码首次启动会 `drop table users/tokens`（`backend/app/db.py` `_init_sync`），不可回滚；
所以先跑本脚本把 `sessions.user_id` 的 distinct 值写成 CSV 存证。只读，不自动跑，不入库产物。

用法：
    python3 backend/tools/pg_archive_userids.py                 # 读 backend/.env 的 PG_DSN
    python3 backend/tools/pg_archive_userids.py --dsn postgresql://... --schema agent_demo
    python3 backend/tools/pg_archive_userids.py --dry-run       # 只打印，不写文件
"""
from __future__ import annotations

import argparse
import csv
import os
import sys
from datetime import datetime
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


def dsn_from_env_file(path: Path) -> str | None:
    if not path.exists():
        return None
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("PG_DSN="):
            return line.split("=", 1)[1].strip() or None
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="归档 sessions.user_id 的 distinct 值")
    parser.add_argument("--dsn", default=os.environ.get("PG_DSN") or dsn_from_env_file(REPO_ROOT / "backend" / ".env"))
    parser.add_argument("--schema", default=os.environ.get("PG_SCHEMA", "agent_demo"))
    parser.add_argument("--out", default=str(REPO_ROOT / ".dev-logs" / f"pg-userids-{datetime.now().strftime('%Y%m%d-%H%M%S')}.csv"))
    parser.add_argument("--dry-run", action="store_true", help="只打印，不写 CSV")
    args = parser.parse_args(argv)

    if not args.dsn:
        print("缺少 PG_DSN：用 --dsn 传，或配在 backend/.env / 环境变量里", file=sys.stderr)
        return 2

    import psycopg2  # 只用后端依赖，不引新包

    conn = psycopg2.connect(args.dsn, connect_timeout=8)
    try:
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute(f"set search_path to {args.schema}")
            cur.execute(
                "select distinct user_id from sessions where user_id is not null order by user_id"
            )
            user_ids = [row[0] for row in cur.fetchall()]
    finally:
        conn.close()

    print(f"schema={args.schema} distinct user_id={len(user_ids)}")
    for uid in user_ids:
        print(f"  {uid}")
    if args.dry_run:
        return 0
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(["user_id"])
        writer.writerows((uid,) for uid in user_ids)
    print(f"已写入 {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
