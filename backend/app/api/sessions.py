"""会话端点：创建 / 列表 / 详情（含工具与模型调用记录）/ 重命名 / 分支 / 重置 / 删除。

会话必须归属项目（docs/requirements/01_product_framework.md §3.7）：`POST /api/sessions {projectId}`；不传 projectId 落用户默认项目。
"""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse

from ..errors import ApiError
from ..schemas import SessionCreateRequest, SessionForkRequest, SessionPatchRequest
from ..services import history
from ..services.history import DETAIL_MAX_PAGE_SIZE
from .deps import current_user

router = APIRouter(tags=["sessions"])

Uid = Annotated[str, Depends(current_user)]


@router.post("/sessions", status_code=201)
async def create_session(payload: SessionCreateRequest, request: Request, uid: Uid) -> JSONResponse:
    project = None
    if payload.projectId:
        project = await request.app.state.projects.get(uid, payload.projectId)  # 404 PROJECT_NOT_FOUND
    session = await request.app.state.registry.create(
        title=payload.title,
        client_id=payload.clientId,
        user_id=uid,
        project=project,
    )
    return JSONResponse(status_code=201, content=session.to_public(detail=True))


@router.get("/sessions")
async def list_sessions(
    request: Request,
    uid: Uid,
    projectId: Annotated[str | None, Query()] = None,
    q: Annotated[str | None, Query()] = None,
) -> dict[str, Any]:
    registry = request.app.state.registry
    db = request.app.state.db
    if projectId:
        # 归属先校验：别人的项目 id 直接 404（docs/requirements/01_product_framework.md A2），不返回空列表假装存在
        await request.app.state.projects.get(uid, projectId)
    # 搜索：标题 + 消息全文，大小写不敏感（docs/specs/03 §2）；空串/纯空白视为不过滤
    query = q.strip() if q else None
    if db is None:
        # 无库模式没有消息全文可搜：只按标题过滤，行为与库模式一致
        items = [s.to_public(detail=True) for s in registry.sessions.values() if s.user_id in (None, uid)]
        if projectId:
            items = [i for i in items if i.get("projectId") == projectId]
        if query:
            needle = query.casefold()
            items = [i for i in items if needle in str(i.get("title") or "").casefold()]
        return {"items": items}
    rows = await history.list_sessions(db, uid, project_id=projectId, q=query)
    live = {s.id: s for s in registry.sessions.values()}
    for row in rows:
        session = live.get(row["sessionId"])
        row["live"] = session is not None
        row["status"] = session.status if session else "closed"
        row["model"] = session.model_info if session else None
    return {"items": rows}


@router.get("/sessions/{session_id}")
async def get_session(session_id: str, request: Request, uid: Uid) -> dict[str, Any]:
    registry = request.app.state.registry
    db = request.app.state.db
    if db is not None:
        row = await history.load_session(db, uid, session_id)
        session = registry.sessions.get(session_id)
        if session is not None:
            return session.to_public(detail=True)
        return {
            "sessionId": row["id"],
            "title": row["title"],
            "status": "closed",
            "projectId": row.get("project_id"),
            "createdAt": row["created_at"].isoformat(),
            "lastActivityAt": row["updated_at"].isoformat(),
            "messageCount": row["message_count"],
            "live": False,
        }
    session = registry.get(session_id, uid)
    return session.to_public(detail=True)


@router.patch("/sessions/{session_id}")
async def patch_session(
    session_id: str, payload: SessionPatchRequest, request: Request, uid: Uid
) -> dict[str, Any]:
    """PATCH 会话（issue #12 重命名 / #24 置顶）：title / pinned 都可选，至少改一项。

    只传 title 时不动置顶状态；只传 pinned 时不动标题；空 body 返回当前状态（幂等）。
    """
    registry = request.app.state.registry
    if payload.title is not None:
        title = payload.title.strip()
        if not title or len(title) > 60:
            raise ApiError("BAD_REQUEST", "标题不能为空且长度不能超过 60 字符")
        session = await registry.rename(session_id, uid, title)
    else:
        # 不改标题：get_for_user 做归属校验（越权/不存在同 404），并让进程外会话从库恢复
        session = await registry.get_for_user(session_id, uid)
    if payload.pinned is not None:
        session = await registry.set_pinned(session_id, uid, payload.pinned)
    return session.to_public(detail=True)


@router.get("/sessions/{session_id}/detail")
async def get_detail(
    session_id: str,
    request: Request,
    uid: Uid,
    limit: Annotated[int | None, Query(ge=1, le=DETAIL_MAX_PAGE_SIZE)] = None,
    beforeSeq: Annotated[int | None, Query(ge=1)] = None,
) -> dict[str, Any]:
    """会话详情（issue #34 起支持消息分页）。

    - 不传 `limit`/`beforeSeq` = 全量返回，与历史行为完全一致（向后兼容）。
    - `limit`：最多返回多少条消息；`beforeSeq`：只取 `seq < beforeSeq` 的消息。
    - `limit ≤ 0` 或 `beforeSeq < 1` → 400 BAD_REQUEST（FastAPI 对越界 Query 参数也走 422，
      但这里显式校验保证错误码统一为 BAD_REQUEST，与 fork/upToSeq 校验一致）。
    - 越权/不存在同 404 SESSION_NOT_FOUND（由 session_detail → load_session 保证）。
    """
    # 显式校验：limit/beforeSeq 的非法值统一 400 BAD_REQUEST（不走 FastAPI 默认 422）
    if limit is not None and limit < 1:
        raise ApiError("BAD_REQUEST", "limit 必须 ≥ 1")
    if limit is not None and limit > DETAIL_MAX_PAGE_SIZE:
        raise ApiError("BAD_REQUEST", f"limit 不能超过 {DETAIL_MAX_PAGE_SIZE}")
    if beforeSeq is not None and beforeSeq < 1:
        raise ApiError("BAD_REQUEST", "beforeSeq 必须 ≥ 1")

    db = request.app.state.db
    if db is not None:
        # 归属由 session_detail 的 user_id 过滤保证；不要用内存注册表校验——
        # 进程重启/空闲回收后会话只在库里，内存查不到会误报 404。
        return await history.session_detail(
            db, uid, session_id, limit=limit, before_seq=beforeSeq
        )
    # 无库模式没有历史库：用内存会话兜底，形状与库模式保持一致
    session = request.app.state.registry.get(session_id, uid)
    all_messages = [
        {"seq": i, "role": m["role"], "content": m["text"], "at": m["at"]}
        for i, m in enumerate(session.messages, start=1)
    ]
    # 内存分页：直接切片（与库模式语义一致：beforeSeq 过滤 + limit 截断 + 升序）
    if beforeSeq is not None:
        all_messages = [m for m in all_messages if m["seq"] < beforeSeq]
    if limit is not None:
        all_messages = all_messages[-limit:]  # 取最后 limit 条（升序）
    page = None
    if limit is not None:
        min_seq = all_messages[0]["seq"] if all_messages else None
        page = {
            "hasMore": bool(beforeSeq) and min_seq is not None and min_seq > 1,
            "total": len(session.messages),  # 与库模式 count 一致：会话全部消息数（不受分页影响）
        }
    result = {
        "sessionId": session.id,
        "title": session.title,
        "projectId": session.project_id,
        "instructionsHash": session.instructions_hash,
        "createdAt": session.last_activity_at,
        "updatedAt": session.last_activity_at,
        "messages": all_messages,
        "runs": [],
    }
    if page is not None:
        result["page"] = page
    return result


@router.post("/sessions/{session_id}/reset")
async def reset_session(session_id: str, request: Request, uid: Uid) -> dict[str, Any]:
    session = await request.app.state.registry.get_for_user(session_id, uid)
    if session.busy:
        raise ApiError("SESSION_BUSY", "会话正在执行，请稍候或先中断")
    if session.proc is not None and session.proc.alive:
        await session.proc.send({"id": "reset-1", "type": "new_session"}, timeout=30)
    session.messages.clear()
    session.touch()
    db = request.app.state.db
    if db is not None:
        await db.execute("delete from messages where session_id = %s", (session_id,))
        await db.execute(
            "update sessions set message_count = 0, updated_at = now() where id = %s", (session_id,)
        )
    return {"sessionId": session.id, "status": session.status, "messageCount": 0}


@router.post("/sessions/{session_id}/fork", status_code=201)
async def fork_session(
    session_id: str, payload: SessionForkRequest, request: Request, uid: Uid
) -> dict[str, Any]:
    """从历史消息分支新会话（issue #28；issue #39 起支持复制到另一项目）。

    复制原会话中 seq <= upToSeq 的消息到新会话。只复制 messages 表
    消息，不复制 pi 运行时文件——新会话首条消息时 pi 以新 --session-id 重建上下文，
    模型不继承旧上下文是预期行为；运行中的会话可 fork，只取已落库消息；原会话不受影响。

    不传 `projectId` = 同项目分支（现状语义，标题加「 · 分支」后缀）；传入 `projectId`
    = 复制到另一项目（副本沿用源标题，不加后缀；目标项目归属校验先于复制执行，
    越权/不存在同 404 PROJECT_NOT_FOUND；与源项目相同 → 409 BAD_REQUEST）。
    """
    db = request.app.state.db
    if db is None:
        raise ApiError("INTERNAL_ERROR", "未配置数据库，无法分支会话")
    if payload.projectId:
        # 归属校验：别人的/不存在的项目 id 直接 404（与 list_sessions 的 projectId 校验一致），
        # 不泄露存在性；同项目冲突由 service 层统一拒绝（409 BAD_REQUEST）
        await request.app.state.projects.get(uid, payload.projectId)
    row = await history.fork_session(
        db, uid, session_id, payload.upToSeq, target_project_id=payload.projectId
    )
    created = row.get("created_at")
    return {
        "sessionId": row["id"],
        "projectId": row.get("project_id"),
        "title": row["title"],
        "createdAt": created.isoformat() if hasattr(created, "isoformat") else created,
        "messageCount": int(row.get("message_count") or 0),
    }


@router.get("/sessions/{session_id}/messages")
async def get_messages(session_id: str, request: Request, uid: Uid) -> dict[str, Any]:
    db = request.app.state.db
    if db is not None:
        # 库里有完整历史；走注册表会拿到空列表（恢复出来的会话不 hydrate 消息）
        return {"messages": await history.session_messages(db, uid, session_id)}
    session = await request.app.state.registry.get_for_user(session_id, uid)
    return {"messages": session.messages}


@router.delete("/sessions/{session_id}", status_code=204)
async def delete_session(session_id: str, request: Request, uid: Uid) -> Response:
    await request.app.state.registry.delete(session_id, uid)
    return Response(status_code=204)
