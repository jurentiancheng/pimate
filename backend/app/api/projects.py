"""项目 / 文档 / 文件端点（docs/requirements/01_product_framework.md §3.7，控制台）。

- 项目是用户数据：对所有已识别 uid 开放（docs/design/04_ui_ux_design.md H1）；跨用户一律 404。
- 文档不建表：`users/<uid>/projects/<pid>/docs/*.md` 即事实源；文件同理走项目目录。
- 路径校验集中走 `ProjectService.resolve`（`..`/绝对路径 400，解析越界 403）。
"""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from fastapi.responses import JSONResponse

from ..errors import ApiError
from ..schemas import DocCreateRequest, DocWriteRequest, FileWriteRequest, ProjectCreateRequest, ProjectPatchRequest
from .deps import current_user

router = APIRouter(tags=["projects"])

Uid = Annotated[str, Depends(current_user)]


# ---------------------------------------------------------------------- 项目
@router.get("/projects")
async def list_projects(request: Request, uid: Uid) -> dict[str, Any]:
    projects = await request.app.state.projects.list(uid)
    return {"items": [request.app.state.projects.public(p) for p in projects]}


@router.post("/projects", status_code=201)
async def create_project(payload: ProjectCreateRequest, request: Request, uid: Uid) -> JSONResponse:
    project = await request.app.state.projects.create(uid, payload.name, payload.description, payload.sourceDir)
    return JSONResponse(status_code=201, content=request.app.state.projects.public(project))


@router.get("/projects/{pid}")
async def get_project(pid: str, request: Request, uid: Uid) -> dict[str, Any]:
    project = await request.app.state.projects.get(uid, pid)
    return request.app.state.projects.public(project)


@router.patch("/projects/{pid}")
async def patch_project(pid: str, payload: ProjectPatchRequest, request: Request, uid: Uid) -> dict[str, Any]:
    service = request.app.state.projects
    project = await service.update(
        uid, pid, name=payload.name, description=payload.description, archived=payload.archived
    )
    # 项目说明（含项目名，都在 AGENTS.md 里）是会话系统提示的一部分：空闲会话就地重启以重新拷贝
    # 归档不删数据，其下会话保留（docs/specs/03 §1.2「项目归档」）
    await request.app.state.registry.restart_project(pid)
    return service.public(project)


@router.delete("/projects/{pid}", status_code=204)
async def delete_project(pid: str, request: Request, uid: Uid) -> Response:
    # 先关内存会话（pi 子进程 cwd/agent-dir 会随目录一起消失），再删库行（FK 级联会话/消息/run）
    await request.app.state.registry.close_project(uid, pid)
    await request.app.state.projects.delete(uid, pid)
    return Response(status_code=204)


# ---------------------------------------------------------------------- 文件
@router.get("/projects/{pid}/files")
async def list_files(pid: str, request: Request, uid: Uid) -> dict[str, Any]:
    project = await request.app.state.projects.get(uid, pid)
    return {"items": request.app.state.projects.tree(project)}


@router.post("/projects/{pid}/files/upload", status_code=201)
async def upload_file(
    pid: str,
    request: Request,
    uid: Uid,
    file: UploadFile = File(...),
    path: Annotated[str, Form(description="项目内相对目录（可选，默认项目根）")] = "",
) -> JSONResponse:
    """上传项目文件（issue #16）：multipart 单文件 ≤2MB；目录走 resolve 校验；文件名服务端清理。"""
    project = await request.app.state.projects.get(uid, pid)
    max_size = request.app.state.settings.upload_max_size
    # 边读边计：超过上限立即中断，不把超大文件整个读进内存
    chunks: list[bytes] = []
    total = 0
    while chunk := await file.read(64 * 1024):
        total += len(chunk)
        if total > max_size:
            raise ApiError("PAYLOAD_TOO_LARGE", f"文件超过上限 {max_size // (1024 * 1024)}MB")
        chunks.append(chunk)
    result = await request.app.state.projects.upload_file(project, file.filename, b"".join(chunks), path)
    return JSONResponse(status_code=201, content=result)


@router.get("/projects/{pid}/file")
async def read_file(
    pid: str,
    request: Request,
    uid: Uid,
    path: Annotated[str, Query(description="项目内相对路径")],
) -> dict[str, Any]:
    project = await request.app.state.projects.get(uid, pid)
    return request.app.state.projects.read_file(project, path)


@router.put("/projects/{pid}/file")
async def write_file(
    pid: str,
    payload: FileWriteRequest,
    request: Request,
    uid: Uid,
    path: Annotated[str, Query(description="项目内相对路径，仅 .md")],
) -> dict[str, Any]:
    project = await request.app.state.projects.get(uid, pid)
    return request.app.state.projects.write_project_file(project, path, payload.content)


# ---------------------------------------------------------------------- 文档
@router.get("/projects/{pid}/docs")
async def list_docs(pid: str, request: Request, uid: Uid) -> dict[str, Any]:
    project = await request.app.state.projects.get(uid, pid)
    return {"items": request.app.state.projects.docs(project)}


@router.post("/projects/{pid}/docs", status_code=201)
async def create_doc(pid: str, payload: DocCreateRequest, request: Request, uid: Uid) -> JSONResponse:
    doc = await request.app.state.projects.create_doc(uid, pid, payload.name, payload.content)
    return JSONResponse(status_code=201, content=doc)


@router.get("/projects/{pid}/docs/{name}")
async def read_doc(pid: str, name: str, request: Request, uid: Uid) -> dict[str, Any]:
    return await request.app.state.projects.read_doc(uid, pid, name)


@router.put("/projects/{pid}/docs/{name}")
async def write_doc(pid: str, name: str, payload: DocWriteRequest, request: Request, uid: Uid) -> dict[str, Any]:
    return await request.app.state.projects.write_doc(uid, pid, name, payload.content)


@router.delete("/projects/{pid}/docs/{name}", status_code=204)
async def delete_doc(pid: str, name: str, request: Request, uid: Uid) -> Response:
    await request.app.state.projects.delete_doc(uid, pid, name)
    return Response(status_code=204)
