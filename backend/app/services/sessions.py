"""会话注册表：创建 / 查询 / 删除 / 配置变更重启 / 空闲回收。"""
from __future__ import annotations

import asyncio
import shutil
import sys
import time
from typing import Any

from ..config import Settings
from ..errors import ApiError
from ..pi.session import AgentSession, new_session_id, now_iso
from .history import load_session
from .projects import Project, ProjectService
from .mcp import McpService
from .skills import SkillService


class SessionRegistry:
    def __init__(
        self,
        settings: Settings,
        skills_svc: SkillService,
        mcp_svc: McpService,
        db: object | None = None,
        projects_svc: ProjectService | None = None,
    ) -> None:
        self.settings = settings
        self.skills_svc = skills_svc
        self.mcp_svc = mcp_svc
        self.db = db
        # 单测里可以不注入（此时会话无项目归属，仅 mock 驱动跑得动）
        self.projects_svc = projects_svc or (ProjectService(settings, db) if db is not None else None)
        self.sessions: dict[str, AgentSession] = {}
        self._lock = asyncio.Lock()

    # ------------------------------------------------------------------ 驱动选择
    def driver_mode(self) -> str:
        """auto 先按 live 起；起不来由 AgentSession 自己降级到 mock。"""
        return "mock" if self.settings.driver == "mock" else "live"

    # -------------------------------------------------------------------- 创建
    async def create(
        self,
        title: str | None = None,
        client_id: str | None = None,
        user_id: str | None = None,
        project: Project | None = None,
    ) -> AgentSession:
        if project is None and self.projects_svc is not None and user_id:
            # 不传 projectId 的老调用/脚本：落到用户默认项目「未归类」（docs/requirements/01_product_framework.md §3.8）
            project = await self.projects_svc.ensure_default(user_id)
        async with self._lock:
            sid = new_session_id()
            while sid in self.sessions:
                sid = new_session_id()
            session = AgentSession(
                sid,
                self.settings,
                self.skills_svc,
                self.mcp_svc,
                title=title,
                driver=self.driver_mode(),
                client_id=client_id,
                user_id=user_id,
                project=project,
            )
            self.sessions[sid] = session
        try:
            await session.start()
        except Exception:
            self.sessions.pop(sid, None)
            raise
        if self.db is not None and user_id and project is not None:
            await self.db.execute(  # type: ignore[attr-defined]
                "insert into sessions (id, user_id, title, project_id)"
                " values (%s, %s, %s, %s) on conflict (id) do nothing",
                (sid, user_id, title or "新会话", project.id),
            )
        return session

    # -------------------------------------------------------------------- 查询
    def get(self, session_id: str, user_id: str | None = None) -> AgentSession:
        session = self.sessions.get(session_id)
        if session is None:
            raise ApiError("SESSION_NOT_FOUND", f"会话不存在：{session_id}")
        if user_id and session.user_id and session.user_id != user_id:
            # 越权与不存在同码，不泄露会话是否存在
            raise ApiError("SESSION_NOT_FOUND", f"会话不存在：{session_id}")
        return session

    async def get_for_user(self, session_id: str, user_id: str | None) -> AgentSession:
        """取会话；进程里没有（重启/空闲回收）就从库里恢复，并让 pi 续上原会话。"""
        session = self.sessions.get(session_id)
        if session is not None:
            return self.get(session_id, user_id)
        if self.db is None or not user_id:
            raise ApiError("SESSION_NOT_FOUND", f"会话不存在：{session_id}")
        row = await load_session(self.db, user_id, session_id)  # type: ignore[arg-type]
        # 恢复时项目必须还在；项目被删 = 会话也没了（FK 级联），按不存在处理
        project = None
        if self.projects_svc is not None:
            try:
                project = await self.projects_svc.get(user_id, str(row.get("project_id") or ""))
            except ApiError as exc:
                raise ApiError("SESSION_NOT_FOUND", f"会话不存在：{session_id}") from exc
        async with self._lock:
            session = AgentSession(
                session_id,
                self.settings,
                self.skills_svc,
                self.mcp_svc,
                title=row["title"],
                driver=self.driver_mode(),
                user_id=user_id,
                resumed=True,
                project=project,
            )
            self.sessions[session_id] = session
        # 置顶状态从库读回（issue #24）：pinned_at 在 PG 是 datetime、SQLite 是 ISO 字符串，统一转 ISO
        pinned = row.get("pinned_at")
        session.pinned_at = pinned.isoformat() if hasattr(pinned, "isoformat") else pinned
        try:
            await session.start()
        except Exception:
            self.sessions.pop(session_id, None)
            raise
        return session

    def list_public(self) -> list[dict[str, Any]]:
        return [s.to_public(detail=True) for s in self.sessions.values()]

    # -------------------------------------------------------------------- 重命名
    async def rename(self, session_id: str, user_id: str | None, title: str) -> AgentSession:
        """就地改标题（issue #12）：只更新库行与内存会话，不重启 pi 子进程。

        归属校验复用 get_for_user（进程里没有就从库恢复，越权/不存在同 404）。
        """
        session = await self.get_for_user(session_id, user_id)
        if self.db is not None:
            await self.db.execute(  # type: ignore[attr-defined]
                "update sessions set title = %s, updated_at = now() where id = %s and user_id = %s",
                (title, session_id, user_id or "local"),
            )
        session.title = title
        session.touch()
        return session

    # -------------------------------------------------------------------- 置顶
    async def set_pinned(self, session_id: str, user_id: str | None, pinned: bool) -> AgentSession:
        """置顶 / 取消置顶（issue #24）：只更新库行与内存会话，不重启 pi 子进程。

        置顶写 pinned_at=now()，取消置 null；归属校验复用 get_for_user（越权/不存在同 404）。
        """
        session = await self.get_for_user(session_id, user_id)
        if self.db is not None:
            if pinned:
                await self.db.execute(  # type: ignore[attr-defined]
                    "update sessions set pinned_at = now(), updated_at = now()"
                    " where id = %s and user_id = %s",
                    (session_id, user_id or "local"),
                )
            else:
                await self.db.execute(  # type: ignore[attr-defined]
                    "update sessions set pinned_at = null, updated_at = now()"
                    " where id = %s and user_id = %s",
                    (session_id, user_id or "local"),
                )
        session.pinned_at = now_iso() if pinned else None
        session.touch()
        return session

    # -------------------------------------------------------------------- 删除
    async def delete(self, session_id: str, user_id: str | None = None) -> None:
        session = self.sessions.get(session_id)
        if session is not None:
            self.get(session_id, user_id)
            self.sessions.pop(session_id, None)
            await session.close()
        elif self.db is not None and user_id:
            await load_session(self.db, user_id, session_id)  # type: ignore[arg-type]
        else:
            raise ApiError("SESSION_NOT_FOUND", f"会话不存在：{session_id}")
        if self.db is not None:
            await self.db.execute(  # type: ignore[attr-defined]
                "delete from sessions where id = %s and user_id = %s", (session_id, user_id or "local")
            )
        self._cleanup_files(session_id, user_id or "local")

    def _cleanup_files(self, session_id: str, uid: str) -> None:
        """删会话的磁盘原文（docs/specs/02_architecture.md §5.5，P2-4）：pi 会话 JSONL / RPC 日志 / agent-dir。

        尽力而为：删文件失败只打日志，不能让已删库的 DELETE 变 500（docs/archive/39_goal_delta_spec.md §9-4）。
        路径一律走 user_runtime，不手拼（目录布局唯一生成点）。
        """
        runtime = self.settings.user_runtime(uid)
        targets = list(runtime.pi_sessions_dir.glob(f"*_{session_id}.jsonl"))
        targets.append(runtime.logs_dir / f"{session_id}.jsonl")
        targets.append(runtime.agents_dir / session_id)
        for path in targets:
            try:
                if path.is_dir():
                    shutil.rmtree(path)
                elif path.exists():
                    path.unlink()
            except OSError as exc:
                print(f"[warn] 删除会话 {session_id} 的 {path} 失败：{exc}", file=sys.stderr)

    async def close_project(self, user_id: str, project_id: str) -> None:
        """删除项目前先把该项目在内存里的会话关掉（否则 pi 子进程挂着已不存在的目录）。"""
        for session in list(self.sessions.values()):
            if session.project_id == project_id and session.user_id == user_id:
                self.sessions.pop(session.id, None)
                try:
                    await session.close()
                except Exception:  # noqa: BLE001 - 收尾阶段尽量不抛
                    pass

    async def restart_project(self, project_id: str) -> None:
        """项目说明变更后，空闲会话就地重启以重新拷 AGENTS.md（busy 的打 pendingRestart）。"""
        for session in list(self.sessions.values()):
            if session.project_id != project_id:
                continue
            if session.busy:
                session.pending_restart = True
                continue
            try:
                await session.restart()
            except ApiError:
                pass

    async def close_all(self) -> None:
        for session in list(self.sessions.values()):
            try:
                await session.close()
            except Exception:  # noqa: BLE001 - 关闭阶段尽量不抛
                pass
        self.sessions.clear()

    # ------------------------------------------------------------ 配置变更热生效
    async def apply_config_change(self) -> tuple[list[str], list[str]]:
        """技能/MCP 变更后：空闲会话就地重启，busy 会话打 pendingRestart（规范 R5）。"""
        applied: list[str] = []
        deferred: list[str] = []
        for session in list(self.sessions.values()):
            if session.busy:
                session.pending_restart = True
                deferred.append(session.id)
                continue
            try:
                await session.restart()
                applied.append(session.id)
            except ApiError:
                deferred.append(session.id)
        return applied, deferred

    # -------------------------------------------------------------------- 回收
    async def reap_idle(self) -> list[str]:
        idle_limit = self.settings.idle_timeout_sec
        if idle_limit <= 0:
            return []
        now = time.monotonic()
        closed: list[str] = []
        for session in list(self.sessions.values()):
            if session.busy:
                continue
            if now - session.last_activity >= idle_limit:
                self.sessions.pop(session.id, None)
                await session.close()
                closed.append(session.id)
        return closed

    def stats(self) -> dict[str, int]:
        return {
            "active": len(self.sessions),
            "busy": sum(1 for s in self.sessions.values() if s.busy),
        }
