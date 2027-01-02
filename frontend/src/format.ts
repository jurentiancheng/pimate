/** 展示层小工具：时间、截断、文件名校验、错误码引导文案 */

/** 相对时间（项目卡与侧栏会话项）：>7 天退回日期 */
export function relTime(iso?: string | null): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!t) return '';
  const diff = Date.now() - t;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const DOC_NAME_ERROR = '文件名只能包含中文、字母、数字与 - _ .，最长 80 字';

/** 供应商测试失败信息渲染前再脱敏（双保险；后端已过 redact）——引导与设置页共用 */
export function redactProviderError(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{12,}/g, '$1***')
    .replace(/(PI_API_KEY\s*[=:]\s*)\S+/g, '$1***')
    .slice(0, 120);
}

/** 文档名规则（docs/design/04_ui_ux_design.md §2.3）：trim 1–80，自动补 .md，拒绝 / \ .. 与以 . 开头；非法返回 null */
export function docFileName(raw: string): string | null {
  let name = raw.trim();
  if (!name) return null;
  if (!name.toLowerCase().endsWith('.md')) name += '.md';
  if (name.length > 80) return null;
  if (name.startsWith('.') || name.includes('..') || /[/\\]/.test(name)) return null;
  if (!/^[\w.\-\u4e00-\u9fa5]+$/.test(name)) return null;
  return name;
}

/** 默认文档名后缀：20261229-1430 */
export function fileStamp(ts: number = Date.now()): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** 导出文件名：会话标题清理非法字符（issue #13）。非法 → `-`，压缩连续 `-`，去首尾 `-`/空白/点，空则「会话」；上限 80 字符 */
export function exportFileName(title: string): string {
  let name = title.replace(/[\\/:*?"<>|\s]+/g, '-');
  name = name.replace(/-{2,}/g, '-');
  name = name.replace(/^[-.\s]+|[-.\s]+$/g, '');
  if (!name) name = '会话';
  return `${name.slice(0, 80)}.md`;
}

/**
 * 文档导出文件名（issue #42）：文档名本身已通过 `docFileName` 校验（无非法字符、必含 .md），
 * 只做 trim 与 .md 后缀防重复（`a.md` → `a.md`，不产出 `a.md.md`）；空名兜底「文档」。
 */
export function docExportFileName(name: string): string {
  let n = name.trim();
  if (!n) n = '文档';
  if (!n.toLowerCase().endsWith('.md')) n += '.md';
  return n;
}

/** 会话导出 Markdown 的单条消息（docs/specs/03_data_and_api_contract.md §2 导出注记） */
export interface ExportMessage {
  role: string;
  content: string;
  at?: string;
}

function exportTime(at: string | undefined): string {
  const t = at ? Date.parse(at) : Number.NaN;
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleString('sv-SE');
}

/**
 * 会话导出 Markdown（issue #13）：按时间顺序输出 user/assistant 消息，角色标记清晰。
 * 代码围栏用比内容更长的反引号串包裹，内容自带围栏也不会破坏导出格式；空会话导出为仅含标题与元信息头的文件。
 */
export function sessionMarkdown(
  title: string,
  messages: ExportMessage[],
  meta: { exportedAt?: string; sessionId?: string } = {},
): string {
  const safeTitle = title.trim() || '新会话';
  const lines: string[] = [`# ${safeTitle}`, ''];
  const metaLine = [`导出时间：${meta.exportedAt ?? exportTime(new Date().toISOString())}`];
  if (meta.sessionId) metaLine.push(`会话 ID：${meta.sessionId}`);
  lines.push(metaLine.join(' · '), '');
  if (!messages.length) {
    lines.push('（本会话暂无消息）', '');
    return lines.join('\n');
  }
  for (const m of messages) {
    const who = m.role === 'user' ? '用户' : m.role === 'assistant' ? 'Pi' : m.role;
    const at = exportTime(m.at);
    lines.push(`## ${who}${at ? `（${at}）` : ''}`, '');
    const content = m.content ?? '';
    if (content) {
      let fence = '```';
      while (content.includes(fence)) fence += '`';
      lines.push(`${fence}markdown`, content, fence, '');
    } else {
      lines.push('（空消息）', '');
    }
  }
  return lines.join('\n');
}

/** 搜索命中高亮片段（issue #36）：按查询词切分文本，命中标记 hit=true 由调用方套高亮样式 */
export interface HighlightSegment {
  text: string;
  hit: boolean;
}

/**
 * 搜索命中高亮（issue #36）：把 text 按 query 切分为片段数组，命中片段 hit=true。
 * 大小写不敏感；query 先 trim、trim 后为空或 text 为空 → 返回单个未命中片段（调用方直接渲染原文）；
 * query 中的正则特殊字符（`.*+?^${}()|[]\` 等）按字面量处理，不当正则用。
 */
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const q = query.trim();
  if (!q || !text) return [{ text, hit: false }];
  const lowerText = text.toLowerCase();
  const lowerQuery = q.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  let idx = lowerText.indexOf(lowerQuery, cursor);
  while (idx !== -1) {
    if (idx > cursor) segments.push({ text: text.slice(cursor, idx), hit: false });
    segments.push({ text: text.slice(idx, idx + q.length), hit: true });
    cursor = idx + q.length;
    idx = lowerText.indexOf(lowerQuery, cursor);
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), hit: false });
  return segments;
}

/** 文件树过滤节点（issue #49）：与 FilesPage 的 TreeNode 兼容的最小结构形状 */
export interface FileFilterNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  children?: FileFilterNode[];
}

/**
 * 文件树过滤（issue #49）：保留路径包含查询词子串的文件（大小写不敏感）；
 * 目录仅在「含有命中后代」时保留（无命中后代的目录隐藏）；
 * `.` 开头的路径段仍隐藏（与 buildTree 规则一致，过滤时防御性再应用）；
 * 查询 trim 后为空 → 原样返回，不过滤。
 */
export function filterTreeNodes(nodes: FileFilterNode[], query: string): FileFilterNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const walk = (list: FileFilterNode[]): FileFilterNode[] => {
    const out: FileFilterNode[] = [];
    for (const n of list) {
      if (n.path.split('/').filter(Boolean).some((s) => s.startsWith('.'))) continue;
      if (n.kind === 'dir') {
        const kids = walk(n.children ?? []);
        if (kids.length > 0) out.push({ ...n, children: kids });
      } else if (n.path.toLowerCase().includes(q)) {
        out.push(n);
      }
    }
    return out;
  };
  return walk(nodes);
}

export function timeStr(ts: number = Date.now()): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function truncate(text: string, max = 240): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…（${text.length} 字符）`;
}

export function pretty(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** 独立错误提示文案（§4 错误码 + §7 风险表） */
export function errorHint(code: string): string {
  switch (code) {
    case 'SESSION_BUSY':
      return '该会话正在执行上一轮，请等待结束或点「停止」后再发送。';
    case 'SESSION_NOT_FOUND':
      return '会话已失效（后端重启或会话被清理），点「重建会话」后重试。';
    case 'MODEL_UNAVAILABLE':
      return '模型不可用：后端没有可用的模型凭证。请让后端以 PI_DRIVER=mock 启动，或配置 PI_API_KEY 后重启后端。';
    case 'PI_UNAVAILABLE':
      return 'Pi 子进程起不来（503）。查看后端日志 stderr，或改用 PI_DRIVER=mock。';
    case 'PI_PROTOCOL_ERROR':
      return 'Pi 协议解析失败或子进程异常退出（502）。查看后端 runtime/logs 里的 JSONL 流水。';
    case 'SKILL_INVALID':
      return '技能校验未通过：name 需匹配 ^[a-z0-9]+(?:-[a-z0-9]+)*$ 且 ≤64 字符，description ≤1024 字符且写明「何时用」。';
    case 'SKILL_EXISTS':
      return '同名技能已存在，可直接启用或删除后重建（后端不会自动改名）。';
    case 'MCP_INVALID':
      return 'MCP 配置非法：stdio 需要 command，http 需要 url，名称只允许字母/数字/下划线/连字符。';
    case 'MCP_NOT_FOUND':
      return '该 MCP Server 已不存在，刷新列表后重试。';
    case 'NETWORK_ERROR':
      return '连不上后端。检查后端是否在 127.0.0.1:8000 启动，或修正 VITE_PROXY_TARGET / VITE_API_BASE。';
    default:
      if (code.startsWith('HTTP_5')) {
        return `后端或 dev 代理返回 ${code.slice(5)}：多半是后端未启动。先启动后端（Mock 可用 npm run mock），再点重试。`;
      }
      if (code.startsWith('HTTP_4')) {
        return `请求被后端拒绝（${code.slice(5)}）：检查请求参数，或看后端日志里的具体 code。`;
      }
      return '可重试一次；若持续失败请查看后端日志。';
  }
}

/**
 * 操作结果即时反馈（issue #27）：把 API 错误转成「操作失败：<message>（<错误码>）」。
 * code 缺失（非 ApiError，如 TypeError）时退化为纯 message，不拼空括号。
 */
export function operationErrorText(op: string, e: unknown): string {
  const message = e instanceof Error ? e.message : String(e ?? '');
  const code = (e as { code?: unknown } | null)?.code;
  const suffix = typeof code === 'string' && code ? `（${code}）` : '';
  return `${op}失败：${message}${suffix}`;
}

/** 成功提示自动消失时长（ms，issue #27）：2.5s 落在验收的 2–3s 区间 */
export const FLASH_OK_MS = 2500;

export function stopReasonText(reason: unknown): string {
  switch (reason) {
    case 'stop':
      return '正常结束';
    case 'aborted':
      return '已中断';
    case 'error':
      return '出错结束';
    default:
      return String(reason ?? '未知');
  }
}
