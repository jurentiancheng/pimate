import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import * as api from '../api';
import { Badge, Empty, Field, Modal, Notice } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { SendIcon, StopIcon } from '../components/icons';
import { DOC_NAME_ERROR, docFileName, errorHint, exportFileName, fileStamp, sessionMarkdown, stopReasonText, timeStr } from '../format';
import { readDraft, writeDraft, clearDraft } from '../draft';
import { useProject } from '../components/ProjectLayout';
import type { ChatEvent, RunRecord, SessionInfo, SessionSummary } from '../types';

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  streaming?: boolean;
}

const SUGGESTIONS_PROJECT = [
  { label: '总结文档', text: '总结当前项目文档的要点' },
  { label: '起草方案', text: '帮我起草一份项目方案' },
  { label: '看文件', text: '列出这个项目的文件' },
];

const SUGGESTIONS_BS = [
  { label: '解释概念', text: '帮我解释一个概念' },
  { label: '起草文案', text: '帮我起草一段文案' },
  { label: '整理要点', text: '把上面的结论整理成要点' },
];

/** 首屏/每页消息数（issue #34 分页）：与后端 DETAIL_DEFAULT_PAGE_SIZE 对齐 */
const PAGE_SIZE = 50;

/** 历史消息 → Msg（seq 编进 id，供「加载更早」与「从此分支」使用） */
function historyToMsgs(
  messages: Array<{ seq: number; role: 'user' | 'assistant'; content: string; at: string }>,
): Msg[] {
  return messages.map((m) => ({
    id: `h_${m.seq}`,
    role: m.role,
    text: m.content,
    at: Date.parse(m.at) || Date.now(),
  }));
}

/**
 * 会话页（docs/design/04_ui_ux_design.md §2.2）：单列消息区 + composer。
 * 04 D-11：右侧面板整体移除；SSE 订阅、runs 落库、thinking 详情保持不变。
 */
export default function ChatPage({
  isBS,
  canRequest,
  onSessionsChanged,
  sessions,
  resetSeq,
}: {
  isBS: boolean;
  canRequest: boolean;
  onSessionsChanged: () => void;
  /** 侧栏会话列表（App 共享状态）：重命名后标题即时同步到聊天页头（issue #12） */
  sessions: SessionSummary[];
  /** issue #44：会话重置增量（App 重置当前打开会话后自增）：sid 不变但消息区要清空重拉 */
  resetSeq?: number;
}) {
  const { pid: routePid = '', sid } = useParams();
  // 形态 1 由 ProjectLayout 提供上下文；B/S 没有 Provider，返回 null（04 §8 H10）
  const project = useProject();
  const pid = routePid || project?.pid || '';
  const navigate = useNavigate();

  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionMissing, setSessionMissing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [messages, setMessages] = useState<Msg[]>([]);
  const [thinking, setThinking] = useState('');
  const [runs, setRuns] = useState<RunRecord[]>([]);

  const [input, setInput] = useState(() => (sid ? readDraft(sid) : ''));
  // 切换会话时恢复对应草稿（issue #26）：sid 变化 → 重读该会话草稿；新会话（无草稿）置空
  useEffect(() => {
    if (!sid) return;
    setInput(readDraft(sid));
  }, [sid]);
  // 草稿持久化（issue #26）：input 变化时写入 localStorage（sid 隔离），空字符串不写（删除草稿）
  useEffect(() => {
    if (!sid) return;
    if (input) writeDraft(sid, input);
    else clearDraft(sid);
  }, [sid, input]);
  const [streaming, setStreaming] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<{ runId?: string; stopReason?: string; usage?: unknown } | null>(null);

  const [docModal, setDocModal] = useState<{ msgId: string; text: string } | null>(null);
  const [docName, setDocName] = useState('');
  const [docError, setDocError] = useState<string | null>(null);
  const [savingDoc, setSavingDoc] = useState(false);
  const [savedDocs, setSavedDocs] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);
  // 从历史消息分支（issue #28）：正在分支的消息 id → 防重复提交
  const [forkingMsg, setForkingMsg] = useState<string | null>(null);
  // 长会话分页（issue #34）：首屏只取最近 PAGE_SIZE 条；「加载更早」向前追加一页
  const [hasMore, setHasMore] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seenSeqRef = useRef<Set<number>>(new Set());
  const assistantIdRef = useRef<string | null>(null);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const skipLoadRef = useRef<string | null>(null);
  const lastSentRef = useRef('');
  // 「加载更早」（issue #34）：插入旧消息前记录滚动锚点，渲染后恢复，避免视口跳动
  const earlierAnchorRef = useRef<{ el: HTMLElement; offset: number } | null>(null);

  const suggestions = isBS ? SUGGESTIONS_BS : SUGGESTIONS_PROJECT;

  const loadDetail = useCallback(async (id: string) => {
    setSessionLoading(true);
    setLoadError(null);
    setSessionMissing(false);
    setHasMore(false);
    setEarlierError(null);
    try {
      // 长会话分页（issue #34）：首屏只取最近 PAGE_SIZE 条 + page.hasMore 决定是否显示「加载更早」
      const detail = await api.getSessionDetail(id, { limit: PAGE_SIZE });
      setSession({
        sessionId: detail.sessionId,
        status: 'ready',
        title: detail.title,
        projectId: detail.projectId,
      } as SessionInfo);
      setMessages(historyToMsgs(detail.messages));
      setHasMore(Boolean(detail.page?.hasMore));
      setRuns(detail.runs ?? []);
      setLastRun(
        detail.runs.length
          ? {
              runId: detail.runs[detail.runs.length - 1].runId,
              stopReason: detail.runs[detail.runs.length - 1].stopReason ?? undefined,
            }
          : null,
      );
    } catch (e) {
      const err = e as api.ApiError;
      if (err.status === 404) setSessionMissing(true);
      else setLoadError(err.message);
    } finally {
      setSessionLoading(false);
    }
  }, []);

  // 「加载更早消息」（issue #34）：取 seq < 当前最早历史消息 seq 的一页，向前插入顶部。
  // 滚动位置：插入前记录当前顶部消息元素与滚动偏移，渲染后恢复（视口不跳动）。
  // 并发保护：流式追加中的新消息按 seq 归并在底部，不受影响（历史消息 id 为 h_<seq>，天然有序）。
  const loadEarlier = useCallback(async () => {
    const id = session?.sessionId ?? sid;
    if (!id || loadingEarlier || !hasMore) return;
    const firstHistory = messages.find((m) => m.id.startsWith('h_'));
    const beforeSeq = firstHistory ? Number(firstHistory.id.slice(2)) : undefined;
    if (beforeSeq != null && (!Number.isInteger(beforeSeq) || beforeSeq < 1)) return;
    setLoadingEarlier(true);
    setEarlierError(null);
    // 锚点：当前视口顶部第一条消息（加载后它应回到同一位置）
    const listEl = messageListRef.current;
    const anchorEl = listEl?.querySelector<HTMLElement>('.bubble-row');
    if (listEl && anchorEl) {
      const listTop = listEl.getBoundingClientRect().top;
      earlierAnchorRef.current = {
        el: anchorEl,
        offset: anchorEl.getBoundingClientRect().top - listTop,
      };
    }
    try {
      const detail = await api.getSessionDetail(
        id,
        beforeSeq != null ? { limit: PAGE_SIZE, beforeSeq } : { limit: PAGE_SIZE },
      );
      const older = historyToMsgs(detail.messages);
      setHasMore(Boolean(detail.page?.hasMore));
      if (older.length) {
        // 按 seq 去重后插入顶部（并发流式不会写历史消息 id，正常不会撞；防御性处理）
        setMessages((prev) => {
          const known = new Set(prev.map((m) => m.id));
          const fresh = older.filter((m) => !known.has(m.id));
          return [...fresh, ...prev];
        });
      } else {
        setHasMore(false);
      }
    } catch (e) {
      setEarlierError((e as api.ApiError).message);
    } finally {
      setLoadingEarlier(false);
    }
  }, [session, sid, messages, loadingEarlier, hasMore]);

  // 「加载更早」渲染后恢复滚动位置（issue #34）：锚点元素重新对齐到原偏移
  useEffect(() => {
    const anchor = earlierAnchorRef.current;
    const listEl = messageListRef.current;
    if (!anchor || !listEl) return;
    earlierAnchorRef.current = null;
    // 锚点元素仍挂在列表里（历史消息只增不删）→ 按原偏移恢复；被回收则保持现状不跳
    if (listEl.contains(anchor.el)) {
      listEl.scrollTop = anchor.el.offsetTop - anchor.offset;
    }
  }, [messages]);

  useEffect(() => {
    if (!sid) {
      setSession(null);
      setMessages([]);
      setRuns([]);
      setSessionMissing(false);
      setLoadError(null);
      return;
    }
    // 新会话刚建好、URL 只是换了个 sid：别把刚发出的消息重新从后端覆盖一遍
    if (skipLoadRef.current === sid) {
      skipLoadRef.current = null;
      return;
    }
    void loadDetail(sid);
  }, [sid, loadDetail]);

  // issue #44：会话重置（侧栏确认弹窗 → App 调 POST /api/sessions/{sid}/reset 成功）后
  // sid 不变但后端已清空消息与 pi 上下文：同步清空聊天区（消息/runs/分页状态），
  // 避免「重置了但界面没变」的困惑。首挂载（resetSeq=0）跳过，由 loadDetail 负责首拉。
  const resetSeqRef = useRef(resetSeq ?? 0);
  useEffect(() => {
    const seq = resetSeq ?? 0;
    if (seq === resetSeqRef.current) return;
    resetSeqRef.current = seq;
    if (!sid) return;
    setMessages([]);
    setRuns([]);
    setThinking('');
    setHasMore(false);
    setEarlierError(null);
    setLastRun(null);
    // 重新拉一次 detail，确认重置后的空状态（含标题等元信息刷新）
    void loadDetail(sid);
  }, [resetSeq, sid, loadDetail]);

  useEffect(() => {
    const el = messageListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  // 侧栏重命名（issue #12）后列表标题变了：聊天页头跟着更新（不重拉 detail，避免打断流式）
  useEffect(() => {
    if (!sid || !session) return;
    const latest = sessions.find((s) => s.sessionId === sid);
    if (latest && latest.title && latest.title !== session.title) {
      setSession((prev) => (prev ? { ...prev, title: latest.title } : prev));
    }
  }, [sessions, sid, session]);

  const ensureAssistant = useCallback((): string => {
    if (assistantIdRef.current) return assistantIdRef.current;
    const id = `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    assistantIdRef.current = id;
    setMessages((prev) => [...prev, { id, role: 'assistant', text: '', at: Date.now(), streaming: true }]);
    return id;
  }, []);

  const handleEvent = useCallback(
    (event: string, data: ChatEvent) => {
      if (typeof data.seq === 'number') {
        if (seenSeqRef.current.has(data.seq)) return;
        seenSeqRef.current.add(data.seq);
      }

      switch (event) {
        case 'session_ready': {
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  model: (data.model as SessionInfo['model']) ?? prev.model,
                  skills: (data.skills as SessionInfo['skills']) ?? prev.skills,
                  mcpServers: (data.mcpServers as SessionInfo['mcpServers']) ?? prev.mcpServers,
                }
              : prev,
          );
          break;
        }
        case 'run_started': {
          setLastRun({ runId: String(data.runId ?? '') });
          break;
        }
        case 'text_delta': {
          const id = ensureAssistant();
          const delta = String(data.delta ?? '');
          setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, text: m.text + delta } : m)));
          break;
        }
        case 'thinking_delta': {
          setThinking((prev) => prev + String(data.delta ?? ''));
          break;
        }
        case 'final_answer': {
          const id = ensureAssistant();
          setMessages((prev) =>
            prev.map((m) => (m.id === id ? { ...m, text: String(data.text ?? m.text), streaming: false } : m)),
          );
          setLastRun((prev) => ({
            runId: prev?.runId,
            stopReason: data.stopReason ? String(data.stopReason) : prev?.stopReason,
            usage: data.usage ?? prev?.usage,
          }));
          break;
        }
        case 'run_error': {
          const code = String(data.code ?? 'RUN_ERROR');
          setRunError(`${String(data.message ?? '未知错误')}（${errorHint(code)}）`);
          break;
        }
        case 'done': {
          setLastRun((prev) => ({
            runId: prev?.runId,
            stopReason: String(data.stopReason ?? prev?.stopReason ?? 'stop'),
            usage: prev?.usage,
          }));
          setStreaming(false);
          abortRef.current = null;
          assistantIdRef.current = null;
          setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
          break;
        }
        default:
          // skill_invoked / mcp_call_* 等事件照旧从 SSE 流过，界面不再渲染（04 D-11）
          break;
      }
    },
    [ensureAssistant],
  );

  const send = useCallback(
    async (raw?: string) => {
      const text = (raw ?? input).trim();
      if (!text || streaming || !canRequest) return;

      // 打开已有会话时可能还没拉完 detail：直接按 URL 的 sid 发，别误建新会话
      let sessionId = session?.sessionId ?? sid ?? null;
      if (!sessionId) {
        try {
          // 形态 1 用当前项目；B/S 不传 projectId，由后端落默认项目（04 §2.2）
          const created = isBS ? await api.createSession({}) : await api.createSession({ projectId: pid });
          setSession(created);
          skipLoadRef.current = created.sessionId;
          sessionId = created.sessionId;
          navigate(
            isBS ? `/chat/${created.sessionId}` : `/projects/${pid}/chat/${created.sessionId}`,
            { replace: true },
          );
          void onSessionsChanged();
        } catch (e) {
          setRunError(`会话创建失败：${(e as Error).message}`);
          return;
        }
      }

      lastSentRef.current = text;
      setRunError(null);
      setThinking('');
      setInput('');
      setStreaming(true);
      assistantIdRef.current = null;
      seenSeqRef.current = new Set();
      setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', text, at: Date.now() }]);

      const controller = new AbortController();
      abortRef.current = controller;
      const requestId = `r_${Date.now().toString(36)}`;

      try {
        await api.streamChat(
          { sessionId, message: text, requestId },
          { onEvent: handleEvent },
          controller.signal,
        );
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          const err = e as api.ApiError;
          setRunError(`${err.message}（${errorHint(err.code ?? '')}）`);
        }
      } finally {
        setStreaming(false);
        abortRef.current = null;
        setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
        void onSessionsChanged();
      }
    },
    [
      input,
      streaming,
      canRequest,
      session,
      sid,
      pid,
      isBS,
      navigate,
      handleEvent,
      onSessionsChanged,
    ],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
  }, []);

  // 导出 Markdown（issue #13）：消息一律以库为准（GET /messages，已排序已脱敏），
  // 不用内存态——流式中的半截消息与未落库内容不应进导出文件；空会话导出可用不报错。
  const exportMarkdown = useCallback(async () => {
    const sessionId = session?.sessionId ?? sid;
    if (!sessionId || exporting) return;
    setExporting(true);
    try {
      const { messages } = await api.getSessionMessages(sessionId);
      const title = session?.title || '新会话';
      const md = sessionMarkdown(title, messages, { sessionId });
      const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = exportFileName(title);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setRunError(`导出失败：${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  }, [session, sid, exporting]);

  // 从这条消息分支新会话（issue #28）：复制 seq <= 该消息 seq 的消息到新会话并跳转。
  // 只支持已落库的历史消息（id 形如 h_<seq>）——流式中的半截消息没有 seq、也不该进分支。
  const forkFrom = useCallback(
    async (m: Msg) => {
      const sessionId = session?.sessionId ?? sid;
      if (!sessionId || !m.id.startsWith('h_') || forkingMsg) return;
      const upToSeq = Number(m.id.slice(2));
      if (!Number.isInteger(upToSeq) || upToSeq <= 0) return;
      setForkingMsg(m.id);
      try {
        const created = await api.forkSession(sessionId, upToSeq);
        skipLoadRef.current = created.sessionId;
        void onSessionsChanged();
        navigate(isBS ? `/chat/${created.sessionId}` : `/projects/${pid}/chat/${created.sessionId}`);
      } catch (e) {
        setRunError(`分支失败：${(e as Error).message}`);
      } finally {
        setForkingMsg(null);
      }
    },
    [session, sid, forkingMsg, navigate, isBS, pid, onSessionsChanged],
  );

  const openSaveDoc = (m: Msg) => {
    setDocModal({ msgId: m.id, text: m.text });
    setDocName(`${(session?.title || '新文档').replace(/[\\/:*?"<>|]/g, '-')}-${fileStamp()}.md`);
    setDocError(null);
  };

  const saveDoc = async () => {
    if (!docModal) return;
    const name = docFileName(docName);
    if (!name) {
      setDocError(DOC_NAME_ERROR);
      return;
    }
    setSavingDoc(true);
    setDocError(null);
    try {
      await api.createDoc(pid, { name, content: docModal.text });
      setSavedDocs((prev) => ({ ...prev, [docModal.msgId]: name }));
      setDocModal(null);
    } catch (e) {
      setDocError((e as Error).message);
    } finally {
      setSavingDoc(false);
    }
  };

  if (sessionMissing) {
    return (
      <div className="page">
        <Empty>
          <div className="empty-title">会话不存在</div>
          <div className="muted small">它可能已被删除，或不属于当前用户。</div>
          <Link className="btn btn-primary" to={isBS ? '/chat' : `/projects/${pid}/chat`}>
            {isBS ? '返回会话' : '返回项目'}
          </Link>
        </Empty>
      </div>
    );
  }

  return (
    <div className="page chat-page">
      {loadError ? (
        <Notice tone="error" title="会话加载失败">
          {loadError}
          <button type="button" className="btn btn-ghost tiny" onClick={() => sid && void loadDetail(sid)}>
            重试
          </button>
        </Notice>
      ) : null}

      <div className="agent-shell">
        <section className="messages-card">
          <div className="panel-head">
            <span className="ellipsis">{session?.title || '新会话'}</span>
            <span className="panel-head-actions">
              {session ? (
                <button
                  type="button"
                  className="btn btn-link"
                  title="导出为 Markdown"
                  disabled={exporting || streaming}
                  onClick={() => void exportMarkdown()}
                >
                  {exporting ? '导出中…' : '导出 Markdown'}
                </button>
              ) : null}
              {lastRun?.stopReason ? (
                <span className="muted small ellipsis">上一轮 {stopReasonText(lastRun.stopReason)}</span>
              ) : null}
            </span>
          </div>

          <div className="messages" ref={messageListRef}>
            {hasMore && !sessionLoading ? (
              <div className="load-earlier">
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={loadingEarlier || streaming}
                  onClick={() => void loadEarlier()}
                >
                  {loadingEarlier ? '加载中…' : '加载更早消息'}
                </button>
                {earlierError ? <span className="muted small">加载失败：{earlierError}</span> : null}
              </div>
            ) : null}
            {sessionLoading ? (
              <>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="bubble-row">
                    <div className="bubble skeleton" style={{ height: 68, width: i % 2 ? '48%' : '64%' }} />
                  </div>
                ))}
              </>
            ) : null}

            {!sessionLoading && messages.length === 0 && !thinking ? (
              <Empty>
                <div className="empty-title">开始第一轮对话</div>
                <div className="muted small">选择一个问题开始，或在下方输入。</div>
                <div className="suggest-grid">
                  {suggestions.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      className="suggest"
                      onClick={() => void send(s.text)}
                      disabled={streaming || !canRequest}
                    >
                      <span className="suggest-label">{s.label}</span>
                      <span className="suggest-text mono">{s.text}</span>
                    </button>
                  ))}
                </div>
              </Empty>
            ) : null}

            {messages.map((m) => (
              <div key={m.id} className={`bubble-row ${m.role}`}>
                {m.role === 'assistant' ? <span className="avatar">π</span> : null}
                <div className="bubble">
                  <div className="bubble-meta">
                    <span className="who">{m.role === 'user' ? '我' : 'Pi'}</span>
                    <span className="muted small">{timeStr(m.at)}</span>
                    {m.streaming ? <Badge tone="info">输出中</Badge> : null}
                  </div>
                  <div className="bubble-text">
                    {m.role === 'assistant' ? (
                      <>
                        {m.text ? <Markdown text={m.text} /> : null}
                        {m.streaming ? <span className="cursor">▍</span> : null}
                      </>
                    ) : (
                      m.text
                    )}
                  </div>
                  {m.role === 'assistant' && !m.streaming && m.text ? (
                    <div className="bubble-actions">
                      <button
                        type="button"
                        className="btn btn-link"
                        onClick={() => void navigator.clipboard?.writeText(m.text)}
                      >
                        复制
                      </button>
                      {m.id.startsWith('h_') && sid ? (
                        <button
                          type="button"
                          className="btn btn-link"
                          title="从这条消息开始分支一个新会话（复制之前的消息，不含这条之后的内容）"
                          disabled={Boolean(forkingMsg)}
                          onClick={() => void forkFrom(m)}
                        >
                          {forkingMsg === m.id ? '分支中…' : '从此分支'}
                        </button>
                      ) : null}
                      {isBS ? null : savedDocs[m.id] ? (
                        <Link
                          className="btn btn-link"
                          to={`/projects/${pid}/docs/${encodeURIComponent(savedDocs[m.id])}`}
                        >
                          已存为文档 · 打开
                        </Link>
                      ) : (
                        <button type="button" className="btn btn-link" onClick={() => openSaveDoc(m)}>
                          存为文档
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
                {m.role === 'user' ? <span className="avatar me">我</span> : null}
              </div>
            ))}

            {thinking ? (
              <details className="thinking">
                <summary>思考过程（{thinking.length} 字符）</summary>
                <pre>{thinking}</pre>
              </details>
            ) : null}

            {runError ? (
              <div className="bubble-error">
                消息发送失败：{runError}
                <button
                  type="button"
                  className="btn btn-link"
                  disabled={streaming}
                  onClick={() => void send(lastSentRef.current)}
                >
                  重试
                </button>
              </div>
            ) : null}
          </div>

          <div className="composer">
            <div className="composer-box">
              <textarea
                className="composer-input"
                placeholder={canRequest ? '输入问题，Enter 发送 / Shift+Enter 换行' : '需要先带身份进入（见顶部提示）'}
                value={input}
                rows={2}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    if (e.nativeEvent.isComposing) return; // 中文输入法选词
                    e.preventDefault();
                    void send();
                  }
                }}
                disabled={streaming || !canRequest}
              />
              <div className="composer-actions">
                <span className="composer-hint">Enter 发送 · Shift+Enter 换行</span>
                {streaming ? (
                  <button type="button" className="btn btn-danger" onClick={stop}>
                    <StopIcon /> 停止
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void send()}
                    disabled={!input.trim() || !canRequest}
                  >
                    <SendIcon /> 发送
                  </button>
                )}
              </div>
            </div>
            <div className="composer-foot muted small">
              {session
                ? `共 ${Math.max(runs.length, Math.ceil(messages.length / 2))} 轮记录；当前 ${
                    streaming ? '流式接收中' : '空闲'
                  }`
                : '发送后自动创建会话'}
            </div>
          </div>
        </section>
      </div>

      <Modal
        open={Boolean(docModal)}
        title="存为文档"
        onClose={() => setDocModal(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDocModal(null)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" disabled={savingDoc} onClick={() => void saveDoc()}>
              {savingDoc ? '保存中…' : '保存'}
            </button>
          </>
        }
      >
        <Field label="文档名" hint="自动补 .md，保存在项目 docs/ 下" error={docError}>
          <input className="input mono" value={docName} onChange={(e) => setDocName(e.target.value)} />
        </Field>
      </Modal>
    </div>
  );
}
