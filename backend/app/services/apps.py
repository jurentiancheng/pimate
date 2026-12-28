"""业务系统（app）加载器：`apps/<id>/app.yaml` 是一个业务系统的唯一事实源。

决策「文件优先」（docs/33 §11 Q2）：配置进 git、可 review、改完重启生效（RPC 无 reload）。
加载即校验，单条坏配置只跳过不阻断启动。
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from ..config import Settings
from ..errors import ApiError

APP_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
REQUIRED_FIELDS = ("id", "name", "description", "owner")


@dataclass
class AppSpec:
    id: str
    name: str
    description: str
    owner: str
    root: Path
    instructions_path: Path | None = None
    instructions_hash: str | None = None
    # None = 继承平台全部技能；[] = 显式零技能（两者语义不同）
    skills: list[str] | None = None
    mcp_path: Path | None = None
    limits: dict[str, Any] = field(default_factory=dict)
    raw: dict[str, Any] = field(default_factory=dict)


def _sha12(path: Path) -> str | None:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()[:12]
    except OSError:
        return None


class AppService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.apps: dict[str, AppSpec] = {}

    def load(self) -> dict[str, AppSpec]:
        """扫 apps/*/app.yaml 重建内存表；坏配置记 warning 并跳过。"""
        self.apps = {}
        root = self.settings.apps_dir
        if not root.exists():
            return self.apps
        for manifest in sorted(root.glob("*/app.yaml")):
            try:
                spec = self._parse(manifest)
            except ValueError as exc:
                print(f"[apps] 跳过 {manifest}：{exc}", flush=True)
                continue
            self.apps[spec.id] = spec
        self._warn_missing_skills()
        return self.apps

    def _warn_missing_skills(self) -> None:
        """清单里拼错的技能名会让会话「零技能」，看起来像模型不会用工具。"""
        for spec in self.apps.values():
            for name in spec.skills or []:
                if not (self.settings.skills_dir / name / "SKILL.md").exists():
                    print(f"[apps] {spec.id} 声明的技能不存在：{name}（{self.settings.skills_dir}）", flush=True)

    def _parse(self, manifest: Path) -> AppSpec:
        try:
            raw = yaml.safe_load(manifest.read_text(encoding="utf-8")) or {}
        except (OSError, yaml.YAMLError) as exc:
            raise ValueError(f"app.yaml 无法解析：{exc}") from exc
        if not isinstance(raw, dict):
            raise ValueError("app.yaml 必须是映射")
        missing = [f for f in REQUIRED_FIELDS if not str(raw.get(f) or "").strip()]
        if missing:
            raise ValueError(f"缺少必填字段：{', '.join(missing)}")
        app_id = str(raw["id"]).strip()
        if not APP_ID_RE.match(app_id):
            raise ValueError(f"id 不合法：{app_id!r}")
        if app_id != manifest.parent.name:
            raise ValueError(f"id({app_id}) 与目录名({manifest.parent.name}) 不一致")

        root = manifest.parent
        instructions = str(raw.get("instructions") or "AGENTS.md")
        instructions_path = root / instructions
        if not instructions_path.is_file():
            instructions_path = None

        skills = raw.get("skills")
        if skills is not None:
            if not isinstance(skills, list) or any(not isinstance(s, str) for s in skills):
                raise ValueError("skills 必须是字符串列表")
            skills = [s.strip() for s in skills if s.strip()]

        mcp_path = None
        declared_mcp = str(raw.get("mcp") or "").strip()
        if declared_mcp:
            candidate = root / declared_mcp
            if candidate.is_file():
                mcp_path = candidate
            else:
                print(f"[apps] {app_id} 声明的 mcp 文件不存在：{candidate}", flush=True)

        limits = raw.get("limits")
        return AppSpec(
            id=app_id,
            name=str(raw["name"]).strip(),
            description=str(raw["description"]).strip(),
            owner=str(raw["owner"]).strip(),
            root=root,
            instructions_path=instructions_path,
            instructions_hash=_sha12(instructions_path) if instructions_path else None,
            skills=skills,
            mcp_path=mcp_path,
            limits=limits if isinstance(limits, dict) else {},
            raw=raw,
        )

    def get(self, app_id: str) -> AppSpec:
        spec = self.apps.get(app_id)
        if spec is None:
            # 越权与不存在同码（沿用 services/sessions.py 的既有约定）
            raise ApiError("APP_NOT_FOUND", f"业务系统不存在：{app_id}")
        return spec

    def list_public(self) -> list[dict[str, Any]]:
        return [self._public(spec) for spec in self.apps.values()]

    def _public(self, spec: AppSpec) -> dict[str, Any]:
        mcp: list[str] | None = None
        if spec.mcp_path is not None:
            try:
                data = yaml.safe_load(spec.mcp_path.read_text(encoding="utf-8")) or {}
                servers = data.get("mcpServers") if isinstance(data, dict) else None
                mcp = sorted(servers.keys()) if isinstance(servers, dict) else []
            except (OSError, yaml.YAMLError):
                mcp = []
        return {
            "id": spec.id,
            "name": spec.name,
            "description": spec.description,
            "owner": spec.owner,
            "instructionsHash": spec.instructions_hash,
            "skills": spec.skills,
            "mcp": mcp,
        }
