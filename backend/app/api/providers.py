"""模型供应商管理端点（`docs/specs/09_model_providers.md` §3）。

读要身份（`current_user`），写要 `require_writer`（local 恒可写 / gateway 只认 WRITE_USER_IDS）。
配置是实例级的：任何变更后都按既有 `apply_config_change()` 让已开会话重启或挂 pendingRestart。
"""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response

from ..schemas import (
    ProviderCreateRequest,
    ProviderDefaultRequest,
    ProviderPatchRequest,
)
from ..services.providers import PRESETS
from .deps import current_user, require_writer

router = APIRouter(tags=["model-providers"])

ReadUser = Annotated[str, Depends(current_user)]
Admin = Annotated[str, Depends(require_writer)]


def _svc(request: Request) -> Any:
    return request.app.state.providers_svc


def _models(payload: Any) -> list[dict[str, Any]]:
    return [m.model_dump(exclude_none=True) for m in (payload.models or [])]


@router.get("/model-providers")
async def list_providers(request: Request, user: ReadUser) -> dict[str, Any]:
    return _svc(request).overview()


# 必须声明在 /{provider_id} 之前，否则 "presets" 会被当成 id
@router.get("/model-providers/presets")
async def list_presets(user: ReadUser) -> dict[str, Any]:
    return {"items": [dict(p) for p in PRESETS]}


@router.post("/model-providers", status_code=201)
async def create_provider(
    payload: ProviderCreateRequest, request: Request, admin: Admin
) -> dict[str, Any]:
    item = _svc(request).create({**payload.model_dump(exclude_none=True), "models": _models(payload)})
    await request.app.state.registry.apply_config_change()
    return item


@router.get("/model-providers/{provider_id}")
async def get_provider(provider_id: str, request: Request, user: ReadUser) -> dict[str, Any]:
    return _svc(request).get_public(provider_id)


@router.patch("/model-providers/{provider_id}")
async def patch_provider(
    provider_id: str, payload: ProviderPatchRequest, request: Request, admin: Admin
) -> dict[str, Any]:
    body = payload.model_dump(exclude_none=True)
    if payload.models is not None:
        body["models"] = _models(payload)
    item = _svc(request).update(provider_id, body)
    await request.app.state.registry.apply_config_change()
    return item


@router.delete("/model-providers/{provider_id}")
async def delete_provider(provider_id: str, request: Request, admin: Admin) -> Response:
    _svc(request).delete(provider_id)
    await request.app.state.registry.apply_config_change()
    return Response(status_code=204)


@router.post("/model-providers/{provider_id}/default")
async def set_default(
    provider_id: str, payload: ProviderDefaultRequest, request: Request, admin: Admin
) -> dict[str, Any]:
    result = _svc(request).set_default(provider_id, payload.modelId)
    await request.app.state.registry.apply_config_change()
    return result


@router.post("/model-providers/{provider_id}/test")
async def test_provider(provider_id: str, request: Request, admin: Admin) -> dict[str, Any]:
    """连通性测试：失败写在体内（不抛 5xx），不写 runs/events。"""
    return await _svc(request).test(provider_id)
