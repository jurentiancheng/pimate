/** 后端契约类型（唯一依据：docs/specs/03_data_and_api_contract.md §4/§5） */

export interface ApiErrorBody {
  error: { code: string; message: string; retryable?: boolean };
}

export interface HealthModel {
  provider: string;
  id: string;
  name?: string;
  /** 模型来源：provider = 供应商文件默认；env = PI_MODEL_*；default = 内置 mock（09 §2） */
  source?: string;
  /** true = 端点还是内置 mock；首启引导（04 §2.7）用它判断「还没配真模型」 */
  mockEndpoint?: boolean;
}

export interface Health {
  status: 'ok' | 'degraded';
  /** 后端版本（FastAPI app.version）；桌面「关于」块用（10 §10） */
  version?: string;
  driver?: string;
  pi?: { installed?: boolean; version?: string; path?: string };
  model?: HealthModel;
  sessions?: { active?: number; busy?: number };
  skills?: { enabled?: number; disabled?: number };
  mcp?: { servers?: number; connected?: number };
  /** 身份来源由后端 AUTH_MODE 决定：local 恒 local，gateway 认 X-User-Id */
  auth?: { mode?: 'local' | 'gateway'; hmac?: boolean; schema?: string | null; canWrite?: boolean };
}

export interface SessionSkillRef {
  name: string;
  description?: string;
  enabled?: boolean;
}

export interface SessionMcpRef {
  name: string;
  state?: string;
  tools?: string[];
}

export interface SessionInfo {
  sessionId: string;
  status: string;
  title?: string;
  projectId?: string;
  instructionsHash?: string;
  createdAt?: string;
  messageCount?: number;
  pendingRestart?: boolean;
  model?: { provider: string; id: string; name?: string };
  skills?: SessionSkillRef[];
  mcpServers?: SessionMcpRef[];
  pi?: { pid?: number; restarts?: number; uptimeSec?: number };
  /** issue #24：置顶时间（ISO）；null/缺省 = 未置顶 */
  pinnedAt?: string | null;
}

/** 项目（docs/requirements/01_product_framework.md §3.7）：会话、文档与文件都归项目 */
export interface ProjectItem {
  id: string;
  name: string;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
  /** 迭代 11：绑定的本地项目目录（绝对路径）；没有绑定 = null */
  sourceDir?: string | null;
  /** issue #21：归档时间（ISO）；null = 未归档。归档项目不出现在默认列表 */
  archivedAt?: string | null;
}

/** 项目文件树节点；children 只在 kind === 'dir' 时有意义 */
export interface ProjectFileNode {
  path: string;
  name: string;
  kind: 'dir' | 'file';
  size?: number;
  children?: ProjectFileNode[];
}

/** 文档 = 项目目录 docs/*.md，列表接口只保证文件名 */
export interface DocItem {
  name: string;
}

/** 后端 read_file：>512KB 或非 UTF-8 解码失败时 isText=false、content=null */
export interface ProjectFileContent {
  path?: string;
  name?: string;
  content?: string | null;
  size?: number;
  isText?: boolean;
}

/** 上传项目文件的响应（issue #16）：落盘后的相对路径、文件名与字节数 */
export interface UploadResult {
  path: string;
  name: string;
  size: number;
}

export interface SkillItem {
  name: string;
  description: string;
  enabled: boolean;
  source?: string;
  files?: string[];
  registeredAt?: string;
}

export interface SkillFile {
  path: string;
  content: string;
}

export interface McpTool {
  name: string;
  fullName?: string;
}

export type McpState = 'connected' | 'disabled' | 'error' | 'connecting';

export interface McpServerItem {
  name: string;
  transport?: string;
  command?: string;
  args?: string[];
  url?: string;
  description?: string;
  enabled: boolean;
  exposure?: string;
  state: McpState;
  tools?: Array<McpTool | string>;
  error?: string | null;
}

export interface PatchResult {
  appliedToSessions?: string[];
  deferredSessions?: string[];
}

/** SSE 事件（data 部分）：所有事件都带 seq / runId */
export interface ChatEvent {
  seq: number;
  runId?: string;
  [key: string]: unknown;
}

/** 会话列表项（来自 PG，重启后仍在） */
export interface SessionSummary {
  sessionId: string;
  title: string;
  createdAt: string;
  /** 所属项目（侧栏按 projectId 分组，迭代 11） */
  projectId?: string | null;
  // 单机模式（未配 PG_DSN）后端只返回会话基础字段，这几个字段缺省
  updatedAt?: string;
  messageCount?: number;
  runCount?: number;
  tokens?: { input: number; output: number };
  /** issue #22：最后一条消息的纯文本预览（≤80 字符，超出带 …）；无消息为 null/缺省，侧栏不渲染该行 */
  lastMessagePreview?: string | null;
  /** issue #24：置顶时间（ISO）；null/缺省 = 未置顶。置顶会话在列表中排最前 */
  pinnedAt?: string | null;
  live?: boolean;
  status?: string;
}

/** 一轮问答里的一次工具/模型调用（来自 PG） */
export interface RunEvent {
  seq: number;
  type: 'skill' | 'mcp_call' | 'agent_call' | 'error';
  name: string | null;
  status: 'ok' | 'error' | 'running' | null;
  durationMs: number | null;
  payload: Record<string, unknown> | null;
  at: string;
}

export interface RunRecord {
  runId: string;
  requestId?: string | null;
  startedAt: string;
  endedAt?: string | null;
  stopReason: string | null;
  model: { provider: string | null; id: string | null };
  usage: { input: number; output: number };
  durationMs: number | null;
  error: { code: string; message: string } | null;
  events: RunEvent[];
}

export interface SessionDetailPage {
  /** 本页之前是否还有更早消息（仅传 limit/beforeSeq 分页时返回） */
  hasMore: boolean;
  /** 会话全部消息数（不受分页影响） */
  total: number;
}

export interface SessionDetail {
  sessionId: string;
  title: string;
  projectId?: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{ seq: number; role: 'user' | 'assistant'; content: string; at: string }>;
  runs: RunRecord[];
  /** 分页元信息（issue #34）：不传 limit/beforeSeq 时缺省（全量返回，与历史行为一致） */
  page?: SessionDetailPage;
}



/* ------------------------- 模型供应商（docs/specs/09_model_providers.md） ------------------------- */

export type ProviderApi = 'openai-completions' | 'anthropic-messages';

export interface ProviderModel {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
}

/** `apiKey` 只有两种合法取值：`***`（后端有 Key）与 `''`（没填） */
export interface ModelProvider {
  id: string;
  name: string;
  preset: string | null;
  api: ProviderApi;
  baseUrl: string;
  apiKey: string;
  models: ProviderModel[];
  enabled: boolean;
  isDefault: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProviderPreset {
  preset: string;
  name: string;
  api: ProviderApi;
  baseUrl: string;
  models: ProviderModel[];
}

export interface ModelProvidersResponse {
  items: ModelProvider[];
  defaultProviderId: string | null;
  defaultModelId: string | null;
  presets?: ProviderPreset[];
}

export interface ProviderTestResult {
  ok: boolean;
  httpStatus?: number;
  latencyMs: number;
  errorMessage?: string;
}

/* ------------------- Electron 壳注入的 preload 面（10 §11；浏览器/B/S 下没有） ------------------- */

export interface SidecarState {
  state: 'ready' | 'restarting' | 'failed';
  attempt?: number;
  port?: number;
}

export interface MurreBridge {
  apiBase?: string;
  /** 当前工作区 id（`--murre-workspace=` 注入） */
  workspace?: string;
  versions?: { app?: string; electron?: string; chrome?: string; node?: string };
  switchWorkspace?: (id: string) => Promise<{ apiBase?: string; workspace?: string; error?: string }>;
  listWorkspaces?: () => Promise<{ current: string; items: Array<{ id: string; current: boolean }> }>;
  createWorkspace?: (id: string) => Promise<{ workspace?: string; error?: string }>;
  restartSidecar?: () => Promise<unknown>;
  clearWorkspace?: () => Promise<{ cleared?: boolean; workspace?: string; error?: string }>;
  exportDiagnostics?: () => Promise<{ path?: string; canceled?: boolean; error?: string }>;
  /** 迭代 11：选本地项目目录（只读型 IPC） */
  pickDirectory?: () => Promise<{ canceled: boolean; path?: string; error?: string }>;
  /** 返回取消订阅函数 */
  onSidecarState?: (cb: (state: SidecarState) => void) => () => void;
}

declare global {
  interface Window {
    murre?: MurreBridge;
  }
}
