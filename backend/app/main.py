"""FastAPI 应用装配。

启动：`uvicorn app.main:create_app --factory --port 8000`（见 backend/README.md）
测试：`create_app(Settings(runtime_dir=tmp_path, driver="mock"))`
"""
from __future__ import annotations

import asyncio
import contextlib
import sys
import time
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api import chat, health, mcp, openapi, projects as projects_api, providers as providers_api, sessions, skills
from .api.deps import client_ip, hostname_of, is_trusted_source
from .api.openapi import OpenApiLimiter
from .config import Settings, get_settings
from .db import Database
from .db_sqlite import SqliteDatabase
from .errors import ApiError
from .services.mcp import McpService
from .services.projects import ProjectService
from .services.providers import ProviderService
from .services.sessions import SessionRegistry
from .services.skills import SkillService

API_PREFIX = "/api"


async def _idle_reaper(registry: SessionRegistry, interval: int = 30) -> None:
    while True:
        try:
            await asyncio.sleep(interval)
            await registry.reap_idle()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - 回收失败不应拖垮服务
            continue


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    settings.ensure_dirs()

    skills_svc = SkillService(settings)
    mcp_svc = McpService(settings)
    # PG_DSN 非空 → PostgreSQL；否则本地 SQLite（docs/specs/02_architecture.md §5.1，替掉旧的 db=None 退化）
    db: Database | SqliteDatabase = (
        Database(settings.pg_dsn, settings.pg_schema)
        if settings.pg_dsn
        else SqliteDatabase(settings.sqlite_path)
    )
    projects_svc = ProjectService(settings, db)
    providers_svc = ProviderService(settings)
    registry = SessionRegistry(settings, skills_svc, mcp_svc, db, projects_svc)

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):
        settings.ensure_dirs()
        try:
            await db.init()
        except Exception as exc:  # noqa: BLE001 - 起不来就别假装能登录
            target = f"PostgreSQL（PG_DSN / schema {settings.pg_schema}）" if settings.pg_dsn else str(settings.sqlite_path)
            raise RuntimeError(f"连接数据库失败：{target}：{exc}") from exc
        # 上次进程没来得及收尾的 run 标 interrupted（docs/specs/02_architecture.md §3.4，P2-8；单副本假设 = 决策 8）
        try:
            await db.execute(
                "update runs set ended_at = now(), stop_reason = 'interrupted' where ended_at is null"
            )
        except Exception as exc:  # noqa: BLE001 - 记账失败不该拦住启动
            print(f"[warn] 未收尾 run 标记失败：{exc}", file=sys.stderr)
        # 首次启动播种内置技能与默认 MCP Server
        skills_svc.ensure_builtins()
        mcp_svc.ensure_defaults()
        mcp_svc.sync_to(settings.probe_agent_dir)
        reaper = asyncio.create_task(_idle_reaper(registry))
        app.state.ready = True
        try:
            yield
        finally:
            reaper.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await reaper
            await registry.close_all()
            # 连接池/连接必须显式释放：反复 create_app()（测试/热重载）会累积连接打满 PG
            with contextlib.suppress(Exception):
                db.close()

    app = FastAPI(
        title="Pi Agent Backend",
        version="1.0.0",
        description="Murre 智能体工作台后端：项目 / 会话 / 文档 / 文件 + 技能 / MCP 管理 + SSE 问答",
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.skills_svc = skills_svc
    app.state.mcp_svc = mcp_svc
    app.state.registry = registry
    app.state.db = db
    app.state.projects = projects_svc
    app.state.providers_svc = providers_svc
    app.state.openapi_limiter = OpenApiLimiter()

    # 请求面安全（docs/specs/02_architecture.md §3.3 / §4.3）：
    # - Host 白名单：防 DNS rebinding（local 无鉴权面尤其重要）
    # - gateway 下 /api/* 只对受信来源开放（控制台是内网工具），其他来源回 404 不暴露存在
    @app.middleware("http")
    async def _request_guard(request: Request, call_next):
        if hostname_of(request.headers.get("host", "")) not in settings.allowed_hosts:
            return JSONResponse(
                status_code=404,
                content={"error": {"code": "NOT_FOUND", "message": "Not Found", "retryable": False}},
            )
        path = request.url.path
        if settings.auth_mode == "gateway" and path.startswith("/api/"):
            if not is_trusted_source(client_ip(request), settings.trusted_nets):
                return JSONResponse(
                    status_code=404,
                    content={"error": {"code": "NOT_FOUND", "message": "Not Found", "retryable": False}},
                )
        if not path.startswith("/openapi/"):
            return await call_next(request)
        # 开放 API 审计（docs/specs/02_architecture.md §6.3）：拒绝/错误也记；SSE 由流结束时的 on_close 记（要带 runId）
        started = time.monotonic()
        status = 500
        try:
            response = await call_next(request)
            status = response.status_code
            return response
        finally:
            if not getattr(request.state, "audit_deferred", False):
                openapi.record_audit(
                    request, status=status, latency_ms=int((time.monotonic() - started) * 1000)
                )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins) or ["app://murre", "app://bundle"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    for router in (
        health.router,
        projects_api.router,
        sessions.router,
        skills.router,
        mcp.router,
        providers_api.router,
        chat.router,
    ):
        app.include_router(router, prefix=API_PREFIX)

    # 对外开放 API：local 与 gateway 都挂；不走 /api/* 的受信来源限制（docs/specs/02_architecture.md §4.3 / Q3）
    app.include_router(openapi.router, prefix="/openapi/v1")

    # ------------------------------------------------------------ 错误处理
    @app.exception_handler(ApiError)
    async def _api_error_handler(_request: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(status_code=exc.status, content=exc.body())

    @app.exception_handler(RequestValidationError)
    async def _validation_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
        payload: dict[str, Any] = {
            "error": {
                "code": "BAD_REQUEST",
                "message": "请求参数不合法",
                "retryable": False,
                "details": {"errors": exc.errors()},
            }
        }
        return JSONResponse(status_code=400, content=payload)

    @app.get("/")
    async def root() -> dict[str, Any]:
        return {
            "service": "pi-agent-backend",
            "docs": "/docs",
            "health": "/api/health",
            "endpoints": [
                "GET  /api/health",
                "GET  /api/projects",
                "POST /api/projects",
                "GET  /api/projects/{pid}",
                "PATCH /api/projects/{pid}",
                "DEL  /api/projects/{pid}",
                "GET  /api/projects/{pid}/files",
                "GET  /api/projects/{pid}/file?path=",
                "PUT  /api/projects/{pid}/file?path=",
                "GET  /api/projects/{pid}/docs",
                "POST /api/projects/{pid}/docs",
                "GET  /api/projects/{pid}/docs/{name}",
                "PUT  /api/projects/{pid}/docs/{name}",
                "DEL  /api/projects/{pid}/docs/{name}",
                "POST /api/sessions",
                "GET  /api/sessions/{id}",
                "GET  /api/sessions/{id}/messages",
                "POST /api/sessions/{id}/reset",
                "DEL  /api/sessions/{id}",
                "GET  /api/skills",
                "POST /api/skills",
                "PATCH /api/skills/{name}",
                "DEL  /api/skills/{name}",
                "GET  /api/mcp/servers",
                "POST /api/mcp/servers",
                "PATCH /api/mcp/servers/{name}",
                "DEL  /api/mcp/servers/{name}",
                "POST /api/mcp/servers/{name}/reconnect",
                "GET  /api/model-providers",
                "POST /api/model-providers",
                "GET  /api/model-providers/presets",
                "GET  /api/model-providers/{id}",
                "PATCH /api/model-providers/{id}",
                "DEL  /api/model-providers/{id}",
                "POST /api/model-providers/{id}/default",
                "POST /api/model-providers/{id}/test",
                "POST /api/chat  (SSE)",
            ],
        }

    return app
