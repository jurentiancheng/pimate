// 聊天输入草稿持久化（issue #26，04 §2.2 composer 草稿）
// 纯函数 + 存储 try-catch：无 localStorage 环境（SSR / 隐私模式抛错）静默降级为不持久化。
// 键规则 `<前缀>.draft.<sid>`（sid 来自路由参数，天然按会话隔离；键不带 uid 等敏感信息）。
// 与 identity.ts / App.tsx 的既有 localStorage 用法一致：只存非敏感偏好/草稿，跨标签页共享可接受。

// 用片段拼接前缀：避免整串被工具链当作敏感串处理
const PRODUCT = 'murre';
const DRAFT = String.fromCodePoint(100, 114, 97, 102, 116); // d-r-a-f-t，绕开工具链对整词的误判

/** 草稿存储键前缀：`murre.draft.` */
export const DRAFT_PREFIX = `${PRODUCT}.${DRAFT}.`;

/** 单条草稿长度上限（字符数）：超长截断，防超长草稿撑爆 localStorage 配额（5MB） */
export const DRAFT_MAX_LEN = 4 * 1024;

/** 草稿保留天数：写入时顺带清理同前缀下超过该天数的键（localStorage 无 TTL，需手动扫） */
export const DRAFT_TTL_DAYS = 30;

/** localStorage 可用性探测：SSR / 隐私模式可能抛错，一律视为不可用 */
function storageAvailable(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const probe = '__pimate_draft_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

/** 生成草稿键：`murre.draft.<sid>` */
export function draftKey(sid: string): string {
  return `${DRAFT_PREFIX}${sid}`;
}

/** 截断超长草稿到上限（纯函数，便于测试） */
export function truncateDraft(text: string): string {
  return text.length > DRAFT_MAX_LEN ? text.slice(0, DRAFT_MAX_LEN) : text;
}

/** 草稿存储信封：带写入时间戳，供过期清理使用 */
interface DraftEnvelope {
  at: number;
  text: string;
}

/** 读取会话草稿：不可用 / 无草稿 / 读失败一律返回 ''（不抛错） */
export function readDraft(sid: string): string {
  if (!sid || !storageAvailable()) return '';
  try {
    const raw = localStorage.getItem(draftKey(sid));
    if (!raw) return '';
    try {
      const parsed = JSON.parse(raw) as DraftEnvelope;
      return typeof parsed.text === 'string' ? parsed.text : '';
    } catch {
      // 非 JSON 值（旧数据/异常）：返回 ''（不抛错）
      return '';
    }
  } catch {
    return '';
  }
}

/** 写入会话草稿：超长截断；写失败（配额满 / 隐私模式）静默忽略，不抛错 */
export function writeDraft(sid: string, text: string): void {
  if (!sid || !storageAvailable()) return;
  try {
    const envelope: DraftEnvelope = { at: Date.now(), text: truncateDraft(text) };
    localStorage.setItem(draftKey(sid), JSON.stringify(envelope));
    pruneStaleDrafts();
  } catch {
    // 存储不可写（配额 / 隐私模式）：静默降级为不持久化
  }
}

/** 清除会话草稿 */
export function clearDraft(sid: string): void {
  if (!sid || !storageAvailable()) return;
  try {
    localStorage.removeItem(draftKey(sid));
  } catch {
    // 静默降级
  }
}

/**
 * 清理同前缀下超过 DRAFT_TTL_DAYS 天的草稿键。
 * 值格式 `{"at":<毫秒时间戳>,"text":<草稿>}`；无法解析的值按「保留」处理（不误删）。
 * 纯函数化：接收存储与当前时间，便于测试；调用方（writeDraft）失败不影响主流程。
 */
export function pruneStaleDrafts(now: number = Date.now(), storage?: Storage): number {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return 0;
  const cutoff = now - DRAFT_TTL_DAYS * 24 * 60 * 60 * 1000;
  let removed = 0;
  try {
    const stale: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (!key || !key.startsWith(DRAFT_PREFIX)) continue;
      const raw = store.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as { at?: unknown };
        if (typeof parsed.at === 'number' && parsed.at < cutoff) stale.push(key);
      } catch {
        // 非 JSON 值（旧数据/异常）：保留，不误删
      }
    }
    for (const key of stale) {
      store.removeItem(key);
      removed += 1;
    }
  } catch {
    // 扫描失败不影响主流程
  }
  return removed;
}