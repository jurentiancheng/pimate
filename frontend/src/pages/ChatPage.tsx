import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import * as api from '../api';
import { Badge, Empty, Field, Modal, Notice, Spinner } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { SendIcon, StopIcon } from '../components/icons';
import { DOC_NAME_ERROR, docFileName, errorHint, fileStamp, pretty, stopReasonText, timeStr, truncate } from '../format';
import { useProject } from '../components/ProjectLayout';
import type { ChatEvent, RunRecord, SessionInfo, TraceEntry } from '../types';

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  streaming?: boolean;
}

interface RawEvent {
  seq: number;
  event: string;
  data: ChatEvent;
}

const SUGGESTIONS = [
  { label: '总结文档', text: '总结当前项目文档的要点' },
  { label: '起草方案', text: '帮我起草一份项目方案' },
  { label: '看文件', text: '列出这个项目的文件' },
];

/** 历史 run 的事件 → 与实时轨迹同一套渲染结构 */
function runToTrace(run: RunRecord | undefined): TraceEntry[] {
  if (!run) return [];
  const out: TraceEntry[] = [];
  for (const e of run.events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    const at = Date.parse(e.at) || Date.now();
    if (e.type === 'skill') {
      out.push({
        kind: 'skill',
        key: `s_${run.runId}_${e.seq}`,
        at,
        name: String(e.name ?? '技能'),
        description: p.description ? String(p.description) : undefined,
        via: p.via ? String(p.via) : undefined,
      });
    } else if (e.type === 'mcp_call') {
      const [server, tool] = String(e.name ?? '?').split('.');
      out.push({
        kind: 'mcp',
        key: `m_${run.runId}_${e.seq}`,
        at,
        callId: String(p.callId ?? ''),
        server: server ?? '?',
        tool: tool ?? '?',
        args: p.args ?? undefined,
        outputText: p.output ? String(p.output) : undefined,
        isError: e.status === 'error',
        durationMs: e.durationMs ?? undefined,
        status: e.status === 'error' ? 'error' : e.status === 'running' ? 'running' : 'ok',
      });
    } else if (e.type === 'agent_call') {
      out.push({
        kind: 'agent',
        key: `a_${run.runId}_${e.seq}`,
        at,
        provider: String((p.model as any)?.provider ?? run.model.provider ?? '?'),
        model: String((p.model as any)?.id ?? run.model.id ?? '?'),
        input: Number((p.usage as any)?.input ?? run.usage.input ?? 0),
        output: Number((p.usage as any)?.output ?? run.usage.output ?? 0),
        durationMs: e.durationMs ?? undefined,
        stopReason: p.stopReason ? String(p.stopReason) : undefined,
      });
    }
  }
  return out;
}

/** 会话页（docs/design/04_ui_ux_design.md §2.2）：消息 + 轨迹两栏；会话列表在侧栏，会话必须挂在项目下 */
export default function ChatPage() {
  const { pid = '', sid } = useParams();
  const navigate = useNavigate();
  const { canRequest, reloadSessions } = useProject();

  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionMissing, setSessionMissing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [messages, setMessages] = useState<Msg[]>([]);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [rawEvents, setRawEvents] = useState<RawEvent[]>([]);
  const [thinking, setThinking] = useState('');
  const [traceOpen, setTraceOpen] = useState(false);
  const [runs, setRuns] = useState<RunRecord[]>([]);

  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<{ runId?: string; stopReason?: string; usage?: unknown } | null>(null);

  const [docModal, setDocModal] = useState<{ msgId: string; text: string } | null>(null);
  const [docName, setDocName] = useState('');
  const [docError, setDocError] = useState<string | null>(null);
  const [savingDoc, setSavingDoc] = useState(false);
  const [savedDocs, setSavedDocs] = useState<Record<string, string>>({});

  const abortRef = useRef<AbortController | null>(null);
  const seenSeqRef = useRef<Set<number>>(new Set());
  const assistantIdRef = useRef<string | null>(null);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const skipLoadRef = useRef<string | null>(null);
  const lastSentRef = useRef('');

  const loadDetail = useCallback(async (id: string) => {
    setSessionLoading(true);
    setLoadError(null);
    setSessionMissing(false);
    try {
      const detail = await api.getSessionDetail(id);
      setSession({
        sessionId: detail.sessionId,
        status: 'ready',
        title: detail.title,
        projectId: detail.projectId,
      } as SessionInfo);
      setMessages(
        detail.messages.map((m) => ({
          id: `h_${m.seq}`,
          role: m.role,
          text: m.content,
          at: Date.parse(m.at) || Date.now(),
        })),
      );
      setRuns(detail.runs ?? []);
      setTrace(runToTrace(detail.runs[detail.runs.length - 1]));
      setRawEvents([]);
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

  useEffect(() => {
    if (!sid) {
      setSession(null);
      setMessages([]);
      setTrace([]);
      setRuns([]);
      setRawEvents([]);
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

  useEffect(() => {
    const el = messageListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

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
      setRawEvents((prev) => [...prev, { seq: Number(data.seq ?? -1), event, data }]);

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
        case 'skill_invoked': {
          const skill = (data.skill ?? {}) as { name?: string; description?: string };
          setTrace((prev) => [
            ...prev,
            {
              kind: 'skill',
              key: `skill_${data.seq}_${skill.name ?? ''}`,
              at: Date.now(),
              name: String(skill.name ?? '未知技能'),
              description: skill.description,
              via: data.via ? String(data.via) : undefined,
              callId: data.callId ? String(data.callId) : undefined,
            },
          ]);
          break;
        }
        case 'mcp_call_started': {
          const callId = String(data.callId ?? `call_${data.seq}`);
          setTrace((prev) => [
            ...prev,
            {
              kind: 'mcp',
              key: callId,
              at: Date.now(),
              callId,
              server: String(data.server ?? '?'),
              tool: String(data.tool ?? '?'),
              fullName: data.fullName ? String(data.fullName) : undefined,
              args: data.args,
              status: 'running',
            },
          ]);
          break;
        }
        case 'mcp_call_finished': {
          const callId = String(data.callId ?? '');
          const isError = Boolean(data.isError);
          setTrace((prev) => {
            const idx = prev.findIndex((t) => t.kind === 'mcp' && t.callId === callId);
            const patch = {
              isError,
              durationMs: typeof data.durationMs === 'number' ? data.durationMs : undefined,
              outputText: data.outputText ? String(data.outputText) : undefined,
              structuredContent: data.structuredContent,
              status: (isError ? 'error' : 'ok') as 'error' | 'ok',
            };
            if (idx >= 0) {
              return prev.map((t, i) => (i === idx && t.kind === 'mcp' ? { ...t, ...patch } : t));
            }
            return [
              ...prev,
              {
                kind: 'mcp',
                key: callId || `call_${data.seq}`,
                at: Date.now(),
                callId,
                server: String(data.server ?? '?'),
                tool: String(data.tool ?? '?'),
                ...patch,
              },
            ];
          });
          break;
        }
        case 'final_answer': {
          const id = ensureAssistant();
          setMessages((prev) =>
            prev.map((m) => (m.id === id ? { ...m, text: String(data.text ?? m.text), streaming: false } : m)),
          );
          const usage = (data.usage ?? {}) as { input?: number; output?: number };
          setTrace((prev) => [
            ...prev,
            {
              kind: 'agent',
              key: `agent_${data.seq}`,
              at: Date.now(),
              provider: session?.model?.provider ?? '?',
              model: session?.model?.id ?? '?',
              input: Number(usage.input ?? 0),
              output: Number(usage.output ?? 0),
              stopReason: data.stopReason ? String(data.stopReason) : undefined,
            },
          ]);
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
          break;
      }
    },
    [ensureAssistant, session],
  );

  const send = useCallback(
    async (raw?: string) => {
      const text = (raw ?? input).trim();
      if (!text || streaming || !canRequest) return;

      // 打开已有会话时可能还没拉完 detail：直接按 URL 的 sid 发，别误建新会话
      let sessionId = session?.sessionId ?? sid ?? null;
      if (!sessionId) {
        try {
          const created = await api.createSession({ projectId: pid });
          setSession(created);
          skipLoadRef.current = created.sessionId;
          sessionId = created.sessionId;
          navigate(`/projects/${pid}/chat/${created.sessionId}`, { replace: true });
          void reloadSessions();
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
      setTrace([]);
      setRawEvents([]);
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
        void reloadSessions();
      }
    },
    [input, streaming, canRequest, session, sid, pid, navigate, handleEvent, reloadSessions],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
  }, []);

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

  const skillsCount = session?.skills?.length ?? 0;
  const mcpOnline = (session?.mcpServers ?? []).filter((s) => s.state === 'connected').length;

  if (sessionMissing) {
    return (
      <div className="page">
        <Empty>
          <div className="empty-title">会话不存在</div>
          <div className="muted small">它可能已被删除，或不属于当前用户。</div>
          <Link className="btn btn-primary" to={`/projects/${pid}/chat`}>
            返回项目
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

      <div className={`agent-shell ${traceOpen ? 'trace-open' : 'trace-closed'}`}>
        <section className="messages-card">
          <div className="panel-head">
            <span className="ellipsis">{session?.title || '新会话'}</span>
            <span className="muted small mono ellipsis">
              {session?.sessionId ?? '未开始'} · {skillsCount} 技能 · MCP {mcpOnline}
              {lastRun?.stopReason ? ` · 上一轮 ${stopReasonText(lastRun.stopReason)}` : ''}
            </span>
          </div>

          <div className="messages" ref={messageListRef}>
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
                  {SUGGESTIONS.map((s) => (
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
                      {savedDocs[m.id] ? (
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

        <aside className={`trace-card ${traceOpen ? '' : 'is-collapsed'}`}>
          <button type="button" className="trace-toggle" onClick={() => setTraceOpen((v) => !v)}>
            <span className="trace-toggle-ico">{traceOpen ? '›' : '‹'}</span>
            <span className="trace-toggle-label">{traceOpen ? '收起轨迹' : '调用轨迹'}</span>
            <span className="muted small">{trace.length} 条</span>
          </button>

          {traceOpen ? (
            <>
              <div className="trace-list">
                {trace.length === 0 ? <Empty>本轮还没有技能 / MCP / 模型调用记录。</Empty> : null}
                {trace.map((t) => renderTrace(t))}
              </div>
              <details className="raw-events">
                <summary>原始事件流（{rawEvents.length} 帧）</summary>
                <div className="raw-list">
                  {rawEvents.map((r, i) => (
                    <div key={`${r.seq}-${i}`} className="raw-row">
                      <span className="raw-seq">#{r.seq}</span>
                      <span className={`raw-event ev-${r.event}`}>{r.event}</span>
                      <span className="raw-data" title={pretty(r.data)}>
                        {truncate(JSON.stringify(r.data), 160)}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            </>
          ) : null}
        </aside>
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

function renderTrace(t: TraceEntry) {
  if (t.kind === 'skill') {
    return (
      <div key={t.key} className="trace-item skill">
        <div className="trace-head">
          <Badge tone="info">技能</Badge>
          <span className="mono">{t.name}</span>
          <span className="muted small">{timeStr(t.at)}</span>
        </div>
        {t.description ? <div className="trace-desc">{t.description}</div> : null}
        {t.via ? (
          <div className="muted small">
            触发方式：{t.via === 'command' ? '显式 /skill 调用' : '模型读取 SKILL.md'}
          </div>
        ) : null}
      </div>
    );
  }
  if (t.kind === 'agent') {
    return (
      <div key={t.key} className="trace-item agent">
        <div className="trace-head">
          <Badge tone="ok">模型</Badge>
          <span className="mono ellipsis" title={`${t.provider}/${t.model}`}>
            {t.provider}/{t.model}
          </span>
          <span className="muted small">{timeStr(t.at)}</span>
          {typeof t.durationMs === 'number' ? <span className="muted small">{t.durationMs}ms</span> : null}
        </div>
        <div className="muted small">
          tokens 入 {t.input} / 出 {t.output}
          {t.stopReason ? ` · ${t.stopReason}` : ''}
        </div>
      </div>
    );
  }
  return (
    <div key={t.key} className={`trace-item mcp ${t.status}`}>
      <div className="trace-head">
        <Badge tone={t.status === 'error' ? 'error' : t.status === 'running' ? 'warn' : 'ok'}>MCP</Badge>
        <span className="mono">
          {t.server}.{t.tool}
        </span>
        <span className="muted small">{timeStr(t.at)}</span>
        {t.status === 'running' ? <Spinner /> : null}
        {typeof t.durationMs === 'number' ? <span className="muted small">{t.durationMs}ms</span> : null}
      </div>
      {t.fullName ? <div className="muted small mono">{t.fullName}</div> : null}
      {t.args !== undefined ? (
        <details className="trace-detail">
          <summary>入参</summary>
          <pre>{pretty(t.args)}</pre>
        </details>
      ) : null}
      {t.outputText ? (
        <details className="trace-detail" open={Boolean(t.isError)}>
          <summary>{t.isError ? '错误输出' : '返回结果'}</summary>
          <pre className={t.isError ? 'err' : ''}>{truncate(t.outputText, 1200)}</pre>
        </details>
      ) : null}
      {t.structuredContent ? (
        <details className="trace-detail">
          <summary>structuredContent</summary>
          <pre>{truncate(pretty(t.structuredContent), 1200)}</pre>
        </details>
      ) : null}
    </div>
  );
}
