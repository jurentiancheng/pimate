import { NavLink, useNavigate } from 'react-router-dom';
import {
  ChatIcon,
  CollapseIcon,
  FolderIcon,
  LogoMark,
  PlusIcon,
  SettingsIcon,
  SwitchIcon,
  TrashIcon,
} from './icons';
import { relTime } from '../format';
import type { ProjectItem, SessionSummary } from '../types';

export interface SidebarProps {
  /** B/S 视图（health.auth.mode === 'gateway'）；只在 App.tsx 算一次（04 §8 H9） */
  isBS: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  uid: string | null;
  localMode: boolean;
  /** <768px 抽屉态：不渲染折叠按钮 */
  mobileDrawer: boolean;
  onCloseNav: () => void;
  projects: ProjectItem[];
  projectsLoading: boolean;
  projectsError: string | null;
  onReloadProjects: () => void;
  /** 当前项目（形态 1 = URL pid → lastProjectId → 第一项） */
  pid: string | null;
  onSelectProject: (pid: string) => void;
  sessions: SessionSummary[];
  sessionsLoading: boolean;
  activeSid: string | null;
  creatingSession: boolean;
  canCreateSession: boolean;
  newSessionError: string | null;
  onNewSession: () => void;
  onOpenSession: (sid: string) => void;
  onDeleteSession: (sid: string) => void;
  onSwitchUser: () => void;
}

/** 侧栏（04 §1.2）：展开 248 / 折叠 56 图标轨；会话面板头行 = 当前项目下拉 + 新会话 */
export default function Sidebar(p: SidebarProps) {
  const navigate = useNavigate();
  const initial = (p.uid ?? '?').slice(0, 1).toUpperCase();
  const go = (path: string) => {
    p.onCloseNav();
    navigate(path);
  };
  const home = () => go(p.isBS ? '/chat' : '/projects');

  if (p.collapsed) {
    return (
      <aside className="sidebar collapsed">
        <button
          type="button"
          className="rail-btn"
          title="展开侧栏"
          aria-label="展开侧栏"
          aria-expanded={false}
          onClick={p.onToggleCollapsed}
        >
          <CollapseIcon dir="right" />
        </button>
        <button
          type="button"
          className="rail-btn rail-logo"
          title="Murre 智能体工作台"
          aria-label="Murre 智能体工作台"
          onClick={home}
        >
          <LogoMark />
        </button>
        <span
          className="rail-btn rail-avatar"
          title={`当前用户：${p.uid ?? '未带身份'}`}
          aria-label={`当前用户：${p.uid ?? '未带身份'}`}
        >
          {initial}
        </span>
        <button
          type="button"
          className="rail-btn rail-primary"
          title="新会话"
          aria-label="新会话"
          disabled={!p.canCreateSession || p.creatingSession}
          onClick={p.onNewSession}
        >
          <PlusIcon />
        </button>
        <button
          type="button"
          className="rail-btn"
          title="会话"
          aria-label="会话"
          onClick={p.onToggleCollapsed}
        >
          <ChatIcon />
        </button>
        <span className="rail-spacer" />
        {p.isBS ? null : (
          <button type="button" className="rail-btn" title="项目" aria-label="项目" onClick={() => go('/projects')}>
            <FolderIcon />
          </button>
        )}
        <button type="button" className="rail-btn" title="设置" aria-label="设置" onClick={() => go('/settings')}>
          <SettingsIcon />
        </button>
      </aside>
    );
  }

  const projectValue = p.pid ?? '';
  const selectDisabled = p.projectsLoading || p.projects.length === 0;

  return (
    <aside className="sidebar">
      <div className="brand">
        <button type="button" className="brand-home" title="Murre 智能体工作台" onClick={home}>
          <span className="brand-logo">
            <LogoMark />
          </span>
          <span className="brand-text">
            <span className="brand-title">Murre</span>
            <span className="brand-sub">智能体工作台</span>
          </span>
        </button>
        {p.mobileDrawer ? null : (
          <button
            type="button"
            className="sidebar-toggle"
            title="折叠侧栏"
            aria-label="折叠侧栏"
            aria-expanded
            onClick={p.onToggleCollapsed}
          >
            <CollapseIcon dir="left" />
          </button>
        )}
      </div>

      <div className="sidebar-identity">
        <span className="uid-avatar">{initial}</span>
        <div className="uid-meta">
          {p.localMode ? (
            <span className="uid-name">本地模式</span>
          ) : p.uid ? (
            <span className="uid-name ellipsis" title={`当前用户：${p.uid}`}>
              当前用户：{p.uid}
            </span>
          ) : (
            <span className="uid-name uid-missing">未带身份</span>
          )}
        </div>
        {p.localMode ? null : (
          <button type="button" className="icon-btn" title="切换用户" aria-label="切换用户" onClick={p.onSwitchUser}>
            <SwitchIcon />
          </button>
        )}
      </div>

      <div className="sidebar-sessions session-panel">
        <div className="sidebar-sessions-head session-panel-head">
          {p.isBS ? (
            <span className="session-panel-label">会话</span>
          ) : (
            <select
              className="app-picker-select"
              aria-label="当前项目"
              value={projectValue}
              disabled={selectDisabled}
              onChange={(e) => p.onSelectProject(e.target.value)}
            >
              {p.projects.length === 0 ? (
                <option value="">{p.projectsError ? '加载失败' : '默认项目（未归类）'}</option>
              ) : null}
              {p.projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name}
                </option>
              ))}
            </select>
          )}
          {p.projectsError ? (
            <button
              type="button"
              className="icon-btn"
              title="重试加载项目"
              aria-label="重试加载项目"
              onClick={p.onReloadProjects}
            >
              ↻
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost tiny"
            disabled={!p.canCreateSession || p.creatingSession}
            onClick={p.onNewSession}
          >
            + 新会话
          </button>
        </div>

        {p.newSessionError ? <div className="bubble-error small pad">{p.newSessionError}</div> : null}

        <div className="sidebar-session-list">
          {p.sessionsLoading ? (
            [0, 1, 2].map((i) => <span key={i} className="skeleton session-skeleton" />)
          ) : p.sessions.length === 0 ? (
            <>
              <div className="muted small pad">
                {p.isBS ? '还没有会话' : p.pid ? '当前项目还没有会话' : '还没有会话'}
              </div>
              <div className="muted small pad">点「+ 新会话」开始</div>
            </>
          ) : (
            p.sessions.map((s) => (
              <div key={s.sessionId} className={`session-item ${p.activeSid === s.sessionId ? 'active' : ''}`}>
                <button
                  type="button"
                  className="session-open"
                  title={s.title || '未命名会话'}
                  onClick={() => {
                    p.onCloseNav();
                    p.onOpenSession(s.sessionId);
                  }}
                >
                  <span className="session-title ellipsis">{s.title || '未命名会话'}</span>
                  <span className="session-meta muted small">{relTime(s.updatedAt ?? s.createdAt)}</span>
                </button>
                <button
                  type="button"
                  className="session-del"
                  title="删除会话"
                  aria-label={`删除会话 ${s.title || s.sessionId}`}
                  onClick={() => p.onDeleteSession(s.sessionId)}
                >
                  <TrashIcon />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <nav className="nav sidebar-nav">
        {p.isBS ? null : (
          <NavLink to="/projects" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <span className="nav-ico">
              <FolderIcon />
            </span>
            <span>项目</span>
          </NavLink>
        )}
        <NavLink to="/settings" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
          <span className="nav-ico">
            <SettingsIcon />
          </span>
          <span>设置</span>
        </NavLink>
      </nav>
    </aside>
  );
}
