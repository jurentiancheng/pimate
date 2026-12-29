import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useMatch,
  useNavigate,
} from 'react-router-dom';
import * as api from './api';
import * as identity from './identity';
import { Field, Modal, Notice } from './components/ui';
import { FolderIcon, LogoMark, SettingsIcon, SwitchIcon, TrashIcon } from './components/icons';
import ProjectLayout from './components/ProjectLayout';
import ChatPage from './pages/ChatPage';
import DocsPage from './pages/DocsPage';
import FilesPage from './pages/FilesPage';
import NotFoundPage from './pages/NotFoundPage';
import ProjectsPage from './pages/ProjectsPage';
import SettingsPage from './pages/SettingsPage';
import { relTime } from './format';
import type { Health, ProjectItem, SessionSummary } from './types';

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
            <SwitchIcon /> 在新标签页打开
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

/** Murre 工作台壳（docs/design/04_ui_ux_design.md §1）：侧栏 = 身份 + 项目 + 会话；主区 = 项目页 + 设置 + 横幅 */
export default function App() {
  const navigate = useNavigate();
  const pid = useMatch('/projects/:pid/*')?.params.pid ?? null;
  const activeSid = useMatch('/projects/:pid/chat/:sid')?.params.sid ?? null;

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
  const [deletingSession, setDeletingSession] = useState<SessionSummary | null>(null);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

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

  const authMode = health?.auth?.mode;
  /** 无 uid / 非法 uid / 身份模式未知时不发带身份的业务请求（docs/design/04_ui_ux_design.md §5） */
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

  useEffect(() => {
    if (!canRequest) {
      setProjects([]);
      return;
    }
    void loadProjects();
  }, [canRequest, loadProjects]);

  const loadSessions = useCallback(async (projectId: string) => {
    setSessionsLoading(true);
    try {
      const res = await api.listSessions(projectId);
      setSessions(res.items ?? []);
    } catch {
      setSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const reloadSessions = useCallback(async () => {
    if (pid && canRequest) await loadSessions(pid);
  }, [pid, canRequest, loadSessions]);

  useEffect(() => {
    if (!pid || !canRequest) {
      setSessions([]);
      return;
    }
    void loadSessions(pid);
  }, [pid, canRequest, loadSessions]);

  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
    [projects],
  );
  const currentProject = sortedProjects.find((p) => p.id === pid) ?? null;

  const newSession = async () => {
    if (!pid || creatingSession) return;
    setCreatingSession(true);
    setSideError(null);
    try {
      const created = await api.createSession({ projectId: pid });
      await reloadSessions();
      navigate(`/projects/${pid}/chat/${created.sessionId}`);
    } catch (e) {
      setSideError((e as Error).message);
    } finally {
      setCreatingSession(false);
    }
  };

  const removeSession = async () => {
    if (!deletingSession) return;
    try {
      await api.deleteSession(deletingSession.sessionId);
      const sid = deletingSession.sessionId;
      setDeletingSession(null);
      await reloadSessions();
      if (activeSid === sid && pid) navigate(`/projects/${pid}/chat`, { replace: true });
    } catch (e) {
      setDeletingSession(null);
      setSideError((e as Error).message);
    }
  };

  // 横幅只显示第一条（docs/design/04_ui_ux_design.md §1.3）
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

  return (
    <div className={`app ${navOpen ? 'nav-open' : ''}`}>
      <div className="scrim" onClick={() => setNavOpen(false)} />

      <aside className="sidebar">
        <button
          type="button"
          className="brand"
          onClick={() => {
            setNavOpen(false);
            navigate('/projects');
          }}
        >
          <span className="brand-logo">
            <LogoMark />
          </span>
          <span className="brand-text">
            <span className="brand-title">Murre</span>
            <span className="brand-sub">智能体工作台</span>
          </span>
        </button>

        <div className="sidebar-identity">
          <span className="uid-avatar">{(uid ?? '?').slice(0, 1).toUpperCase()}</span>
          <div className="uid-meta">
            {authMode === 'local' ? (
              <span className="uid-name">本地模式</span>
            ) : !authMode ? (
              <span className="uid-name muted">—</span>
            ) : uid ? (
              <span className="uid-name ellipsis" title={`当前用户：${uid}`}>
                当前用户：{uid}
              </span>
            ) : (
              <span className="uid-name uid-missing">未带身份</span>
            )}
          </div>
          {authMode === 'local' ? null : (
            <button
              type="button"
              className="icon-btn"
              title="切换用户"
              onClick={() => setSwitchOpen(true)}
            >
              <SwitchIcon />
            </button>
          )}
        </div>

        <div className="app-picker">
          <label className="app-picker-label" htmlFor="project-select">
            当前项目
          </label>
          <select
            id="project-select"
            className="app-picker-select"
            value={pid ?? ''}
            disabled={projectsLoading || !canRequest}
            onChange={(e) => {
              const next = e.target.value;
              setNavOpen(false);
              navigate(next ? `/projects/${next}/chat` : '/projects');
            }}
          >
            <option value="">全部项目</option>
            {sortedProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {projectsError ? (
            <button type="button" className="btn btn-ghost tiny" onClick={() => void loadProjects()}>
              项目清单加载失败 · 重试
            </button>
          ) : null}
        </div>

        <div className="sidebar-sessions">
          <div className="sidebar-sessions-head">
            <span>会话</span>
            <button
              type="button"
              className="btn btn-ghost tiny"
              disabled={!pid || creatingSession}
              onClick={() => void newSession()}
            >
              + 新会话
            </button>
          </div>
          <div className="sidebar-session-list">
            {!pid ? (
              <div className="muted small pad">选择一个项目后查看会话</div>
            ) : sessionsLoading ? (
              <div className="muted small pad">加载中…</div>
            ) : sessions.length === 0 ? (
              <div className="muted small pad">还没有会话</div>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.sessionId}
                  className={`session-item ${activeSid === s.sessionId ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="session-open"
                    onClick={() => {
                      setNavOpen(false);
                      navigate(`/projects/${pid}/chat/${s.sessionId}`);
                    }}
                  >
                    <span className="session-title ellipsis" title={s.title || '未命名会话'}>
                      {s.title || '未命名会话'}
                    </span>
                    <span className="session-meta muted small">
                      {relTime(s.updatedAt ?? s.createdAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="session-del"
                    title="删除会话"
                    aria-label={`删除会话 ${s.title || s.sessionId}`}
                    onClick={() => setDeletingSession(s)}
                  >
                    <TrashIcon />
                  </button>
                </div>
              ))
            )}
            {sideError ? <div className="bubble-error small pad">{sideError}</div> : null}
          </div>
        </div>

        <nav className="nav sidebar-nav">
          <NavLink
            to="/projects"
            className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}
          >
            <span className="nav-ico">
              <FolderIcon />
            </span>
            <span>项目</span>
          </NavLink>
          <NavLink
            to="/settings"
            className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}
          >
            <span className="nav-ico">
              <SettingsIcon />
            </span>
            <span>设置</span>
          </NavLink>
        </nav>
      </aside>

      <div className="main-col">
        <div className="topbar">
          <button type="button" className="icon-btn" aria-label="展开侧栏" onClick={() => setNavOpen(true)}>
            ≡
          </button>
          <span className="ellipsis">{currentProject?.name ?? 'Murre'}</span>
          <span className="uid-avatar">{authMode === 'local' ? 'L' : (uid ?? '?').slice(0, 1).toUpperCase()}</span>
        </div>

        <main className="main">
          {banner ? (
            <div className="main-banner">
              <Notice
                tone={banner.tone}
                title={banner.title}
                onClose={banner.tone === 'warn' ? () => setForbidden(false) : undefined}
              >
                {banner.body}
              </Notice>
            </div>
          ) : null}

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
            <Route
              path="/projects/:pid"
              element={
                <ProjectLayout
                  sessions={sessions}
                  reloadSessions={reloadSessions}
                  canRequest={canRequest}
                />
              }
            >
              <Route index element={<Navigate to="chat" replace />} />
              <Route path="chat" element={<ChatPage />} />
              <Route path="chat/:sid" element={<ChatPage />} />
              <Route path="docs" element={<DocsPage />} />
              <Route path="docs/:did" element={<DocsPage />} />
              <Route path="files" element={<FilesPage />} />
            </Route>
            <Route path="/settings" element={<SettingsPage health={health} uid={uid} />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </main>
      </div>

      {switchOpen ? <SwitchUserModal currentUid={uid} onClose={() => setSwitchOpen(false)} /> : null}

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
    </div>
  );
}
