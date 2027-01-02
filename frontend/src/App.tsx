import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useMatch, useNavigate, useParams } from 'react-router-dom';
import * as api from './api';
import * as identity from './identity';
import { Field, Modal, Notice } from './components/ui';
import Sidebar from './components/Sidebar';
import ProjectLayout from './components/ProjectLayout';
import OnboardingModal from './components/OnboardingModal';
import ChatPage from './pages/ChatPage';
import DocsPage from './pages/DocsPage';
import FilesPage from './pages/FilesPage';
import NotFoundPage from './pages/NotFoundPage';
import ProjectsPage from './pages/ProjectsPage';
import SettingsPage from './pages/SettingsPage';
import { useMediaQuery } from './useMediaQuery';
import { useDebounced } from './useDebounced';
import { useFlash } from './useFlash';
import { confirmLeave } from './leaveGuard';
import { FLASH_OK_MS, operationErrorText } from './format';
import type { Health, ProjectItem, SessionSummary, SidecarState } from './types';

const COLLAPSE_KEY = 'murre.sidebarCollapsed';
const LAST_PROJECT_KEY = 'murre.lastProjectId';

function SwitchUserModal({ currentUid, onClose }: { currentUid: string | null; onClose: () => void }) {
  const [value, setValue] = useState('');
  const uid = identity.normalizeUid(value);
  const error = value.trim() && !uid ? '需小写字母或数字开头，只用 a-z0-9._@-，最长 64 位' : null;
  return (
    <Modal
      open
      title="切换用户"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!uid}
            onClick={() => uid && window.open(`/?uid=${uid}`, '_blank', 'noopener')}
          >
            在新标签页打开
          </button>
        </>
      }
    >
      <p className="muted small">
        每个标签页独立身份（存在本标签页的 sessionStorage）。在新标签页打开以下链接即可切换。
        {currentUid ? ` 当前：${currentUid}` : ''}
      </p>
      <Field label="新用户标识" error={error}>
        <input
          className="input mono"
          value={value}
          placeholder="新用户标识（如 bob）"
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
    </Modal>
  );
}

/** B/S 下旧路径 /projects/:pid/chat/:sid → /chat/:sid（保留会话） */
function RedirectChatWithSid() {
  const { sid } = useParams();
  return <Navigate to={sid ? `/chat/${sid}` : '/chat'} replace />;
}

/**
 * 工作台壳（docs/design/04_ui_ux_design.md §1）：
 * 形态 1（auth.mode=local）看得到项目 / 文档 / 文件；B/S（gateway）只有会话与设置。
 * isBS 只在这里算一次，经 props 下传（04 §8 H9）。
 */
export default function App() {
  const navigate = useNavigate();
  const location = useLocation();
  /** Electron 壳注入的桥；B/S / 浏览器预览下不存在（04 H22：每个能力都要判空） */
  const murre = window.murre;
  const ws = murre?.workspace ?? 'default';
  const onboardingKey = `murre.onboarding.done.${ws}`;
  const pidFromUrl = useMatch('/projects/:pid/*')?.params.pid ?? null;
  // 两个 useMatch 都无条件调用：写在同一行里用 ?? 短路会让 hook 数量随路由变化（React 会炸）
  const projectChatMatch = useMatch('/projects/:pid/chat/:sid');
  const bsChatMatch = useMatch('/chat/:sid');
  const activeSid = projectChatMatch?.params.sid ?? bsChatMatch?.params.sid ?? null;

  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [uid] = useState<string | null>(() => identity.currentUid());
  const [uidIssue] = useState<string | null>(() => identity.uidRejection());

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sideError, setSideError] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  // 迭代 11（design/11 §2）：local 侧栏手风琴 + 项目行 `＋` + 选目录
  const [expandedPid, setExpandedPid] = useState<string | null>(null);
  const [creatingSessionFor, setCreatingSessionFor] = useState<string | null>(null);
  const [newSessionErrorFor, setNewSessionErrorFor] = useState<{ pid: string; error: string } | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [deletingSession, setDeletingSession] = useState<SessionSummary | null>(null);
  // issue #44：会话重置确认（侧栏行操作 + 确认弹窗，复用删除会话的 Modal 模式）
  const [resettingSession, setResettingSession] = useState<SessionSummary | null>(null);
  // issue #44：重置当前打开会话后自增，通知 ChatPage 清空消息区（增量触发，sid 不变）
  const [sessionResetSeq, setSessionResetSeq] = useState(0);
  // issue #21：项目归档——「显示已归档」切换（侧栏与项目页各自一份，互不影响）与归档错误提示
  const [showArchivedProjects, setShowArchivedProjects] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  // 侧栏会话搜索（issue #15）：防抖 250ms 后带 q 重新拉全量；清空恢复全部
  const [sessionQuery, setSessionQuery] = useState('');
  const debouncedSessionQuery = useDebounced(sessionQuery, 250);
  // 操作结果即时反馈（issue #27）：全局一次性成功提示（横幅区，自动消失 + 可手动关闭）
  const { flash: opFlash, show: showOpFlash, dismiss: dismissOpFlash } = useFlash(FLASH_OK_MS);
  const [lastProjectId, setLastProjectId] = useState<string | null>(() =>
    localStorage.getItem(LAST_PROJECT_KEY),
  );

  const [switchOpen, setSwitchOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1');
  const narrow = useMediaQuery('(max-width: 767px)');

  // 壳层 sidecar 状态（04 §1.3-0）与首启引导（04 §2.7）
  const [sidecarState, setSidecarState] = useState<SidecarState | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [restarted, setRestarted] = useState(false);
  const [onboardOpen, setOnboardOpen] = useState(false);
  const onboardTried = useRef(false);

  const loadHealth = useCallback(async () => {
    try {
      setHealth(await api.getHealth());
      setHealthError(null);
    } catch (e) {
      setHealth(null);
      setHealthError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    const timer = window.setInterval(() => void loadHealth(), 10_000);
    return () => window.clearInterval(timer);
  }, [loadHealth]);

  // 401 出现即横幅、下一次成功请求清除；403（写权限）由用户关掉
  useEffect(
    () =>
      api.onResponse((status) => {
        if (status === 401) setUnauthorized(true);
        else if (status >= 200 && status < 300) setUnauthorized(false);
        if (status === 403) setForbidden(true);
      }),
    [],
  );

  // 壳层 sidecar 状态（04 §1.3-0）：B/S / 浏览器没有 window.murre，不订阅
  useEffect(() => {
    if (!murre?.onSidecarState) return undefined;
    return murre.onSidecarState((s) => {
      setSidecarState(s);
      if (s.state === 'restarting') setRestarted(false);
      if (s.state === 'ready') {
        setRetrying(false);
        setRestarted(true);
        window.setTimeout(() => setRestarted(false), 3000);
        void loadHealth();
      }
    });
  }, [murre, loadHealth]);

  // 首启引导（04 §2.7 / D-23）：只在落地页、每个会话只试一次，关窗不写标记
  const isLanding = location.pathname === '/projects' || location.pathname === '/chat';
  useEffect(() => {
    if (!health || onboardTried.current || !isLanding) return;
    const needsModel =
      health.auth?.mode === 'local' && (health.model?.mockEndpoint === true || health.model?.source === 'default');
    if (!needsModel || localStorage.getItem(onboardingKey)) return;
    onboardTried.current = true;
    setOnboardOpen(true);
  }, [health, isLanding, onboardingKey]);

  const authMode = health?.auth?.mode;
  /** 形态 1 = local；B/S = gateway（04 D-7）。health 未到时按形态 1 渲染，拿到后按分支收敛路由。 */
  const isBS = authMode === 'gateway';
  /** 无 uid / 非法 uid / 身份模式未知时不发带身份的业务请求（04 §5） */
  const canRequest = !uidIssue && Boolean(authMode) && (authMode === 'local' || Boolean(uid));

  const loadProjects = useCallback(async () => {
    setProjectsLoading(true);
    try {
      setProjects(await api.listProjects());
      setProjectsError(null);
    } catch (e) {
      setProjects([]);
      setProjectsError((e as Error).message);
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  // B/S 不拉项目清单（04 §8 H13 不预建默认项目）
  useEffect(() => {
    if (!canRequest || isBS) {
      setProjects([]);
      return;
    }
    void loadProjects();
  }, [canRequest, isBS, loadProjects]);

  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
    [projects],
  );

  // lastProjectId 失效就丢弃（04 §8 H11-②）
  useEffect(() => {
    if (projectsLoading || projectsError || !lastProjectId) return;
    if (!projects.some((p) => p.id === lastProjectId)) {
      localStorage.removeItem(LAST_PROJECT_KEY);
      setLastProjectId(null);
    }
  }, [projects, projectsLoading, projectsError, lastProjectId]);

  useEffect(() => {
    if (!pidFromUrl) return;
    localStorage.setItem(LAST_PROJECT_KEY, pidFromUrl);
    setLastProjectId(pidFromUrl);
  }, [pidFromUrl]);

  /** 侧栏下拉与「+ 新会话」共用的当前项目：URL → 上次选中（仍在清单内）→ 第一项 */
  const effectivePid = isBS
    ? null
    : pidFromUrl ??
      (lastProjectId && sortedProjects.some((p) => p.id === lastProjectId) ? lastProjectId : null) ??
      sortedProjects[0]?.id ??
      null;

  /** issue #15：搜索态下没有可打开的会话（搜索结果被删后列表会刷新），删除确认取当前列表 */
  const findSession = (sid: string) => sessions.find((s) => s.sessionId === sid) ?? null;

  const loadSessions = useCallback(async () => {
    if (!canRequest) return;
    setSessionsLoading(true);
    try {
      // 迭代 11 H23：local 也取全量（侧栏按 projectId 分组）；B/S 本来就取全量。
      // issue #15：带搜索词时后端按标题 + 消息全文过滤（大小写不敏感）；清空词恢复全部
      const res = await api.listSessions(null, debouncedSessionQuery || null);
      setSessions(res.items ?? []);
    } catch {
      setSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, [canRequest, debouncedSessionQuery]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  // 手风琴默认展开当前项目；当前项目变化时跟随（design/11 H25）
  useEffect(() => {
    setExpandedPid(effectivePid);
  }, [effectivePid]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      return next;
    });
  };

  const openSession = (sid: string, pid?: string) => {
    if (isBS) navigate(`/chat/${sid}`);
    else {
      const target = pid ?? sessions.find((s) => s.sessionId === sid)?.projectId ?? effectivePid;
      if (target) navigate(`/projects/${target}/chat/${sid}`);
    }
  };

  const newSession = async () => {
    if (creatingSession || !canRequest) return;
    // 先走当前页未保存确认，取消则不发请求（04 §8 H11-①）
    if (!confirmLeave()) return;
    setCreatingSession(true);
    setSideError(null);
    try {
      const target = isBS ? null : effectivePid;
      const created = await api.createSession(target ? { projectId: target } : {});
      await loadSessions();
      const targetPid = created.projectId ?? target;
      if (isBS || !targetPid) navigate(`/chat/${created.sessionId}`);
      else navigate(`/projects/${targetPid}/chat/${created.sessionId}`);
    } catch (e) {
      setSideError((e as Error).message);
    } finally {
      setCreatingSession(false);
    }
  };

  /** 迭代 11 D-34：项目行 `＋` = 在该项目下新建会话（先走未保存确认，取消则不发请求） */
  const addSession = async (pid: string) => {
    if (creatingSessionFor || !canRequest) return;
    if (!confirmLeave()) return;
    setCreatingSessionFor(pid);
    setNewSessionErrorFor(null);
    try {
      const created = await api.createSession({ projectId: pid });
      await loadSessions();
      setExpandedPid(pid);
      navigate(`/projects/${created.projectId ?? pid}/chat/${created.sessionId}`);
    } catch (e) {
      setNewSessionErrorFor({ pid, error: (e as Error).message });
    } finally {
      setCreatingSessionFor(null);
    }
  };

  /** 迭代 11 D-35：壳层选本地项目目录 → 新建绑定该目录的项目（不切数据区、不跳路由） */
  const pickDirectory = async () => {
    if (!murre?.pickDirectory || picking) return;
    setPicking(true);
    setPickError(null);
    try {
      const r = await murre.pickDirectory();
      if (r?.error) {
        setPickError(r.error);
        return;
      }
      if (!r || r.canceled || !r.path) return;
      const name = r.path.split(/[\\/]/).filter(Boolean).pop() || '未命名项目';
      const created = await api.createProject({ name, sourceDir: r.path });
      await loadProjects();
      setExpandedPid(created.id);
    } catch (e) {
      setPickError((e as Error).message);
    } finally {
      setPicking(false);
    }
  };

  /** issue #21：归档 / 取消归档项目（侧栏入口）；成功后重拉项目与会话，归档当前项目时跳转离开 */
  const archiveProject = async (pid: string, archived: boolean) => {
    setArchiveError(null);
    try {
      await api.patchProject(pid, { archived });
      await loadProjects();
      await loadSessions();
      // issue #27：成功侧即时反馈
      showOpFlash(archived ? '已归档' : '已取消归档');
      if (archived && pid === effectivePid) {
        // 当前项目被归档：回到项目列表（归档项目不可再进入）
        navigate('/projects');
      }
    } catch (e) {
      setArchiveError(operationErrorText(archived ? '归档' : '取消归档', e));
    }
  };

  const removeSession = async () => {
    if (!deletingSession) return;
    const sid = deletingSession.sessionId;
    const targetPid = deletingSession.projectId ?? effectivePid;
    try {
      await api.deleteSession(sid);
      setDeletingSession(null);
      await loadSessions();
      // issue #27：成功侧即时反馈
      showOpFlash('已删除会话');
      if (activeSid === sid) {
        if (isBS) navigate('/chat', { replace: true });
        else if (targetPid) navigate(`/projects/${targetPid}/chat`, { replace: true });
      }
    } catch (e) {
      setDeletingSession(null);
      setSideError(operationErrorText('删除会话', e));
    }
  };

  /** 会话重置（issue #44）：POST /api/sessions/{sid}/reset → 关弹窗 → 重拉列表 →
   *  成功提示；重置当前打开会话时自增 sessionResetSeq 通知 ChatPage 清空消息（sid 不变）。
   *  busy 会话（409 SESSION_BUSY）走 sideError 横幅链路，不弹成功反馈。 */
  const resetSession = async () => {
    if (!resettingSession) return;
    const sid = resettingSession.sessionId;
    try {
      await api.resetSession(sid);
      setResettingSession(null);
      await loadSessions();
      showOpFlash('已重置会话');
      if (activeSid === sid) setSessionResetSeq((prev) => prev + 1);
    } catch (e) {
      setResettingSession(null);
      setSideError(operationErrorText('重置会话', e));
    }
  };

  /** 会话重命名（issue #12）：成功后只更新本地列表标题，聊天页标题由 loadDetail 重拉 */
  const renameSession = async (sid: string, title: string) => {
    await api.renameSession(sid, title);
    setSessions((prev) => prev.map((s) => (s.sessionId === sid ? { ...s, title } : s)));
    // issue #27：成功侧即时反馈（失败仍由侧栏就地编辑行显示错误）
    showOpFlash('已重命名');
  };

  /** 会话复制到另一项目（issue #39）：upToSeq 取会话当前消息数（= 全部已落库消息）；
   *  成功后重拉列表（副本出现在目标项目分组），轻量成功提示 */
  const copySession = async (sid: string, projectId: string) => {
    const session = sessions.find((s) => s.sessionId === sid);
    const upToSeq = session?.messageCount ?? 0;
    if (upToSeq <= 0) throw new Error('会话还没有消息，无法复制');
    await api.forkSession(sid, upToSeq, projectId);
    await loadSessions();
    showOpFlash('已复制到目标项目');
  };

  /** 会话置顶 / 取消置顶（issue #24）：成功后重拉列表（置顶优先排序由后端给出） */
  const pinSession = async (sid: string, pinned: boolean) => {
    await api.pinSession(sid, pinned);
    await loadSessions();
    // issue #27：成功侧即时反馈
    showOpFlash(pinned ? '已置顶' : '已取消置顶');
  };

  /** 壳层「重试」：IPC 里壳层会清零重试计数并重启 sidecar（10 §4） */
  const retrySidecar = async () => {
    if (!murre?.restartSidecar) return;
    setRetrying(true);
    try {
      await murre.restartSidecar();
    } finally {
      setRetrying(false);
    }
  };

  /** 引导完成/跳过：标记只有这两处写（D-22），关窗不写 */
  const finishOnboarding = (mark: '1' | 'skipped') => {
    localStorage.setItem(onboardingKey, mark);
    setOnboardOpen(false);
    void loadHealth();
  };

  // 横幅只显示第一条（04 §1.3）；sidecar 失败要盖住「后端未连通」（§1.3-0 优先级 0）
  const sidecarBanner =
    sidecarState?.state === 'failed'
      ? { tone: 'error' as const, title: '服务已停止', body: '后台服务连续 3 次重启未成功。点「重试」重新启动。' }
      : sidecarState?.state === 'restarting'
        ? {
            tone: 'warn' as const,
            title: '服务正在重启',
            body: `正在重启后台服务（第 ${sidecarState.attempt ?? 1} 次）`,
          }
        : null;

  const banner = uidIssue
    ? {
        tone: 'error' as const,
        title: '地址栏 uid 非法',
        body: `「${uidIssue}」不是合法用户标识：需小写字母或数字开头，只用 a-z0-9._@-，最长 64 位`,
      }
    : authMode === 'gateway' && !uid
      ? {
          tone: 'error' as const,
          title: '未带身份',
          body: '在地址栏附带 ?uid=<用户标识> 进入（或由网关透传 X-User-Id）',
        }
      : healthError
        ? {
            tone: 'error' as const,
            title: '后端未连通',
            body: unauthorized ? '后端要求 X-User-Id（AUTH_MODE=gateway）' : healthError,
          }
        : unauthorized
          ? { tone: 'error' as const, title: '身份未被接受', body: '后端返回 401：请检查 uid 或网关透传头' }
          : forbidden
            ? {
                tone: 'warn' as const,
                title: '没有写权限',
                body: `实例设置（技能 / MCP）只有写权限用户可修改。当前身份：${uid ?? '本地'}`,
              }
            : null;

  const topbarTitle = isBS ? 'Murre' : (sortedProjects.find((p) => p.id === effectivePid)?.name ?? 'Murre');

  return (
    <div className={`app ${navOpen ? 'nav-open' : ''}`}>
      <div className="scrim" onClick={() => setNavOpen(false)} />

      <Sidebar
        isBS={isBS}
        collapsed={collapsed && !narrow}
        onToggleCollapsed={toggleCollapsed}
        uid={uid}
        localMode={authMode === 'local'}
        mobileDrawer={narrow}
        onCloseNav={() => setNavOpen(false)}
        projects={sortedProjects}
        projectsLoading={projectsLoading}
        projectsError={projectsError}
        onReloadProjects={() => void loadProjects()}
        pid={effectivePid}
        onSelectProject={(next) => {
          setNavOpen(false);
          navigate(`/projects/${next}/chat`);
        }}
        sessions={sessions}
        sessionsLoading={sessionsLoading}
        activeSid={activeSid}
        sessionQuery={sessionQuery}
        onSessionQueryChange={setSessionQuery}
        creatingSession={creatingSession}
        canCreateSession={canRequest}
        newSessionError={sideError}
        onNewSession={() => void newSession()}
        expandedPid={expandedPid}
        onToggleProject={(next) => setExpandedPid((prev) => (prev === next ? null : next))}
        onAddSession={(target) => void addSession(target)}
        creatingSessionFor={creatingSessionFor}
        newSessionErrorFor={newSessionErrorFor}
        onPickDirectory={() => void pickDirectory()}
        pickError={pickError}
        picking={picking}
        onOpenSession={openSession}
        onDeleteSession={(sid) => setDeletingSession(findSession(sid))}
        onResetSession={(sid) => setResettingSession(findSession(sid))}
        onRenameSession={(sid, title) => renameSession(sid, title)}
        onPinSession={(sid, pinned) => pinSession(sid, pinned)}
        onCopySession={copySession}
        onSwitchUser={() => setSwitchOpen(true)}
        defaultProjectId={projects.find((p) => p.name === '未归类')?.id ?? null}
        onArchiveProject={(pid, archived) => void archiveProject(pid, archived)}
        archiveError={archiveError}
        showArchivedProjects={showArchivedProjects}
        onToggleShowArchived={() => setShowArchivedProjects((v) => !v)}
      />

      <div className="main-col">
        <div className="topbar">
          <button type="button" className="icon-btn" aria-label="展开侧栏" onClick={() => setNavOpen(true)}>
            ≡
          </button>
          <span className="ellipsis">{topbarTitle}</span>
          <span className="uid-avatar">{authMode === 'local' ? 'L' : (uid ?? '?').slice(0, 1).toUpperCase()}</span>
        </div>

        <main className="main">
          {sidecarBanner ? (
            <div className="main-banner">
              <Notice tone={sidecarBanner.tone} title={sidecarBanner.title}>
                {sidecarBanner.body}
                {sidecarBanner.tone === 'error' ? (
                  <div className="row gap">
                    <button
                      type="button"
                      className="btn btn-ghost tiny"
                      disabled={retrying}
                      onClick={() => void retrySidecar()}
                    >
                      {retrying ? '重试中…' : '重试'}
                    </button>
                  </div>
                ) : null}
              </Notice>
            </div>
          ) : restarted ? (
            <div className="main-banner">
              <Notice tone="ok" title="服务已重启" />
            </div>
          ) : banner ? (
            <div className="main-banner">
              <Notice
                tone={banner.tone}
                title={banner.title}
                onClose={banner.tone === 'warn' ? () => setForbidden(false) : undefined}
              >
                {banner.body}
              </Notice>
            </div>
          ) : opFlash ? (
            // 操作结果即时反馈（issue #27）：一次性成功提示，2.5s 自动消失、可手动关闭；不阻塞页面
            <div className="main-banner">
              <Notice tone="ok" onClose={dismissOpFlash} key={opFlash.seq}>
                {opFlash.text}
              </Notice>
            </div>
          ) : null}

          {isBS ? (
            <Routes>
              <Route path="/" element={<Navigate to="/chat" replace />} />
              <Route
                path="/chat"
                element={<ChatPage isBS canRequest={canRequest} onSessionsChanged={loadSessions} sessions={sessions} resetSeq={sessionResetSeq} />}
              />
              <Route
                path="/chat/:sid"
                element={<ChatPage isBS canRequest={canRequest} onSessionsChanged={loadSessions} sessions={sessions} resetSeq={sessionResetSeq} />}
              />
              <Route path="/settings" element={<SettingsPage health={health} uid={uid} />} />
              <Route path="/projects/:pid/chat/:sid" element={<RedirectChatWithSid />} />
              <Route path="/projects/*" element={<Navigate to="/chat" replace />} />
              <Route path="*" element={<NotFoundPage isBS />} />
            </Routes>
          ) : (
            <Routes>
              <Route path="/" element={<Navigate to="/projects" replace />} />
              <Route
                path="/projects"
                element={
                  <ProjectsPage
                    projects={projects}
                    loading={projectsLoading}
                    error={projectsError}
                    canRequest={canRequest}
                    reload={() => void loadProjects()}
                  />
                }
              />
              <Route path="/projects/:pid" element={<ProjectLayout canRequest={canRequest} />}>
                <Route index element={<Navigate to="chat" replace />} />
                <Route
                  path="chat"
                  element={<ChatPage isBS={false} canRequest={canRequest} onSessionsChanged={loadSessions} sessions={sessions} resetSeq={sessionResetSeq} />}
                />
                <Route
                  path="chat/:sid"
                  element={<ChatPage isBS={false} canRequest={canRequest} onSessionsChanged={loadSessions} sessions={sessions} resetSeq={sessionResetSeq} />}
                />
                <Route path="docs" element={<DocsPage />} />
                <Route path="docs/:did" element={<DocsPage />} />
                <Route path="files" element={<FilesPage />} />
              </Route>
              <Route path="/settings" element={<SettingsPage health={health} uid={uid} />} />
              <Route path="*" element={<NotFoundPage isBS={false} />} />
            </Routes>
          )}
        </main>
      </div>

      {switchOpen ? <SwitchUserModal currentUid={uid} onClose={() => setSwitchOpen(false)} /> : null}

      <OnboardingModal
        open={onboardOpen}
        onDone={() => finishOnboarding('1')}
        onSkip={() => finishOnboarding('skipped')}
        onClose={() => setOnboardOpen(false)}
      />

      <Modal
        open={Boolean(deletingSession)}
        title="删除会话？"
        onClose={() => setDeletingSession(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeletingSession(null)}>
              取消
            </button>
            <button type="button" className="btn btn-danger" onClick={() => void removeSession()}>
              删除
            </button>
          </>
        }
      >
        <p className="muted">
          会话「{deletingSession?.title || deletingSession?.sessionId}」的消息记录会被删除，不能恢复。
        </p>
      </Modal>

      <Modal
        open={Boolean(resettingSession)}
        title="重置会话？"
        onClose={() => setResettingSession(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setResettingSession(null)}>
              取消
            </button>
            <button type="button" className="btn btn-danger" onClick={() => void resetSession()}>
              重置
            </button>
          </>
        }
      >
        <p className="muted">
          将清空会话「{resettingSession?.title || resettingSession?.sessionId}」的全部历史消息，并重置 Pi 运行时上下文，不能恢复。会话本身保留（id 与项目归属不变）。
        </p>
      </Modal>
    </div>
  );
}
