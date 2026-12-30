"""模型供应商：`runtime/model_providers.json`（0600）读写 + 校验 + 默认解析 + 连通性测试。

契约：`docs/specs/09_model_providers.md`。两条硬规则：
- Key 只落这个 0600 文件，**任何出参一律 `***`**，PATCH 收到 `***` 视为不改（同 `services/mcp.py` 语义）；
- 解析优先级：文件默认 → env `PI_MODEL_*`（真实端点）→ 现状 mock 默认；文件读写失败（磁盘/权限）必须报
  `PROVIDERS_UNAVAILABLE`，不许静默回落 env（否则「以为改了默认其实没变」）。
"""
from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import httpx

from ..config import Settings
from ..errors import ApiError
from .history import redact
from .mcp import MASKED_SECRET

PROVIDER_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")
NAME_MAX = 64
APIS = ("openai-completions", "anthropic-messages")
# 子进程 env 名恒为 PI_API_KEY：models.json 里的 apiKey 占位是 ${PI_API_KEY}，两者必须同名（契约 C4）
API_KEY_ENV = "PI_API_KEY"
TEST_TIMEOUT_SEC = 8.0

# 预设只是新建表单的初值（不 seed 记录、不预置 Key）：docs/specs/09_model_providers.md §4
PRESETS: list[dict[str, Any]] = [
    {
        "preset": "deepseek",
        "name": "DeepSeek",
        "api": "openai-completions",
        "baseUrl": "https://api.deepseek.com",
        "models": [{"id": "deepseek-chat", "name": "DeepSeek Chat", "contextWindow": 64000, "maxTokens": 4096}],
    },
    {
        "preset": "qwen",
        "name": "Qwen（通义千问）",
        "api": "openai-completions",
        "baseUrl": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "models": [{"id": "qwen-plus", "name": "Qwen Plus", "contextWindow": 131072, "maxTokens": 4096}],
    },
    {
        "preset": "minimax-cn",
        "name": "MiniMax（国内）",
        "api": "anthropic-messages",
        "baseUrl": "https://api.minimaxi.com/anthropic",
        "models": [{"id": "MiniMax-M2", "name": "MiniMax M2", "contextWindow": 204800, "maxTokens": 8192}],
    },
    {
        "preset": "minimax",
        "name": "MiniMax（国际）",
        "api": "anthropic-messages",
        "baseUrl": "https://api.minimax.io/anthropic",
        "models": [{"id": "MiniMax-M2", "name": "MiniMax M2", "contextWindow": 204800, "maxTokens": 8192}],
    },
]


@dataclass(frozen=True)
class ResolvedModel:
    """会话启动时真正要用的那一个模型（写 models.json / --provider --model / env 注入）。"""

    provider_id: str
    model_id: str
    name: str
    base_url: str
    api: str
    api_key: str
    api_key_env: str
    context_window: int
    max_tokens: int
    source: str  # provider | env | default


def _now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _str(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:32].strip("-")


def _normalize_models(raw: Any, problems: list[str]) -> list[dict[str, Any]]:
    if not isinstance(raw, list) or not raw:
        problems.append("models 至少要有 1 条")
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in raw:
        if not isinstance(row, dict):
            problems.append("models 每条必须是对象")
            continue
        mid = _str(row.get("id"))
        if not mid:
            problems.append("model id 必填")
            continue
        if mid in seen:
            problems.append(f"model id 重复：{mid}")
            continue
        seen.add(mid)
        item: dict[str, Any] = {"id": mid}
        if _str(row.get("name")):
            item["name"] = _str(row.get("name"))
        for key in ("contextWindow", "maxTokens"):
            if isinstance(row.get(key), int) and row[key] > 0:
                item[key] = row[key]
        out.append(item)
    return out


class ProviderService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    # ------------------------------------------------------------------ 配置文件
    def load(self) -> dict[str, Any]:
        path = self.settings.providers_path
        if not path.exists():
            return {"version": 1, "defaultProviderId": None, "defaultModelId": None, "providers": []}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ApiError("PROVIDERS_UNAVAILABLE", f"读取供应商配置失败：{exc}") from exc
        if not isinstance(data, dict) or not isinstance(data.get("providers"), list):
            raise ApiError("PROVIDERS_UNAVAILABLE", "供应商配置文件结构不合法（缺少 providers 数组）")
        data.setdefault("version", 1)
        data.setdefault("defaultProviderId", None)
        data.setdefault("defaultModelId", None)
        return data

    def save(self, cfg: dict[str, Any]) -> None:
        path = self.settings.providers_path
        tmp = path.parent / (path.name + ".tmp")
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            tmp.chmod(0o600)  # 含明文 Key，与 runtime/mcp.json 同款
            tmp.replace(path)
        except OSError as exc:
            raise ApiError("PROVIDERS_UNAVAILABLE", f"写入供应商配置失败：{exc}") from exc

    # -------------------------------------------------------------------- 读取
    def _defaults(self, cfg: dict[str, Any]) -> tuple[str | None, str | None]:
        """默认指针只有在「供应商存在 + enabled + 模型属于它」时才成立（契约 §1）。"""
        pid = cfg.get("defaultProviderId")
        if not pid:
            return None, None
        provider = next((p for p in cfg["providers"] if p.get("id") == pid), None)
        if not provider or not provider.get("enabled", True):
            return None, None
        mid = cfg.get("defaultModelId")
        if not any(m.get("id") == mid for m in provider.get("models") or []):
            return None, None
        return pid, mid

    def _public(self, raw: dict[str, Any], default_id: str | None) -> dict[str, Any]:
        return {
            "id": raw.get("id"),
            "name": raw.get("name"),
            "preset": raw.get("preset"),
            "api": raw.get("api"),
            "baseUrl": raw.get("baseUrl"),
            # 有值打码、空值空串：真值只在这台机器的文件里
            "apiKey": MASKED_SECRET if raw.get("apiKey") else "",
            "models": [dict(m) for m in raw.get("models") or []],
            "enabled": bool(raw.get("enabled", True)),
            "isDefault": raw.get("id") == default_id,
            "createdAt": raw.get("createdAt"),
            "updatedAt": raw.get("updatedAt"),
        }

    def list_public(self, cfg: dict[str, Any]) -> dict[str, Any]:
        default_id, default_model = self._defaults(cfg)
        return {
            "items": [self._public(p, default_id) for p in cfg["providers"]],
            "defaultProviderId": default_id,
            "defaultModelId": default_model,
            "presets": [dict(p) for p in PRESETS],
        }

    def overview(self) -> dict[str, Any]:
        return self.list_public(self.load())

    def get_public(self, provider_id: str) -> dict[str, Any]:
        cfg = self.load()
        raw = self._require(cfg, provider_id)
        default_id, _ = self._defaults(cfg)
        return self._public(raw, default_id)

    def _require(self, cfg: dict[str, Any], provider_id: str) -> dict[str, Any]:
        for provider in cfg["providers"]:
            if provider.get("id") == provider_id:
                return provider
        raise ApiError("PROVIDER_NOT_FOUND", f"供应商不存在：{provider_id}")

    # -------------------------------------------------------------------- 校验
    def _validate(self, item: dict[str, Any]) -> dict[str, Any]:
        problems: list[str] = []
        pid = _str(item.get("id"))
        if not PROVIDER_ID_RE.match(pid):
            problems.append("id 只允许小写字母、数字与连字符，首字符不能是连字符，最长 32 位")
        name = _str(item.get("name"))
        if not 1 <= len(name) <= NAME_MAX:
            problems.append(f"name 必填，长度 1–{NAME_MAX}")
        api = _str(item.get("api"))
        if api not in APIS:
            problems.append(f"api 只能是 {list(APIS)} 之一")
        base_url = _str(item.get("baseUrl")).rstrip("/")
        if not (base_url.startswith("http://") or base_url.startswith("https://")):
            problems.append("baseUrl 必须以 http:// 或 https:// 开头")
        models = _normalize_models(item.get("models"), problems)
        if problems:
            raise ApiError("PROVIDER_INVALID", "；".join(problems), details={"field_errors": problems})
        return {"id": pid, "name": name, "api": api, "baseUrl": base_url, "models": models}

    # -------------------------------------------------------------------- 写入
    def create(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = _str(payload.get("name"))
        pid = _str(payload.get("id")).lower() or _slug(name)
        norm = self._validate({**payload, "name": name, "id": pid})
        cfg = self.load()
        if any(p.get("id") == pid for p in cfg["providers"]):
            raise ApiError("PROVIDER_EXISTS", f"标识已存在：{pid}")
        now = _now_iso()
        item = {
            "id": pid,
            "name": norm["name"],
            "preset": _str(payload.get("preset")) or None,
            "api": norm["api"],
            "baseUrl": norm["baseUrl"],
            # 新建时传回显占位 "***" 等于没填（真值只可能是用户现填的那串）
            "apiKey": "" if _str(payload.get("apiKey")) == MASKED_SECRET else _str(payload.get("apiKey")),
            "models": norm["models"],
            "enabled": bool(payload.get("enabled", True)),
            "createdAt": now,
            "updatedAt": now,
        }
        cfg["providers"].append(item)
        self.save(cfg)
        return self._public(item, self._defaults(cfg)[0])

    def update(self, provider_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        cfg = self.load()
        raw = self._require(cfg, provider_id)
        merged = {**raw}
        for key in ("name", "api", "baseUrl", "models"):
            if payload.get(key) is not None:
                merged[key] = payload[key]
        # `***` = 前端回显的占位，不被覆盖（契约 C6）
        if payload.get("apiKey") is not None and payload["apiKey"] != MASKED_SECRET:
            merged["apiKey"] = str(payload["apiKey"]).strip()
        if payload.get("enabled") is not None:
            merged["enabled"] = bool(payload["enabled"])
        merged["id"] = provider_id
        norm = self._validate(merged)
        raw.update(
            {
                "name": norm["name"],
                "api": norm["api"],
                "baseUrl": norm["baseUrl"],
                "models": norm["models"],
                "apiKey": merged.get("apiKey", ""),
                "enabled": merged.get("enabled", True),
                "updatedAt": _now_iso(),
            }
        )
        if not raw["enabled"] and cfg.get("defaultProviderId") == provider_id:
            # 停用默认供应商 = 默认失效，回落 env（契约 §1）
            cfg["defaultProviderId"] = None
            cfg["defaultModelId"] = None
        self.save(cfg)
        return self._public(raw, self._defaults(cfg)[0])

    def delete(self, provider_id: str) -> None:
        cfg = self.load()
        raw = self._require(cfg, provider_id)
        cfg["providers"].remove(raw)
        if cfg.get("defaultProviderId") == provider_id:
            cfg["defaultProviderId"] = None
            cfg["defaultModelId"] = None
        self.save(cfg)

    def set_default(self, provider_id: str, model_id: str | None) -> dict[str, Any]:
        cfg = self.load()
        raw = self._require(cfg, provider_id)
        if not raw.get("enabled", True):
            raise ApiError("PROVIDER_INVALID", "停用的供应商不能设为默认，请先启用")
        models = [m["id"] for m in raw.get("models") or []]
        mid = _str(model_id) or (models[0] if models else "")
        if mid not in models:
            raise ApiError("PROVIDER_INVALID", f"模型 {mid or '(空)'} 不属于供应商 {provider_id}")
        cfg["defaultProviderId"] = provider_id
        cfg["defaultModelId"] = mid
        self.save(cfg)
        return {"defaultProviderId": provider_id, "defaultModelId": mid}

    # ------------------------------------------------------------------ 解析
    def resolve(self) -> ResolvedModel:
        cfg = self.load()
        default_id, default_model = self._defaults(cfg)
        if default_id and default_model:
            raw = self._require(cfg, default_id)
            model = next(m for m in raw["models"] if m.get("id") == default_model)
            return ResolvedModel(
                provider_id=default_id,
                model_id=default_model,
                name=_str(model.get("name")) or default_model,
                base_url=_str(raw.get("baseUrl")),
                api=_str(raw.get("api")),
                api_key=_str(raw.get("apiKey")),
                api_key_env=API_KEY_ENV,
                context_window=int(model.get("contextWindow") or self.settings.model_context_window),
                max_tokens=int(model.get("maxTokens") or self.settings.model_max_tokens),
                source="provider",
            )
        s = self.settings
        # env 回退保留现状，mock / 零配置环境一行不改
        return ResolvedModel(
            provider_id=s.model_provider,
            model_id=s.model_id,
            name=s.model_name,
            base_url=s.model_base_url,
            api=s.model_api,
            api_key=s.api_key_value,
            api_key_env=s.api_key_env,
            context_window=s.model_context_window,
            max_tokens=s.model_max_tokens,
            source="env" if s.real_model_configured else "default",
        )

    # -------------------------------------------------------------- 连通性测试
    async def test(self, provider_id: str, model_id: str | None = None) -> dict[str, Any]:
        """按 `api` 发一次最小请求；失败写在体内（不抛 5xx），消息过 redact。"""
        cfg = self.load()
        raw = self._require(cfg, provider_id)
        models = raw.get("models") or []
        mid = _str(model_id) or (models[0]["id"] if models else "")
        base = _str(raw.get("baseUrl")).rstrip("/")
        key = _str(raw.get("apiKey"))
        if raw.get("api") == "anthropic-messages":
            url = f"{base}/v1/messages"
            headers = {"anthropic-version": "2023-06-01"}
            if key:
                headers["x-api-key"] = key
        else:
            url = f"{base}/chat/completions"
            headers = {"Authorization": f"Bearer {key}"} if key else {}
        body = {"model": mid, "max_tokens": 1, "messages": [{"role": "user", "content": "ping"}]}

        started = time.monotonic()

        def elapsed() -> int:
            return int((time.monotonic() - started) * 1000)

        try:
            async with httpx.AsyncClient(timeout=TEST_TIMEOUT_SEC) as client:
                resp = await client.post(url, json=body, headers=headers)
        except httpx.TimeoutException:
            return {"ok": False, "latencyMs": elapsed(), "errorMessage": "超过 8s 未响应"}
        except httpx.HTTPError as exc:
            return {"ok": False, "latencyMs": elapsed(), "errorMessage": str(redact(str(exc)))[:200]}
        result: dict[str, Any] = {
            "ok": 200 <= resp.status_code < 300,
            "httpStatus": resp.status_code,
            "latencyMs": elapsed(),
        }
        if not result["ok"]:
            result["errorMessage"] = str(redact(resp.text or ""))[:300] or resp.reason_phrase
        return result


__all__ = ["ProviderService", "ResolvedModel", "PRESETS", "API_KEY_ENV"]
