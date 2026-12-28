"""业务系统（app）只读端点：控制台选择器与验收脚本的唯一数据源。

M1 不提供写接口：配置在 `apps/<id>/app.yaml` 里，改完重启（决策 2「文件优先」）。
"""
from __future__ import annotations

import json
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request

from .deps import optional_user

router = APIRouter(tags=["apps"])

User = Annotated[dict[str, Any] | None, Depends(optional_user)]


@router.get("/apps")
async def list_apps(request: Request, user: User) -> dict[str, Any]:
    return {"items": request.app.state.apps.list_public()}


@router.get("/apps/{app_id}")
async def get_app(app_id: str, request: Request, user: User) -> dict[str, Any]:
    apps = request.app.state.apps
    mcp_svc = request.app.state.mcp_svc
    spec = apps.get(app_id)  # 404 APP_NOT_FOUND
    item = next(i for i in apps.list_public() if i["id"] == spec.id)

    if spec.mcp_path is not None:
        raw = json.loads(spec.mcp_path.read_text(encoding="utf-8"))
        config_items = mcp_svc.list_config_from(raw)
    else:
        config_items = mcp_svc.list_config()
    probe = await mcp_svc.probe(request.app.state.settings.probe_agent_dir)
    item["mcpServers"] = mcp_svc.merge_state(config_items, probe)
    return item
