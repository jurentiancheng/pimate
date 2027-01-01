"""会话列表最后消息预览（issue #22）：GET /api/sessions 的 SessionSummary.lastMessagePreview。

覆盖：有消息会话返回截断预览、空会话返回 null、跨用户隔离（bob 看不到 alice 的预览）、
Markdown 内容压成纯文本、超长截断带 …、q 搜索与预览叠加。
SQLite（必跑）与 PG（有 DSN 时跑）同一套断言。
"""

from __future__ import annotations

import json
import os
import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.mcp import McpService

FAKE_PROBE: dict[str, Any] = {"servers": [], "errors": [], "note": "fake"}


def _dsn() -> str | None:
    dsn = os.environ.get("TEST_PG_DSN")
    if dsn:
        return dsn
    env_file = Path(__file__).resolve().parents[1] / ".env"
    if not env_file.exists():
        return None
    for line in env_file.read_text(encoding="utf-8").splitlines():
        if line.startswith("PG_DSN="):
            return line.split("=", 1)[1].strip() or None
    return None


DSN = _dsn()


def _chat(client: TestClient, headers: dict[str, str], sid: str, message: str) -> None:
    with client.stream(
        "POST", "/api/chat", headers=headers, json={"sessionId": sid, "message": message}
    ) as resp:
        assert resp.status_code == 200, resp.text
        for _ in resp.iter_lines():
            pass


@pytest.fixture(params=["sqlite", "pg"])
def client(request: pytest.FixtureRequest, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return json.loads(json.dumps(FAKE_PROBE))

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)

    if request.param == "sqlite":
        cfg = Settings(
            runtime_dir=tmp_path / "runtime",
            driver="mock",
            pi_bin=str(tmp_path / "no-such-pi"),
            model_base_url="",
            auth_mode="gateway",
        )
    else:
        if not DSN:
            pytest.skip("未配置 PG_DSN，跳过 PG 预览用例")
        schema = f"agent_demo_test_{uuid.uuid4().hex[:8]}"
        cfg = Settings(
            runtime_dir=tmp_path / "runtime",
            driver="mock",
            pi_bin=str(tmp_path / "no-such-pi"),
            model_base_url="",
            pg_dsn=DSN or "",
            pg_schema=schema,
            auth_mode="gateway",
        )
        # 跑完即删 schema
        import atexit

        def _cleanup() -> None:
            import psycopg2

            conn = psycopg2.connect(DSN, connect_timeout=8)
            try:
                conn.autocommit = True
                with conn.cursor() as cur:
                    cur.execute(f"drop schema if exists {schema} cascade")
            finally:
                conn.close()

        atexit.register(_cleanup)
    cfg.ensure_dirs()
    with TestClient(create_app(cfg), client=("127.0.0.1", 50000)) as c:
        yield c


ALICE = {"X-User-Id": "alice"}
BOB = {"X-User-Id": "bob"}


def _make_session(client: TestClient, headers: dict[str, str], title: str | None = None) -> str:
    resp = client.post("/api/sessions", json={"title": title} if title else {}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["sessionId"]


def _find(items: list[dict[str, Any]], sid: str) -> dict[str, Any]:
    for i in items:
        if i["sessionId"] == sid:
            return i
    raise AssertionError(f"session {sid} not in list")


def test_session_with_messages_returns_preview(client: TestClient) -> None:
    """有消息的会话：lastMessagePreview = 最后一条消息内容的截断预览。"""
    headers = ALICE
    sid = _make_session(client, headers, "测试会话")
    _chat(client, headers, sid, "你好，请介绍一下自己")

    items = client.get("/api/sessions", headers=headers).json()["items"]
    item = _find(items, sid)
    preview = item["lastMessagePreview"]
    assert preview is not None
    assert isinstance(preview, str)
    assert len(preview) <= 81  # 80 字符 + 可能的 …
    # mock 驱动固定回答 MOCK_TEXT（"北京当前21℃，晴。"，见 app/pi/session.py:27）
    assert "北京" in preview


def test_empty_session_returns_null_preview(client: TestClient) -> None:
    """空会话（无消息）：lastMessagePreview 为 null。"""
    headers = ALICE
    sid = _make_session(client, headers, "空会话")

    items = client.get("/api/sessions", headers=headers).json()["items"]
    item = _find(items, sid)
    assert item["lastMessagePreview"] is None


def test_preview_isolated_per_user(client: TestClient) -> None:
    """跨用户隔离：bob 看不到 alice 会话的预览。"""
    alice_sid = _make_session(client, ALICE, "alice 的私密会话")
    _chat(client, ALICE, alice_sid, "这是 alice 的 private note")

    # bob 的列表里没有 alice 的会话
    bob_items = client.get("/api/sessions", headers=BOB).json()["items"]
    bob_sids = {i["sessionId"] for i in bob_items}
    assert alice_sid not in bob_sids

    # alice 自己能看见预览
    alice_items = client.get("/api/sessions", headers=ALICE).json()["items"]
    alice_item = _find(alice_items, alice_sid)
    assert alice_item["lastMessagePreview"] is not None


def test_preview_truncates_long_content(client: TestClient) -> None:
    """超长内容：预览截断至 ≤80 字符（超出加 …）。"""
    headers = ALICE
    sid = _make_session(client, headers, "长消息测试")
    # 发一条超长消息（mock 模型会原样回显或生成回复）
    long_msg = "A" * 200
    _chat(client, headers, sid, long_msg)

    items = client.get("/api/sessions", headers=headers).json()["items"]
    item = _find(items, sid)
    preview = item["lastMessagePreview"]
    assert preview is not None
    # 预览长度 ≤81（80 + …）或恰为 80（无截断时）
    assert len(preview) <= 81


def test_preview_with_q_search(client: TestClient) -> None:
    """q 搜索与预览叠加：搜索命中的会话仍带预览。"""
    headers = ALICE
    sid = _make_session(client, headers, "budget planning")
    _chat(client, headers, sid, "帮我查一下 Kubernetes 的调度策略")

    items = client.get("/api/sessions", params={"q": "kubernetes"}, headers=headers).json()["items"]
    assert len(items) == 1
    item = items[0]
    assert item["sessionId"] == sid
    assert item["lastMessagePreview"] is not None


def test_preview_field_always_present(client: TestClient) -> None:
    """无论有无消息，lastMessagePreview 字段总存在（null 或缺省）。"""
    headers = ALICE
    s1 = _make_session(client, headers, "会话甲")
    s2 = _make_session(client, headers, "会话乙")
    _chat(client, headers, s1, "你好")

    items = client.get("/api/sessions", headers=headers).json()["items"]
    for item in items:
        assert "lastMessagePreview" in item
        # 值要么是 None，要么是字符串
        assert item["lastMessagePreview"] is None or isinstance(item["lastMessagePreview"], str)


# ---------------------------------------------------------------- preview_text 纯函数


def test_preview_text_strips_markdown() -> None:
    """Markdown 记号被剥离：代码块/行内代码/链接/标题/列表/表格只留可读文本。"""
    from app.services.history import preview_text

    content = (
        "# 标题\n\n"
        "这是**加粗**和`行内代码`。\n\n"
        "```python\nprint('hello')\n```\n\n"
        "- 列表项一\n- 列表项二\n\n"
        "> 引用文字\n\n"
        "[链接文字](https://example.com)\n\n"
        "| 列1 | 列2 |\n|---|---|\n| a | b |\n"
    )
    result = preview_text(content)
    assert result is not None
    # 代码块内容不应出现
    assert "print" not in result
    # Markdown 记号不应出现
    assert "#" not in result
    assert "**" not in result
    assert "`" not in result
    assert "> " not in result
    assert "- " not in result
    # 可读文字应保留
    assert "标题" in result
    assert "加粗" in result
    assert "行内代码" in result
    assert "列表项一" in result
    assert "引用文字" in result
    assert "链接文字" in result


def test_preview_text_truncates_long_content() -> None:
    """超长内容截断至 ≤80 字符，超出加 …。"""
    from app.services.history import preview_text

    long_text = "A" * 200
    result = preview_text(long_text)
    assert result is not None
    assert len(result) == 81  # 80 字符 + …
    assert result.endswith("…")
    assert result.startswith("A" * 80)


def test_preview_text_returns_none_for_empty() -> None:
    """空内容 / None / 只有空白 → None。"""
    from app.services.history import preview_text

    assert preview_text(None) is None
    assert preview_text("") is None
    assert preview_text("   \n\t  ") is None
    assert preview_text("```\n```") is None  # 只有空代码块（剥掉后无实质文字）


def test_preview_text_respects_custom_limit() -> None:
    """limit 参数可自定义截断长度。"""
    from app.services.history import preview_text

    text = "B" * 100
    result = preview_text(text, limit=50)
    assert result is not None
    assert len(result) == 51  # 50 + …
    assert result.endswith("…")
