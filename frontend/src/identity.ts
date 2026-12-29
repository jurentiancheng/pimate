/**
 * B/S 身份入口（docs/specs/02_architecture.md §4.6）：地址栏 `?uid=alice` → `sessionStorage['murre.uid']` → 每个请求带 `X-User-Id`。
 *
 * - 地址栏 uid 是**自报身份，不是凭证**：安全边界 = 谁能触达 `/api/*`（`PI_TRUSTED_NETS` + 部署网络）。
 * - 存 sessionStorage（按标签页），不落 localStorage：共享浏览器不残留别人的身份。
 * - 归一化与后端同口径（`backend/app/api/deps.py` 的 `USER_ID_RE`）：strip → lower → 正则。
 */

export const UID_KEY = 'murre.uid';
export const UID_RE = /^[a-z0-9][a-z0-9._@-]{0,63}$/;

export function normalizeUid(raw: string | null | undefined): string | null {
  const uid = (raw ?? '').trim().toLowerCase();
  return UID_RE.test(uid) ? uid : null;
}

function defaultStorage(): Storage | undefined {
  return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
}

function readUid(storage: Storage | undefined): string | null {
  return storage ? normalizeUid(storage.getItem(UID_KEY)) : null;
}

/** 每次现读 storage（不缓存）：同浏览器两个标签页可以各是 alice / bob。 */
export function currentUid(storage: Storage | undefined = defaultStorage()): string | null {
  return readUid(storage);
}

/** 请求头注入：uid 为空就不加头（local 形态、或还没声明身份）。 */
export function uidHeaders(storage: Storage | undefined = defaultStorage()): Record<string, string> {
  const uid = readUid(storage);
  return uid ? { 'X-User-Id': uid } : {};
}

let rejectedUid: string | null = null;

/** 最近一次地址栏 uid 被拒的原始值（顶部横幅用）；合法或没带 → null。 */
export function uidRejection(): string | null {
  return rejectedUid;
}

export interface CapturedUid {
  uid: string | null;
  rejected: string | null;
}

/**
 * 读地址栏 uid：合法 → 写 storage 并 `replaceState` 去掉参数（不把身份留在地址栏/转发链接里）；
 * 非法 → 清掉已有值、记下原始值（App 显示阻断横幅），不发身份。地址栏带另一个合法 uid = 切身份。
 * 地址栏没带参数时沿用 storage（`NavLink` 导航会丢 query，所以身份必须落在 storage 里）。
 */
export function captureUidFromUrl(
  search: string,
  storage: Storage,
  replaceUrl: (url: string) => void,
  pathname = '/',
  hash = '',
): CapturedUid {
  const params = new URLSearchParams(search);
  if (!params.has('uid')) {
    rejectedUid = null;
    return { uid: readUid(storage), rejected: null };
  }
  const raw = params.get('uid') ?? '';
  params.delete('uid');
  const query = params.toString();
  replaceUrl(`${pathname}${query ? `?${query}` : ''}${hash}`);
  const uid = normalizeUid(raw);
  if (!uid) {
    storage.removeItem(UID_KEY);
    rejectedUid = raw;
    return { uid: null, rejected: raw };
  }
  rejectedUid = null;
  storage.setItem(UID_KEY, uid);
  return { uid, rejected: null };
}
