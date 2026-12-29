"""身份依赖（docs/specs/02_architecture.md §4）：AUTH_MODE=local 恒 "local"；gateway 只认网关透传的 X-User-Id。

- 账号体系已移除：这里不再有注册/登录/令牌；gateway **永远忽略** Authorization。
- 签名（`X-Auth-Sign: v1=<hex(hmac_sha256(secret, "uid\\n<ts>"))>`，±300s）**只对 /openapi/v1/*
  生效**（v1.2，P1-2）：`current_user` 不验签，开放 API 的依赖自己调 `verify_signature`；
  `/api/*` 控制台只认 `X-User-Id`（浏览器地址栏 `?uid=` 自报身份，§4.6）。
- 写全局配置（技能 / MCP）用 require_writer：local 恒可写，gateway 只认 WRITE_USER_IDS。
"""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import re
import time
from typing import Annotated

from fastapi import Depends, Request

from ..errors import ApiError

USER_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._@-]{0,63}$")
SIG_SKEW_SEC = 300
SIG_PREFIX = "v1="


def normalize_user_id(raw: str | None) -> str:
    """strip + lower 后校验。

    小写是硬要求：macOS APFS 大小写不敏感，Alice 和 alice 会共用一个目录；
    字符集禁掉 / 反斜杠 和前导 .，所以 uid 可以直接当目录名。
    """
    uid = (raw or "").strip().lower()
    if not USER_ID_RE.match(uid):
        raise ApiError("UNAUTHORIZED", "缺少或不合法的 X-User-Id")
    return uid


def sign_payload(uid: str, ts: str) -> str:
    """签名串只含 uid + ts（docs/specs/02_architecture.md Q8）；将来要绑请求方法/路径/体，改这里并升 v2 前缀。"""
    return f"{uid}\n{ts}"


def verify_signature(request: Request, uid: str, secret: str) -> None:
    """验 gateway 签名；只给 /openapi/v1/* 用（v1.2）。`v1=` 前缀必填，裸 hex 一律拒（P2-6）。"""
    ts = (request.headers.get("x-auth-ts") or "").strip()
    sign = (request.headers.get("x-auth-sign") or "").strip()
    if not ts.isdigit() or not sign:
        raise ApiError("GATEWAY_SIG_INVALID", "缺少 X-Auth-Ts / X-Auth-Sign")
    if not sign.startswith(SIG_PREFIX):
        raise ApiError("GATEWAY_SIG_INVALID", f"签名前缀必须是 {SIG_PREFIX}")
    if abs(time.time() - int(ts)) > SIG_SKEW_SEC:
        raise ApiError("GATEWAY_SIG_INVALID", "签名时间戳超出允许窗口")
    expected = hmac.new(secret.encode(), sign_payload(uid, ts).encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sign[len(SIG_PREFIX):]):
        raise ApiError("GATEWAY_SIG_INVALID", "网关签名校验失败")


async def current_user(request: Request) -> str:
    """当前请求的 user id。local 恒 "local"（忽略任何身份头）；gateway 读 X-User-Id。

    不验签：HMAC 只作用于 /openapi/v1/*（见 openapi.openapi_user），控制台免签（v1.2）。
    """
    settings = request.app.state.settings
    if settings.auth_mode == "local":
        return "local"
    return normalize_user_id(request.headers.get("x-user-id"))


async def require_writer(request: Request, user: Annotated[str, Depends(current_user)]) -> str:
    """全局配置写入口：原 require_admin 的替代（账号体系已移除）。

    local 恒可写；gateway 只认 WRITE_USER_IDS 白名单（不信任任何角色头）。
    将来若拆独立管理面，直接替换这个依赖即可。
    """
    if not request.app.state.settings.is_writer(user):
        raise ApiError("FORBIDDEN", "仅 WRITE_USER_IDS 白名单可修改全局 MCP / 技能配置")
    return user


def client_ip(request: Request) -> str | None:
    """受信来源判定只看 TCP 对端，不读 X-Forwarded-For（反代注入可伪造）。"""
    return request.client.host if request.client else None


def is_trusted_source(host: str | None, nets: tuple[str, ...]) -> bool:
    if not host:
        return False
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    for net in nets:
        try:
            if ip in ipaddress.ip_network(net, strict=False):
                return True
        except ValueError:
            continue
    return False


def hostname_of(host_header: str) -> str:
    """从 Host 头取主机名（去掉端口与 IPv6 方括号）。"""
    value = (host_header or "").strip().lower()
    if value.startswith("["):
        end = value.find("]")
        return value[1:end] if end > 0 else value
    return value.split(":", 1)[0]
