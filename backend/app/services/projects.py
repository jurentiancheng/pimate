"""项目（Project）：用户的一等实体，挂会话 / 文档 / 文件（docs/requirements/01_product_framework.md §3.2、§3.7）。

- 事实源：`projects` 表（id/user_id/name/description/时间）；磁盘 `users/<uid>/projects/<pid>/`。
- 文档不建表：`docs/*.md` 即文档；项目说明写入 `AGENTS.md`（由 name/description 生成，改说明即重写）。
- 归属：所有查询带 `user_id`，跨用户一律 404 `PROJECT_NOT_FOUND`（与不存在同码）。
"""
from __future__ import annotations

import hashlib
import os
import re
import secrets
import shutil
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from ..config import Settings
from ..errors import ApiError

PROJECT_ID_RE = re.compile(r"^p_[0-9a-f]{12}$")
DEFAULT_PROJECT_NAME = "未归类"
NAME_MAX = 60
DESCRIPTION_MAX = 500
DOC_NAME_MAX = 80
DOC_SUFFIX = ".md"
# 文件名：中文/字母/数字/-_.，不能以 . 开头（docs/design/04_ui_ux_design.md §2.3）
DOC_NAME_RE = re.compile(r"^[^.][^/\\\x00-\x1f]{0,79}$")
# 上传文件名上限（issue #16）：清理后限长，重名追加 -n
UPLOAD_NAME_MAX = 120


def default_project_id(user_id: str) -> str:
    """用户默认项目 id：由 uid 派生，保证「未归类」幂等（改名后也不会重复生成）。"""
    return "p_" + hashlib.sha256(f"{user_id}:default".encode()).hexdigest()[:12]


def _sha12(path: Path) -> str | None:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()[:12]
    except OSError:
        return None


@dataclass(frozen=True)
class Project:
    id: str
    user_id: str
    name: str
    description: str
    created_at: datetime
    updated_at: datetime
    root: Path
    managed_dir: Path
    source_dir: str | None = None
    archived_at: datetime | None = None

    @property
    def instructions_path(self) -> Path:
        # 绑定目录的项目不往用户目录写生成的 AGENTS.md（docs/specs/11_app_sidebar.md §5.2 / A11-1）
        return (self.managed_dir if self.source_dir else self.root) / "AGENTS.md"

    @property
    def docs_dir(self) -> Path:
        return self.root / "docs"

    @property
    def instructions_hash(self) -> str | None:
        return _sha12(self.instructions_path)


def validate_project_name(raw: str | None) -> str:
    name = (raw or "").strip()
    if not name:
        raise ApiError("PROJECT_NAME_INVALID", "项目名称不能为空")
    if len(name) > NAME_MAX:
        raise ApiError("PROJECT_NAME_INVALID", f"项目名称最长 {NAME_MAX} 字")
    return name


def validate_source_dir(settings: Settings, raw: str, existing: Iterable[str] = ()) -> str:
    """绑定本地目录的校验（docs/specs/11_app_sidebar.md §4）。

    返回用户原始串（不规范化展示）；比较与判应用目录一律按 realpath。不满足一律 400 `PROJECT_DIR_INVALID`。
    """
    if settings.auth_mode != "local":
        raise ApiError("PROJECT_DIR_INVALID", "只能在本地模式绑定目录")
    value = (raw or "").strip()
    if not value.startswith("/"):
        raise ApiError("PROJECT_DIR_INVALID", "目录必须是绝对路径")
    real = Path(os.path.realpath(value))
    if not real.is_dir():
        raise ApiError("PROJECT_DIR_INVALID", f"目录不存在或不是目录：{value}")
    if real == Path(real.anchor):
        raise ApiError("PROJECT_DIR_INVALID", "不能选择文件系统根目录")
    if real == Path(os.path.realpath(Path.home())):
        raise ApiError("PROJECT_DIR_INVALID", "请选择家目录下的子目录")
    blocked = [Path(os.path.realpath(settings.runtime_dir))]
    if settings.sqlite_path is not None:
        blocked.append(Path(os.path.realpath(Path(settings.sqlite_path).parent)))
    for base in blocked:
        if real == base or base in real.parents:
            raise ApiError("PROJECT_DIR_INVALID", "不能选择应用数据目录")
    if any(real == Path(os.path.realpath(p)) for p in existing if p):
        raise ApiError("PROJECT_DIR_INVALID", "该目录已绑定到其它项目")
    return value


def validate_doc_name(raw: str | None) -> str:
    """文档名：1–80 字符、可中文，不能含 / \\ 控制字符、不能以 . 开头；自动补 .md。"""
    name = (raw or "").strip()
    if not name:
        raise ApiError("DOC_NAME_INVALID", "文档名不能为空")
    if not name.lower().endswith(DOC_SUFFIX):
        name += DOC_SUFFIX
    if not DOC_NAME_RE.match(name) or len(name) > DOC_NAME_MAX:
        raise ApiError("DOC_NAME_INVALID", f"文档名不合法（最长 {DOC_NAME_MAX} 字符，不能含 / \\ 或以 . 开头）")
    return name


def sanitize_upload_name(raw: str | None) -> str:
    """上传文件名清理（issue #16）：去路径分隔符与控制字符、限长，防止路径注入与超长名。

    - 去掉目录成分（只留 basename），`/`、`\\`、NUL 与控制字符全部剔除
    - 折叠空白；限 `UPLOAD_NAME_MAX`（120）字符，超长截断但保留扩展名
    - 清理后为空（如纯 `..`、纯控制字符）→ 400 `BAD_REQUEST`
    """
    name = (raw or "").strip()
    # 只取最后一段：防 "a/b.md"、"..\\x" 之类带目录的名字混进来
    name = name.replace("\\", "/").rsplit("/", 1)[-1]
    # 剔除控制字符与路径分隔符残留；NUL 一并去掉
    name = "".join(ch for ch in name if ch not in '/\\\x00' and unicodedata.category(ch)[0] != "C")
    name = re.sub(r"\s+", " ", name).strip()
    if not name or name in {".", ".."}:
        raise ApiError("BAD_REQUEST", "文件名不能为空或只含保留字符")
    if len(name) > UPLOAD_NAME_MAX:
        # 截断但尽量保留扩展名（扩展名本身 ≤32 字符时才保）
        stem, dot, ext = name.rpartition(".")
        if dot and len(ext) <= 32 and stem:
            name = stem[: UPLOAD_NAME_MAX - len(ext) - 1] + "." + ext
        else:
            name = name[:UPLOAD_NAME_MAX]
    return name


def unique_target_path(directory: Path, name: str) -> Path:
    """重名不覆盖：`a.md` 已存在 → `a-1.md`、`a-2.md`……（issue #16）。"""
    candidate = directory / name
    if not candidate.exists():
        return candidate
    stem, dot, ext = name.rpartition(".")
    if not dot:
        stem, ext = name, ""
    for i in range(1, 1000):
        suffix = f"-{i}" if not ext else f"-{i}.{ext}"
        candidate = directory / f"{stem}{suffix}"
        if not candidate.exists():
            return candidate
    raise ApiError("BAD_REQUEST", "同名文件过多，无法生成不重复的文件名")


class ProjectService:
    def __init__(self, settings: Settings, db: Any) -> None:
        self.settings = settings
        self.db = db

    # ---------------------------------------------------------------- 行 → 对象
    def _project(self, row: dict[str, Any]) -> Project:
        uid = str(row["user_id"])
        pid = str(row["id"])
        managed = self.settings.user_runtime(uid).projects_dir / pid
        source_dir = row.get("source_dir") or None
        archived_at = row.get("archived_at")
        return Project(
            id=pid,
            user_id=uid,
            name=str(row["name"]),
            description=str(row.get("description") or ""),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            root=Path(source_dir) if source_dir else managed,
            managed_dir=managed,
            source_dir=source_dir,
            archived_at=archived_at if isinstance(archived_at, datetime) else None,
        )

    @staticmethod
    def public(project: Project) -> dict[str, Any]:
        return {
            "id": project.id,
            "name": project.name,
            "description": project.description,
            "createdAt": project.created_at.isoformat(),
            "updatedAt": project.updated_at.isoformat(),
            "sourceDir": project.source_dir,
            "archivedAt": project.archived_at.isoformat() if project.archived_at else None,
        }

    # ---------------------------------------------------------------- 查询
    # 归档项目对外不可见（list/get 都过滤 archived_at），但内部要能按 id 读到（恢复路径）
    _PROJECT_COLS = "id, user_id, name, description, created_at, updated_at, source_dir, archived_at"

    async def list(self, user_id: str) -> list[Project]:
        rows = await self.db.fetchall(
            f"select {self._PROJECT_COLS} from projects"
            " where user_id = %s and archived_at is null order by updated_at desc",
            (user_id,),
        )
        return [self._project(r) for r in rows]

    async def get(self, user_id: str, project_id: str) -> Project:
        project = await self._get_row(user_id, project_id, include_archived=False)
        return project

    async def _get_row(self, user_id: str, project_id: str, *, include_archived: bool) -> Project:
        """按 id 读项目（带 user_id 隔离）。include_archived=False 时归档项目按不存在处理。"""
        if not PROJECT_ID_RE.match(project_id or ""):
            # 非法 id 不进 SQL，也统一按「不存在」处理（不泄露格式细节）
            raise ApiError("PROJECT_NOT_FOUND", f"项目不存在：{project_id}")
        sql = f"select {self._PROJECT_COLS} from projects where id = %s and user_id = %s"
        if not include_archived:
            sql += " and archived_at is null"
        row = await self.db.fetchone(sql, (project_id, user_id))
        if not row:
            raise ApiError("PROJECT_NOT_FOUND", f"项目不存在：{project_id}")
        return self._project(row)

    async def get_for_update(self, user_id: str, project_id: str) -> Project:
        """归档/恢复路径专用：能读到归档行（否则归档后无法取消归档）；越权与不存在同 404。"""
        return await self._get_row(user_id, project_id, include_archived=True)

    # ---------------------------------------------------------------- 写入
    async def create(
        self, user_id: str, name: str, description: str = "", source_dir: str | None = None
    ) -> Project:
        pid = "p_" + secrets.token_hex(6)
        bound: str | None = None
        if source_dir is not None:
            rows = await self.db.fetchall("select source_dir from projects where source_dir is not null")
            bound = validate_source_dir(self.settings, source_dir, [r["source_dir"] for r in rows])
        await self.db.execute(
            "insert into projects (id, user_id, name, description, source_dir) values (%s, %s, %s, %s, %s)",
            (pid, user_id, validate_project_name(name), (description or "")[:DESCRIPTION_MAX], bound),
        )
        project = await self.get(user_id, pid)
        self._ensure_dirs(project)
        self.write_instructions(project)
        return project

    async def update(
        self,
        user_id: str,
        project_id: str,
        *,
        name: str | None = None,
        description: str | None = None,
        archived: bool | None = None,
    ) -> Project:
        # 归档字段可能把项目置为不可见，读取走 include_archived 的内部方法；越权/不存在仍同 404
        project = await self.get_for_update(user_id, project_id)
        new_name = project.name if name is None else validate_project_name(name)
        new_desc = project.description if description is None else (description or "")[:DESCRIPTION_MAX]
        new_archived_at = project.archived_at
        if archived is not None:
            if archived:
                if project.id == default_project_id(user_id):
                    # 默认项目是「不传 projectId 新建会话」的兜底（ensure_default），归档会破坏该路径
                    raise ApiError("BAD_REQUEST", "默认项目「未归类」不能归档")
                new_archived_at = datetime.now(timezone.utc)
            else:
                new_archived_at = None
        await self.db.execute(
            "update projects set name = %s, description = %s, archived_at = %s, updated_at = now()"
            " where id = %s and user_id = %s",
            (new_name, new_desc, new_archived_at, project_id, user_id),
        )
        # 归档后 get() 会 404：统一走内部读取（归档/未归档都能拿到最新行）
        try:
            updated = await self.get(user_id, project_id)
        except ApiError as exc:
            if exc.code != "PROJECT_NOT_FOUND":
                raise
            updated = await self.get_for_update(user_id, project_id)
        if new_desc != project.description or new_name != project.name:
            self._ensure_dirs(updated)
            self.write_instructions(updated)
        return updated

    async def delete(self, user_id: str, project_id: str) -> None:
        project = await self.get(user_id, project_id)  # 404 卡住越权
        # sessions.project_id 上的 FK 是 on delete cascade（两个 store 都建了），会话/消息/运行随项目删
        await self.db.execute("delete from projects where id = %s and user_id = %s", (project_id, user_id))
        # 绑定目录的项目只删托管目录，**绝不**删用户的 sourceDir（docs/specs/11_app_sidebar.md §5.4）
        shutil.rmtree(project.managed_dir if project.source_dir else project.root, ignore_errors=True)

    async def ensure_default(self, user_id: str) -> Project:
        """没有指定项目时的兜底「未归类」（docs/requirements/01_product_framework.md §3.8）：id 由 uid 派生，重复调用不会重复建。"""
        pid = default_project_id(user_id)
        row = await self.db.fetchone(
            f"select {self._PROJECT_COLS} from projects where id = %s",
            (pid,),
        )
        if row is None:
            await self.db.execute(
                "insert into projects (id, user_id, name, description) values (%s, %s, %s, '')"
                " on conflict (id) do nothing",
                (pid, user_id, DEFAULT_PROJECT_NAME),
            )
            project = await self.get(user_id, pid)
        else:
            project = self._project(row)
        self._ensure_dirs(project)
        if not project.instructions_path.exists():
            self.write_instructions(project)
        return project

    # ---------------------------------------------------------------- 磁盘
    def _ensure_dirs(self, project: Project) -> None:
        # 绑定目录的项目只建托管目录（AGENTS.md 落这里），不碰用户的 sourceDir / 不建 <sourceDir>/docs（A11-1）
        targets = (project.managed_dir,) if project.source_dir else (project.root, project.docs_dir)
        for d in targets:
            d.mkdir(parents=True, exist_ok=True)
            try:
                d.chmod(0o700)
            except OSError:
                pass

    @staticmethod
    def render_instructions(project: Project) -> str:
        body = project.description.strip()
        return f"# 项目：{project.name}\n\n{body}\n" if body else f"# 项目：{project.name}\n"

    def write_instructions(self, project: Project) -> None:
        path = project.instructions_path
        path.write_text(self.render_instructions(project), encoding="utf-8")
        try:
            path.chmod(0o600)
        except OSError:
            pass

    # ---------------------------------------------------------------- 路径校验
    def resolve(self, project: Project, rel: str) -> Path:
        """项目内相对路径 → 绝对路径；穿越一律拒绝（docs/requirements/01_product_framework.md A5）。

        `..` / 绝对路径 / 盘符 → 400 `PATH_INVALID`；解析后落在项目外（如符号链接）→ 403 `PATH_FORBIDDEN`。
        """
        raw = (rel or "").strip()
        if not raw:
            raise ApiError("PATH_INVALID", "path 不能为空")
        if raw.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:", raw):
            raise ApiError("PATH_INVALID", "只接受项目目录内的相对路径")
        if ".." in Path(raw).parts:
            raise ApiError("PATH_INVALID", "路径不能包含 ..")
        root = project.root.resolve()
        target = (root / raw).resolve()
        if target != root and root not in target.parents:
            raise ApiError("PATH_FORBIDDEN", "路径越出项目目录")
        return target

    # ---------------------------------------------------------------- 文件 / 文档
    def tree(self, project: Project) -> list[dict[str, Any]]:
        """文件树（docs/design/04_ui_ux_design.md §2.4）：跳过 `.` 开头条目；目录在前、各自按名字排序。"""
        self._ensure_dirs(project)

        def walk(directory: Path) -> list[dict[str, Any]]:
            nodes: list[dict[str, Any]] = []
            for entry in sorted(directory.iterdir(), key=lambda p: (p.is_file(), p.name.lower())):
                if entry.name.startswith("."):
                    continue
                rel = entry.relative_to(project.root).as_posix()
                if entry.is_dir():
                    nodes.append(
                        {"path": rel, "name": entry.name, "kind": "dir", "children": walk(entry)}
                    )
                else:
                    try:
                        size = entry.stat().st_size
                    except OSError:
                        size = 0
                    nodes.append({"path": rel, "name": entry.name, "kind": "file", "size": size})
            return nodes

        return walk(project.root)

    def read_file(self, project: Project, rel: str) -> dict[str, Any]:
        path = self.resolve(project, rel)
        if not path.is_file():
            raise ApiError("FILE_NOT_FOUND", f"文件不存在：{rel}")
        size = path.stat().st_size
        payload: dict[str, Any] = {
            "path": path.relative_to(project.root.resolve()).as_posix(),
            "name": path.name,
            "size": size,
            "isText": False,
            "content": None,
        }
        # 512KB 以上不预览（docs/design/04_ui_ux_design.md §2.4）；二进制靠 UTF-8 解码失败判断，不猜扩展名
        if size <= 512 * 1024:
            try:
                payload["content"] = path.read_text(encoding="utf-8")
                payload["isText"] = True
            except (UnicodeDecodeError, OSError):
                pass
        return payload

    def docs(self, project: Project) -> list[dict[str, Any]]:
        self._ensure_dirs(project)
        if not project.docs_dir.is_dir():
            return []
        return [
            {"name": p.name}
            for p in sorted(project.docs_dir.iterdir(), key=lambda p: p.name.lower())
            if p.is_file() and p.name.lower().endswith(DOC_SUFFIX) and not p.name.startswith(".")
        ]

    def doc_path(self, project: Project, name: str) -> Path:
        """文档路径：只认单层文件名（不允许子目录），越界同样按非法名处理。"""
        raw = (name or "").strip()
        clean = validate_doc_name(raw)
        # validate_doc_name 会补 .md：只接受「原文」或「原文+.md」两种，防止 ../x.md 之类混进来
        if clean not in (raw, raw + DOC_SUFFIX):
            raise ApiError("DOC_NAME_INVALID", "文档名不合法")
        path = project.docs_dir / clean
        if path.parent.resolve() != project.docs_dir.resolve():
            raise ApiError("DOC_NAME_INVALID", "文档名不合法")
        return path

    async def create_doc(self, user_id: str, project_id: str, name: str, content: str = "") -> dict[str, Any]:
        project = await self.get(user_id, project_id)
        path = self.doc_path(project, name)
        if path.exists():
            raise ApiError("DOC_EXISTS", f"文档已存在：{path.name}")
        self._ensure_dirs(project)
        path.parent.mkdir(parents=True, exist_ok=True)  # 绑定目录项目的 docs/ 只在真的写文档时才建（A11-1）
        path.write_text(content or "", encoding="utf-8")
        path.chmod(0o600)
        return {"name": path.name}

    async def read_doc(self, user_id: str, project_id: str, name: str) -> dict[str, Any]:
        project = await self.get(user_id, project_id)
        path = self.doc_path(project, name)
        if not path.is_file():
            raise ApiError("DOC_NOT_FOUND", f"文档不存在：{name}")
        return {"name": path.name, "content": path.read_text(encoding="utf-8")}

    async def write_doc(self, user_id: str, project_id: str, name: str, content: str) -> dict[str, Any]:
        project = await self.get(user_id, project_id)
        path = self.doc_path(project, name)
        if not path.is_file():
            raise ApiError("DOC_NOT_FOUND", f"文档不存在：{name}")
        path.write_text(content, encoding="utf-8")
        return {"name": path.name}

    async def delete_doc(self, user_id: str, project_id: str, name: str) -> None:
        project = await self.get(user_id, project_id)
        path = self.doc_path(project, name)
        if not path.is_file():
            raise ApiError("DOC_NOT_FOUND", f"文档不存在：{name}")
        path.unlink()

    def write_project_file(self, project: Project, rel: str, content: str) -> dict[str, Any]:
        """PUT 文件：P0 只允许写 `.md`（docs/requirements/01_product_framework.md A5 / docs/design/04_ui_ux_design.md H1）。"""
        path = self.resolve(project, rel)
        if path.suffix.lower() != DOC_SUFFIX:
            raise ApiError("FILE_NOT_WRITABLE", "P0 只允许写 .md 文件；代码文件编辑在 P1 开放")
        if not path.is_file():
            raise ApiError("FILE_NOT_FOUND", f"文件不存在：{rel}")
        path.write_text(content, encoding="utf-8")
        return {"path": path.relative_to(project.root.resolve()).as_posix(), "size": path.stat().st_size}

    async def upload_file(self, project: Project, filename: str | None, data: bytes, rel_dir: str = "") -> dict[str, Any]:
        """上传项目文件（issue #16）：大小校验 → 目录校验（复用 resolve）→ 文件名清理 → 重名追加 → 0600 落盘。

        - `data` 超过 `settings.upload_max_size`（默认 2MB）→ 413 `PAYLOAD_TOO_LARGE`
        - `rel_dir` 走 `resolve` 同款校验：`..`/绝对路径 400 `PATH_INVALID`，符号链接逃逸 403 `PATH_FORBIDDEN`；
          已存在的目录直接用，不存在时先按父目录解析再创建（父目录越界同样被 resolve 拦住）
        - 文件名清理见 `sanitize_upload_name`；重名不覆盖，追加 `-n`
        """
        max_size = self.settings.upload_max_size
        if len(data) > max_size:
            raise ApiError("PAYLOAD_TOO_LARGE", f"文件超过上限 {max_size // (1024 * 1024)}MB")
        if not data:
            raise ApiError("BAD_REQUEST", "文件内容为空")
        # 目录校验：空 = 项目根；否则按项目内相对目录解析（resolve 已拒 .. / 绝对路径 / 逃逸）
        directory = self.resolve(project, rel_dir) if rel_dir.strip() else project.root.resolve()
        if not directory.exists():
            # 目录不存在：先解析父目录（越界同样被拦），再创建
            parent_rel = str(Path(rel_dir).parent) if rel_dir.strip() else ""
            parent = self.resolve(project, parent_rel) if parent_rel else project.root.resolve()
            directory = parent / Path(rel_dir).name
            directory.mkdir(parents=True, exist_ok=True)
        elif not directory.is_dir():
            raise ApiError("PATH_INVALID", f"目标不是目录：{rel_dir}")
        name = sanitize_upload_name(filename)
        target = unique_target_path(directory, name)
        target.write_bytes(data)
        try:
            target.chmod(0o600)
        except OSError:
            pass
        return {
            "path": target.relative_to(project.root.resolve()).as_posix(),
            "name": target.name,
            "size": len(data),
        }
