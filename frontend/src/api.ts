/** 后端 REST + SSE 客户端。契约见 docs/specs/03_data_and_api_contract.md §4 / §5。 */
import { uidHeaders } from './identity';
import type {
  ApiErrorBody,
  ProjectFileContent,
  ProjectFileNode,
  ProjectItem,
  ProviderApi,
  ProviderModel,
  ProviderTestResult,
  SessionDetail,
  SessionSummary,
  ChatEvent,
  Health,
  McpServerItem,
  ModelProvider,
  ModelProvidersResponse,
  PatchResult,
  SessionInfo,
  SkillFile,
  SkillItem,
  UploadResult,
} from './types';

/** Electron preload 注入的 sidecar 地址优先；否则 VITE_API_BASE → 空串走同源（Window.murre 类型见 types.ts） */
const injectedBase = (typeof window === 'undefined' ? '' : (window.murre?.apiBase ?? '')).trim();
const envBase = (import.meta.env.VITE_API_BASE ?? '').trim();
/** 空字符串 = 走 vite dev proxy（见 vite.config.ts） */
export const API_BASE = (injectedBase || envBase).replace(/\/+$/, '');
/** 会话历史开关：后端没配 PG 时为 false（单机模式） */
export const API_PREFIX = `${API_BASE}/api`;

export class ApiError extends Error {
  code: string;
  status: number;
  retryable: boolean;

  constructor(code: string, message: string, status = 0, retryable = false) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * 统一错误体解析：后端契约是 { error: { code, message, retryable } }。
 * 若不是 JSON（典型情况：后端没启动，Vite dev 代理返回 500 Internal Server Error 纯文本），
 * 要给出「后端不可达」这类可操作文案，而不是把 "Internal Server Error" 直接丢给用户。
 */
function toApiError(res: Response, text: string): ApiError {
  const body = safeJson(text) as ApiErrorBody | null;
  const err = body?.error;
  if (err?.code) return new ApiError(err.code, err.message, res.status, Boolean(err.retryable));

  const plainText = text.trim().slice(0, 200);
  const isJson = body !== null;
  const guided = isJson
    ? `HTTP ${res.status}：${plainText || res.statusText}`
    : `HTTP ${res.status} ${res.statusText || ''} —— 后端未返回 JSON，通常是后端未启动或 dev 代理连不上 ${API_PREFIX}。`;
  return new ApiError(`HTTP_${res.status}`, guided, res.status, res.status >= 500);
}

/**
 * 全局响应钩子：401/403 要在顶部横幅提示（docs/design/04_ui_ux_design.md §1.3-4/5），
 * 由 app 层订阅，避免每个页面各写一遍。
 */
type StatusListener = (status: number) => void;
let statusListener: StatusListener | null = null;

export function onResponse(fn: StatusListener): () => void {
  statusListener = fn;
  return () => {
    if (statusListener === fn) statusListener = null;
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  // FormData body 时不设 Content-Type，让浏览器自动带 boundary（issue #16 上传）
  const isFormData = init?.body instanceof FormData;
  const baseHeaders: Record<string, string> = isFormData
    ? { ...uidHeaders() }
    : { 'Content-Type': 'application/json', ...uidHeaders() };
  try {
    res = await fetch(`${API_PREFIX}${path}`, {
      ...init,
      // 每次现读 sessionStorage（docs/specs/02_architecture.md §4.6）：uid 为空不加头，local 形态也照发（后端忽略）
      headers: { ...baseHeaders, ...(init?.headers as Record<string, string> | undefined) },
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(
      'NETWORK_ERROR',
      `无法连接后端 ${API_PREFIX}：${(e as Error).message}。请确认后端已启动（VITE_PROXY_TARGET / VITE_API_BASE）。`,
      0,
      true,
    );
  }

  statusListener?.(res.status);
  const text = await res.text();
  const body = text ? safeJson(text) : null;

  if (!res.ok) throw toApiError(res, text);
  return (body ?? {}) as T;
}

const enc = encodeURIComponent;

/** 列表接口容错：后端可能返回 { items } 或裸数组（并行开发期两边口径未完全对齐） */
const itemsOf = <T,>(res: { items?: T[] } | T[] | null | undefined): T[] =>
  Array.isArray(res) ? res : (res?.items ?? []);

/** 单体接口容错：后端可能返回对象本身或 { item } */
const unwrap = (res: ProjectItem | { item: ProjectItem }): ProjectItem =>
  (res as { item?: ProjectItem }).item ?? (res as ProjectItem);

/* ------------------------------- 健康 / 项目 ------------------------------- */

export const getHealth = () => request<Health>('/health');

export const listProjects = () => request<{ items?: ProjectItem[] } | ProjectItem[]>('/projects').then(itemsOf<ProjectItem>);

export const getProject = (pid: string) =>
  request<ProjectItem | { item: ProjectItem }>(`/projects/${enc(pid)}`).then(unwrap);

export const createProject = (payload: { name: string; description?: string; sourceDir?: string }) =>
  request<ProjectItem | { item: ProjectItem }>('/projects', {
    method: 'POST',
    body: JSON.stringify(payload),
  }).then(unwrap);

export const patchProject = (pid: string, patch: { name?: string; description?: string; archived?: boolean }) =>
  request<ProjectItem | { item: ProjectItem }>(`/projects/${enc(pid)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  }).then(unwrap);

export const deleteProject = (pid: string) =>
  request<{ ok?: boolean }>(`/projects/${enc(pid)}`, { method: 'DELETE' });

/** 文件树打平成 { path, kind, size }：页面按路径分组渲染，兼容嵌套与平铺两种返回 */
export const listProjectFiles = async (pid: string): Promise<ProjectFileNode[]> => {
  const res = await request<{ items?: ProjectFileNode[] } | ProjectFileNode[]>(`/projects/${enc(pid)}/files`);
  const out: ProjectFileNode[] = [];
  const walk = (nodes: ProjectFileNode[], prefix: string) => {
    for (const n of nodes) {
      const path = n.path || (prefix ? `${prefix}/${n.name}` : n.name);
      out.push({ ...n, path, name: n.name || path.split('/').pop() || path });
      if (n.children?.length) walk(n.children, path);
    }
  };
  walk(itemsOf<ProjectFileNode>(res), '');
  return out;
};

export const readProjectFile = (pid: string, path: string) =>
  request<ProjectFileContent>(`/projects/${enc(pid)}/file?path=${enc(path)}`);

/** 上传项目文件（issue #16）：multipart，path 为目标目录（空 = 项目根）；返回 {path,name,size} */
export const uploadProjectFile = (pid: string, file: File, path = ''): Promise<UploadResult> => {
  const form = new FormData();
  form.append('file', file);
  if (path) form.append('path', path);
  // request() 检测到 FormData body 时不设 Content-Type，boundary 由浏览器生成
  return request<UploadResult>(`/projects/${enc(pid)}/files/upload`, {
    method: 'POST',
    body: form,
  });
};

/* --------------------------------- 文档 --------------------------------- */

export const listDocs = (pid: string) =>
  request<{ items?: Array<string | { name: string }> } | Array<string | { name: string }>>(
    `/projects/${enc(pid)}/docs`,
  ).then((res) => itemsOf<string | { name: string }>(res).map((d) => (typeof d === 'string' ? d : d.name)));

export const readDoc = (pid: string, name: string) =>
  request<{ name?: string; content?: string }>(`/projects/${enc(pid)}/docs/${enc(name)}`);

export const createDoc = (pid: string, payload: { name: string; content?: string }) =>
  request<{ ok?: boolean; name?: string }>(`/projects/${enc(pid)}/docs`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const putDoc = (pid: string, name: string, content: string) =>
  request<{ ok?: boolean }>(`/projects/${enc(pid)}/docs/${enc(name)}`, {
    method: 'PUT',
    body: JSON.stringify({ content }),
  });

export const deleteDoc = (pid: string, name: string) =>
  request<{ ok?: boolean }>(`/projects/${enc(pid)}/docs/${enc(name)}`, { method: 'DELETE' });

/* --------------------------------- 会话 --------------------------------- */

/** 当前用户的会话列表（可按项目过滤 / 关键词搜索；侧栏与聊天页共用）。q 匹配标题 + 消息全文，后端大小写不敏感。 */
export const listSessions = (projectId?: string | null, q?: string | null) => {
  const params = new URLSearchParams();
  if (projectId) params.set('projectId', projectId);
  if (q && q.trim()) params.set('q', q.trim());
  const qs = params.toString();
  return request<{ items: SessionSummary[] }>(qs ? `/sessions?${qs}` : '/sessions');
};

/** 会话详情：消息 + 每轮的调用记录。
 * 可选 opts（issue #34 分页）：limit=最多返回多少条消息；beforeSeq=只取 seq < beforeSeq 的最近 N 条。
 * 不传 = 全量返回（向后兼容）。分页时响应带 page.hasMore/total。 */
export const getSessionDetail = (id: string, opts?: { limit?: number; beforeSeq?: number }) => {
  const params = new URLSearchParams();
  if (opts?.limit != null) params.set('limit', String(opts.limit));
  if (opts?.beforeSeq != null) params.set('beforeSeq', String(opts.beforeSeq));
  const qs = params.toString();
  return request<SessionDetail>(`/sessions/${encodeURIComponent(id)}/detail${qs ? `?${qs}` : ''}`);
};

/** projectId 可省：不传 = 后端落当前用户的默认项目（B/S 用，04 D-9） */
export const createSession = (
  payload: { projectId?: string; title?: string; clientId?: string } = {},
) =>
  request<SessionInfo>('/sessions', {
    method: 'POST',
    body: JSON.stringify({ clientId: 'web-dev', ...payload }),
  });

/** 会话消息（导出 Markdown 用，issue #13）：后端已按 seq 排序、已脱敏 */
export const getSessionMessages = (id: string) =>
  request<{ messages: Array<{ seq: number; role: string; content: string; at: string }> }>(
    `/sessions/${encodeURIComponent(id)}/messages`,
  );

export const getSession = (id: string) => request<SessionInfo>(`/sessions/${encodeURIComponent(id)}`);

/** 会话重命名（issue #12）：标题 trim 后 1–60 字符，否则 400 BAD_REQUEST */
export const renameSession = (id: string, title: string) =>
  request<SessionInfo>(`/sessions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
  });

/** 会话置顶 / 取消置顶（issue #24）：PATCH body {pinned: true/false}；true 置顶、false 取消 */
export const pinSession = (id: string, pinned: boolean) =>
  request<SessionInfo>(`/sessions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ pinned }),
  });

export const resetSession = (id: string) =>
  request<{ ok?: boolean }>(`/sessions/${encodeURIComponent(id)}/reset`, { method: 'POST', body: '{}' });

/** 从历史消息分支新会话（issue #28）：复制 seq <= upToSeq 的消息到新会话（同项目、同用户） */
export const forkSession = (id: string, upToSeq: number, projectId?: string) =>
  request<SessionInfo>(`/sessions/${encodeURIComponent(id)}/fork`, {
    method: 'POST',
    // projectId 可选（issue #39）：传入 = 复制到另一项目（副本沿用源标题，不加「 · 分支」后缀）；
    // 不传 = 同项目分支（现状语义）。undefined 时 JSON.stringify 会丢弃该键，请求体与旧版一致
    body: JSON.stringify({ upToSeq, projectId }),
  });

export const deleteSession = (id: string) =>
  request<{ ok?: boolean }>(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });

/* --------------------------------- 技能 --------------------------------- */

export const listSkills = () => request<{ items: SkillItem[] }>('/skills');

export const createSkill = (payload: {
  name: string;
  description: string;
  body: string;
  files?: SkillFile[];
}) =>
  request<{ item: SkillItem } & PatchResult>('/skills', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const patchSkill = (name: string, patch: { enabled?: boolean }) =>
  request<{ item: SkillItem } & PatchResult>(`/skills/${encodeURIComponent(name)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

export const removeSkill = (name: string) =>
  request<{ ok?: boolean }>(`/skills/${encodeURIComponent(name)}`, { method: 'DELETE' });

/* --------------------------------- MCP --------------------------------- */

export const listMcpServers = () =>
  request<{ items: McpServerItem[]; errors?: unknown[]; piNote?: string | null }>('/mcp/servers');

export const createMcpServer = (payload: {
  name: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  description?: string;
}) =>
  request<{ item: McpServerItem } & PatchResult>('/mcp/servers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const patchMcpServer = (
  name: string,
  patch: { enabled?: boolean; exposure?: string; description?: string },
) =>
  request<{ item: McpServerItem } & PatchResult>(`/mcp/servers/${encodeURIComponent(name)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

export const removeMcpServer = (name: string) =>
  request<{ ok?: boolean }>(`/mcp/servers/${encodeURIComponent(name)}`, { method: 'DELETE' });

export const reconnectMcpServer = (name: string) =>
  request<{ ok?: boolean } & PatchResult>(`/mcp/servers/${encodeURIComponent(name)}/reconnect`, {
    method: 'POST',
    body: '{}',
  });

/* -------------------------------- 模型供应商 -------------------------------- */

export interface ProviderWriteBody {
  id?: string;
  name: string;
  preset?: string | null;
  api: ProviderApi;
  baseUrl: string;
  apiKey?: string;
  models: Array<ProviderModel | { id: string; name?: string }>;
}

export const listModelProviders = () => request<ModelProvidersResponse>('/model-providers');

export const createModelProvider = (body: ProviderWriteBody) =>
  request<ModelProvider>('/model-providers', { method: 'POST', body: JSON.stringify(body) });

export const getModelProvider = (id: string) =>
  request<ModelProvider>(`/model-providers/${enc(id)}`);

export const patchModelProvider = (id: string, patch: Partial<ProviderWriteBody> & { enabled?: boolean }) =>
  request<ModelProvider>(`/model-providers/${enc(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

export const deleteModelProvider = (id: string) =>
  request<Record<string, never>>(`/model-providers/${enc(id)}`, { method: 'DELETE' });

export const setDefaultModelProvider = (id: string, modelId?: string) =>
  request<{ defaultProviderId: string | null; defaultModelId: string | null }>(
    `/model-providers/${enc(id)}/default`,
    { method: 'POST', body: JSON.stringify({ modelId: modelId ?? null }) },
  );

/** 连通性测试：前端 8s 与后端一致；失败在 body 里（200），超时按固定文案返回 */
export async function testModelProvider(id: string): Promise<ProviderTestResult> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8000);
  try {
    return await request<ProviderTestResult>(`/model-providers/${enc(id)}/test`, {
      method: 'POST',
      body: '{}',
      signal: ctrl.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      return { ok: false, latencyMs: 8000, errorMessage: '超过 8s 未响应' };
    }
    throw e;
  } finally {
    window.clearTimeout(timer);
  }
}

/* --------------------------------- 问答 SSE --------------------------------- */

export interface ChatCallbacks {
  onEvent: (event: string, data: ChatEvent) => void;
}

/**
 * POST /api/chat 上跑 SSE：EventSource 不支持 POST body，只能手工切帧（§5.5）。
 * 返回 promise 在流结束时 resolve；网络/协议错误抛 ApiError。
 */
export async function streamChat(
  payload: { sessionId: string; message: string; requestId: string },
  callbacks: ChatCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_PREFIX}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...uidHeaders() },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError('NETWORK_ERROR', `无法连接后端 ${API_PREFIX}：${(e as Error).message}`, 0, true);
  }

  statusListener?.(res.status);
  if (!res.ok) {
    throw toApiError(res, await res.text());
  }

  const reader = res.body?.getReader();
  if (!reader) throw new ApiError('NO_STREAM', '后端未返回可读的事件流（response.body 为空）', 0, true);

  const decoder = new TextDecoder('utf-8');
  let buf = '';

  const dispatchFrame = (frame: string) => {
    // 心跳注释帧以 ':' 开头，不是事件
    if (!frame || frame.startsWith(':')) return;
    let event = 'message';
    let data = '';
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trimStart();
    }
    if (!data) return;
    const parsed = safeJson(data);
    if (parsed && typeof parsed === 'object') callbacks.onEvent(event, parsed as ChatEvent);
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const frames = buf.split('\n\n');
      buf = frames.pop() ?? '';
      frames.forEach(dispatchFrame);
    }
    buf += decoder.decode();
    if (buf.trim()) dispatchFrame(buf);
  } finally {
    reader.releaseLock();
  }
}
