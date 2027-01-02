"""请求体 schema（响应体手工拼 dict，字段更贴近规范 §4 的示例）。"""
from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class SessionCreateRequest(BaseModel):
    title: str | None = None
    clientId: str | None = None
    # 不传 = 落当前用户默认项目「未归类」（docs/requirements/01_product_framework.md §3.8）；传了必须是自己的项目
    projectId: str | None = None


class SessionPatchRequest(BaseModel):
    # 会话重命名（issue #12）：trim 后 1–60 字符，空/超长 400 BAD_REQUEST；
    # 不传 = 不改标题（issue #24 起允许只传 pinned）
    title: str | None = None
    # 会话置顶（issue #24）：true 置顶写 pinned_at=now()，false 取消置 null；不传 = 不改
    pinned: bool | None = None


class SessionForkRequest(BaseModel):
    # 从历史消息分支新会话（issue #28）：复制 seq <= upToSeq 的消息到新会话
    upToSeq: int
    # 复制到另一项目（issue #39，可选）：传入时把 seq <= upToSeq 的消息复制到该项目
    # 成新会话（副本沿用源标题，不加「 · 分支」后缀）；不传 = 同项目分支（现状语义）
    projectId: str | None = None


class ProjectCreateRequest(BaseModel):
    name: str
    description: str = ""
    # 迭代 11：绑定本地目录（docs/specs/11_app_sidebar.md §3.1）；仅 local 形态接受
    sourceDir: str | None = None


class ProjectPatchRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    # 归档/取消归档（issue #21）：true 写 archived_at=now()，false 置 null；不传 = 不改
    archived: bool | None = None


class DocCreateRequest(BaseModel):
    name: str
    content: str = ""


class DocWriteRequest(BaseModel):
    content: str = ""


class FileWriteRequest(BaseModel):
    content: str = ""


class ChatRequest(BaseModel):
    sessionId: str
    message: str = Field(min_length=1)
    requestId: str | None = None


class SkillFileInput(BaseModel):
    path: str
    content: str = ""


class SkillCreateRequest(BaseModel):
    name: str
    description: str
    body: str = ""
    files: list[SkillFileInput] = Field(default_factory=list)


class SkillPatchRequest(BaseModel):
    enabled: bool


class McpServerCreateRequest(BaseModel):
    name: str
    command: str | None = None
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] = Field(default_factory=dict)
    cwd: str | None = None
    url: str | None = None
    headers: dict[str, str] = Field(default_factory=dict)
    description: str | None = None
    # 前端传了也不采信，后端强制 direct（规范 M1 / 风险 R2）；PATCH 才允许改
    exposure: str | None = None
    enabled: bool = True


class McpServerPatchRequest(BaseModel):
    enabled: bool | None = None
    exposure: str | None = None
    description: str | None = None
    command: str | None = None
    args: list[str] | None = None
    env: dict[str, str] | None = None
    url: str | None = None
    headers: dict[str, str] | None = None


class ReconnectRequest(BaseModel):
    sessionId: str | None = None


class AnyPayload(BaseModel):
    """占位：允许空 body 的 PATCH/DELETE 端点使用。"""

    model_config = {"extra": "allow"}

    payload: dict[str, Any] | None = None


# ---------------------------------------------------------------- 模型供应商
class ProviderModelInput(BaseModel):
    id: str
    name: str | None = None
    contextWindow: int | None = None
    maxTokens: int | None = None


class ProviderCreateRequest(BaseModel):
    # id 缺省 = 后端按 name 生成 slug（docs/specs/09_model_providers.md §3）
    id: str | None = None
    name: str = ""
    preset: str | None = None
    api: str = ""
    baseUrl: str = ""
    apiKey: str | None = None
    models: list[ProviderModelInput] = Field(default_factory=list)
    enabled: bool = True


class ProviderPatchRequest(BaseModel):
    name: str | None = None
    api: str | None = None
    baseUrl: str | None = None
    # `***` = 回显占位，视为不修改（契约 C6）
    apiKey: str | None = None
    models: list[ProviderModelInput] | None = None
    enabled: bool | None = None


class ProviderDefaultRequest(BaseModel):
    modelId: str | None = None
