"""开放 API /openapi/v1（docs/36 §6）：薄路由，复用 service；鉴权 + 限流 + 体积 + 幂等 + 审计。

- 身份先走 current_user（gateway 要 X-User-Id），再按需验 gateway 签名：配了 GATEWAY_HMAC_SECRET
  才验，且**只在这里验**（/api/* 控制台免签，docs/36 v1.2 §4.3）。
- 业务逻辑不重复实现：会话/应用端点直接调 /api 同名处理函数（同一套 registry/history/apps 语义）。
- 只读 + 探针：不开放技能/MCP 写接口（docs/36 §6.2）。
"""
from __future__ import annotations

import json
import sys
import time
from collections import deque
from datetime import datetime
from typing import Annotated, Any

import yaml
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response

from ..errors import ApiError
from ..pi.session import now_iso
from ..schemas import ChatRequest, SessionCreateRequest
from . import apps as apps_api
from . import chat as chat_api
from . import sessions as sessions_api
from .deps import client_ip, current_user, verify_signature

router = APIRouter(tags=["openapi"])

RATE_LIMIT_PER_MIN = 60
MAX_CONCURRENT_SSE = 4
MAX_BODY_BYTES = 64 * 1024
MAX_MESSAGE_BYTES = 16 * 1024


def _app_limit(limits: dict[str, Any], *keys: str) -> int | None:
    """从 AppSpec.limits 取正整数阈值；缺失/非法 → None（回落全局值）。"""
    for key in keys:
        raw = limits.get(key)
        if raw is None or isinstance(raw, bool):
            continue
        try:
            value = int(raw)
        except (TypeError, ValueError):
            continue
        if value > 0:
            return value
    return None


class OpenApiLimiter:
    """进程内滑窗限流（docs/36 §6.3）：每 uid 60 req/min + 并发 SSE ≤4；依赖单副本。

    叠加 app 级阈值（AppSpec.limits.rpm / maxConcurrentSse）：按 (uid, app) 单独计数。
    """

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = {}
        self._sse: dict[str, int] = {}

    def check_rate(self, uid: str, *, bucket: str | None = None, limit: int = RATE_LIMIT_PER_MIN) -> None:
        now = time.monotonic()
        key = f"{uid}:{bucket}" if bucket else uid
        hits = self._hits.setdefault(key, deque())
        while hits and now - hits[0] >= 60:
            hits.popleft()
        if len(hits) >= limit:
            raise ApiError("RATE_LIMITED", f"请求过于频繁（{limit} req/min）")
        hits.append(now)

    def check_app_rate(self, uid: str, app_id: str, limits: dict[str, Any]) -> None:
        rpm = _app_limit(limits, "rpm", "rpM")
        if rpm is not None:
            self.check_rate(uid, bucket=f"app:{app_id}", limit=rpm)

    def enter_sse(self, uid: str, *, bucket: str | None = None, limit: int = MAX_CONCURRENT_SSE) -> None:
        key = f"{uid}:{bucket}" if bucket else uid
        if self._sse.get(key, 0) >= limit:
            raise ApiError("RATE_LIMITED", f"并发 SSE 超过 {limit} 条")
        self._sse[key] = self._sse.get(key, 0) + 1

    def leave_sse(self, uid: str, *, bucket: str | None = None) -> None:
        key = f"{uid}:{bucket}" if bucket else uid
        self._sse[key] = max(0, self._sse.get(key, 0) - 1)


def record_audit(request: Request, *, status: int, latency_ms: int, run_id: str | None = None) -> None:
    """审计 JSONL：<runtime>/logs/openapi-audit-YYYYMMDD.jsonl（docs/36 §6.3）。

    放 runtime 顶层 logs 而不是 users/<uid>/logs：审计是跨用户的运营账本（按 userId 对账），
    与用户级会话日志（含用户原文）分开存放；不建表，问答明细用 runs.request_id join sessions.app_id。
    写失败（磁盘满/权限）不能把已成功的响应变成 500（P2-7）：吞掉并打一行 stderr。
    """
    try:
        _write_audit(request, status=status, latency_ms=latency_ms, run_id=run_id)
    except Exception as exc:  # noqa: BLE001 - 审计是旁路，不允许拖垮主链路
        print(f"[warn] 审计写入失败：{exc}", file=sys.stderr)


def _write_audit(request: Request, *, status: int, latency_ms: int, run_id: str | None) -> None:
    state = request.state
    logs_dir = request.app.state.settings.runtime_dir / "logs"
    logs_dir.mkdir(parents=True, exist_ok=True)
    record = {
        "ts": now_iso(),
        "requestId": getattr(state, "audit_request_id", None),
        "userId": getattr(state, "uid", None),
        "appId": getattr(state, "audit_app_id", None),
        "method": request.method,
        "path": request.url.path,
        "status": status,
        "runId": run_id,
        "hmacOk": bool(getattr(state, "hmac_ok", False)),
        "latencyMs": latency_ms,
        "ip": client_ip(request),
    }
    path = logs_dir / f"openapi-audit-{datetime.now().strftime('%Y%m%d')}.jsonl"
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")


async def openapi_user(request: Request) -> str:
    """开放 API 的统一依赖：身份（401）+ 签名（401）+ 频率限流（429）+ 请求体上限（413）。

    签名只在这里验：local 恒 local 不验；gateway 配了密钥才验，通过才置 audit 的 hmacOk。
    """
    uid = await current_user(request)
    request.state.uid = uid
    settings = request.app.state.settings
    if settings.auth_mode == "gateway" and settings.gateway_hmac_secret:
        verify_signature(request, uid, settings.gateway_hmac_secret)
        request.state.hmac_ok = True
    request.app.state.openapi_limiter.check_rate(uid)
    length = request.headers.get("content-length")
    # shortcut: 只按 Content-Length 判体积，chunked（无该头）不拦；M2 若对外暴露流式上传再改流式计数
    if length and length.isdigit() and int(length) > MAX_BODY_BYTES:
        raise ApiError("PAYLOAD_TOO_LARGE", f"请求体超过 {MAX_BODY_BYTES // 1024}KB")
    return uid


Uid = Annotated[str, Depends(openapi_user)]


def _app_limits(request: Request, app_id: str | None) -> dict[str, Any]:
    if not app_id:
        return {}
    spec = request.app.state.apps.apps.get(app_id)
    return spec.limits if spec is not None else {}


# -------------------------------------------------------------------- 会话
@router.post("/sessions", status_code=201)
async def create_session(payload: SessionCreateRequest, request: Request, uid: Uid) -> JSONResponse:
    app_id = payload.appId or request.app.state.settings.default_app_id
    request.state.audit_app_id = app_id
    request.app.state.openapi_limiter.check_app_rate(uid, app_id, _app_limits(request, app_id))
    return await sessions_api.create_session(payload, request, uid)


@router.get("/sessions")
async def list_sessions(request: Request, uid: Uid) -> dict[str, Any]:
    return await sessions_api.list_sessions(request, uid)


@router.get("/sessions/{session_id}")
async def get_session(session_id: str, request: Request, uid: Uid) -> dict[str, Any]:
    return await sessions_api.get_session(session_id, request, uid)


@router.get("/sessions/{session_id}/messages")
async def get_messages(session_id: str, request: Request, uid: Uid) -> dict[str, Any]:
    return await sessions_api.get_messages(session_id, request, uid)


@router.delete("/sessions/{session_id}", status_code=204)
async def delete_session(session_id: str, request: Request, uid: Uid) -> Response:
    return await sessions_api.delete_session(session_id, request, uid)


# -------------------------------------------------------------------- 问答
@router.post("/chat")
async def chat(payload: ChatRequest, request: Request, uid: Uid) -> Any:
    if len(payload.message.encode("utf-8")) > MAX_MESSAGE_BYTES:
        raise ApiError("PAYLOAD_TOO_LARGE", f"message 超过 {MAX_MESSAGE_BYTES // 1024}KB")
    request.state.audit_request_id = payload.requestId

    # 幂等：同 (sessionId, requestId) 已落 runs → 409（SSE 不可重放，docs/36 §6.3）
    # 查重必须带归属：否则 bob 拿 alice 的 sessionId+requestId 能探到「已存在」（P2-1）。
    # 别人的会话查不到 → 落到 start_chat_stream 的 404 SESSION_NOT_FOUND。
    if payload.requestId:
        dup = await request.app.state.db.fetchone(
            "select r.id from runs r join sessions s on s.id = r.session_id"
            " where r.session_id = %s and r.request_id = %s and s.user_id = %s limit 1",
            (payload.sessionId, payload.requestId, uid),
        )
        if dup is not None:
            raise ApiError("DUPLICATE_REQUEST", f"requestId 已存在：{payload.requestId}")

    limiter: OpenApiLimiter = request.app.state.openapi_limiter
    state = request.app.state
    row = await state.db.fetchone(
        "select app_id from sessions where id = %s", (payload.sessionId,)
    )
    app_id = str((row or {}).get("app_id") or state.settings.default_app_id)
    limits = _app_limits(request, app_id)
    limiter.check_app_rate(uid, app_id, limits)
    sse_bucket = f"app:{app_id}" if _app_limit(limits, "maxConcurrentSse") else None
    sse_limit = _app_limit(limits, "maxConcurrentSse") or MAX_CONCURRENT_SSE
    limiter.enter_sse(uid, bucket=sse_bucket, limit=sse_limit)
    started = time.monotonic()

    def on_close(run_id: str | None) -> None:
        limiter.leave_sse(uid, bucket=sse_bucket)
        record_audit(request, status=200, latency_ms=int((time.monotonic() - started) * 1000), run_id=run_id)

    try:
        response = await chat_api.start_chat_stream(request, payload, uid, on_close=on_close)
    except Exception:
        limiter.leave_sse(uid, bucket=sse_bucket)
        raise
    # 审计由流结束时的 on_close 写（要带 runId）；中间件不再重复记这一条
    request.state.audit_deferred = True
    return response


# -------------------------------------------------------------------- 应用
@router.get("/apps")
async def list_apps(request: Request, uid: Uid) -> dict[str, Any]:
    return await apps_api.list_apps(request, uid)


@router.get("/apps/{app_id}")
async def get_app(app_id: str, request: Request, uid: Uid) -> dict[str, Any]:
    request.state.audit_app_id = app_id
    return await apps_api.get_app(app_id, request, uid)


def _app_mcp_config(request: Request, app_id: str) -> list[dict[str, Any]]:
    spec = request.app.state.apps.get(app_id)  # 404 APP_NOT_FOUND
    mcp_svc = request.app.state.mcp_svc
    if spec.mcp_path is not None:
        # 与 services/apps.py 同口径用 YAML 读（JSON 是 YAML 子集）：声明 .yaml 的 app 不再 500（P2-3）
        raw = yaml.safe_load(spec.mcp_path.read_text(encoding="utf-8")) or {}
        return mcp_svc.list_config_from(raw)
    return mcp_svc.list_config()


def _public_server(item: dict[str, Any]) -> dict[str, Any]:
    """docs/36 §6.1 字段集；env/headers 是凭据，不对外回显。"""
    return {
        "name": item["name"],
        "transport": item.get("transport"),
        "url": item.get("url"),
        "state": item.get("state"),
        "exposure": item.get("exposure"),
        "tools": [t["name"] for t in item.get("tools") or []],
        "error": item.get("error"),
    }


@router.get("/apps/{app_id}/mcp-servers")
async def app_mcp_servers(app_id: str, request: Request, uid: Uid) -> dict[str, Any]:
    request.state.audit_app_id = app_id
    state = request.app.state
    config_items = _app_mcp_config(request, app_id)
    probe = await state.mcp_svc.probe(state.settings.probe_agent_dir)
    items = state.mcp_svc.merge_state(config_items, probe)
    return {"items": [_public_server(i) for i in items], "errors": probe.get("errors") or []}


@router.post("/apps/{app_id}/mcp-servers/{name}/probe")
async def probe_app_mcp_server(app_id: str, name: str, request: Request, uid: Uid) -> dict[str, Any]:
    request.state.audit_app_id = app_id
    state = request.app.state
    config_items = _app_mcp_config(request, app_id)
    if name not in {i["name"] for i in config_items}:
        raise ApiError("MCP_NOT_FOUND", f"MCP Server 不存在：{name}")
    probe = await state.mcp_svc.probe(state.settings.probe_agent_dir, force=True)
    merged = state.mcp_svc.merge_state(config_items, probe)
    item = next((i for i in merged if i["name"] == name), None)
    if item is None:
        raise ApiError("MCP_NOT_FOUND", f"MCP Server 不存在：{name}")
    return {"item": _public_server(item), "errors": probe.get("errors") or []}
