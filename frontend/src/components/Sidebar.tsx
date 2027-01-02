import { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  ChatIcon,
  CollapseIcon,
  FolderIcon,
  LogoMark,
  PlusIcon,
  RefreshIcon,
  SettingsIcon,
  SwitchIcon,
  TrashIcon,
} from './icons';
import { Modal } from './ui';
import { relTime, highlightSegments, operationErrorText } from '../format';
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
  /** issue #21：当前项目 id（默认项目「未归类」不允许归档，归档按钮禁用） */
  defaultProjectId?: string | null;
  /** issue #21：归档 / 取消归档项目 */
  onArchiveProject?: (pid: string, archived: boolean) => void;
  /** issue #21：归档操作错误提示（如默认项目拒绝归档） */
  archiveError?: string | null;
  /** 当前项目（形态 1 = URL pid → lastProjectId → 第一项） */
  pid: string | null;
  onSelectProject: (pid: string) => void;
  /** 全部项目的会话（GET /api/sessions 无 projectId），组件内按 projectId 分组（迭代 11 H23） */
  sessions: SessionSummary[];
  sessionsLoading: boolean;
  activeSid: string | null;
  /** issue #15：侧栏会话搜索（标题 + 消息全文，后端过滤；空串 = 不过滤） */
  sessionQuery: string;
  onSessionQueryChange: (q: string) => void;
  /** B/S 全局新会话 */
  creatingSession: boolean;
  canCreateSession: boolean;
  newSessionError: string | null;
  onNewSession: () => void;
  /** 迭代 11：受控手风琴 + 项目行 `＋`（design/11 §2） */
  expandedPid: string | null;
  onToggleProject: (pid: string) => void;
  onAddSession: (pid: string) => void;
  creatingSessionFor: string | null;
  newSessionErrorFor: { pid: string; error: string } | null;
  onPickDirectory: () => void;
  pickError: string | null;
  picking: boolean;
  onOpenSession: (sid: string, pid?: string) => void;
  onDeleteSession: (sid: string) => void;
  /** issue #44：会话重置（侧栏行操作区入口，调用方做二次确认；不传 = 不渲染按钮） */
  onResetSession?: (sid: string) => void;
  /** 会话重命名（issue #12）：就地编辑，保存调 PATCH /api/sessions/{sid} */
  onRenameSession: (sid: string, title: string) => Promise<void>;
  /** 会话置顶 / 取消置顶（issue #24）：调 PATCH /api/sessions/{sid} {pinned} */
  onPinSession?: (sid: string, pinned: boolean) => Promise<void>;
  /** issue #39：把会话复制到另一项目——侧栏「复制到…」入口，选中项目后调 POST /api/sessions/{sid}/fork {upToSeq, projectId} */
  onCopySession?: (sid: string, projectId: string) => Promise<void>;
  onSwitchUser: () => void;
  /** issue #21：侧栏「显示已归档」切换（仅 local；归档项目默认隐藏） */
  showArchivedProjects?: boolean;
  onToggleShowArchived?: () => void;
}

/**
 * 侧栏：local = 工作区（项目列表，可滚动）+ 配置（设置，贴底）两段（design/11 §1.2）；
 * B/S 保持 04 §1.2 现状（身份块 + 会话面板 + 底部设置）。
 */
export default function Sidebar(p: SidebarProps) {
  const navigate = useNavigate();
  const initial = (p.uid ?? '?').slice(0, 1).toUpperCase();
  const go = (path: string) => {
    p.onCloseNav();
    navigate(path);
  };
  const home = () => go(p.isBS ? '/chat' : '/projects');
  const pickable = typeof window.murre?.pickDirectory === 'function';

  // issue #39：「复制到…」入口——点会话行的 ⇥ 打开项目选择 Modal，选中后调 onCopySession
  const [copyTarget, setCopyTarget] = useState<SessionSummary | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const closeCopy = () => {
    if (copyBusy) return;
    setCopyTarget(null);
    setCopyError(null);
  };
  const doCopy = async (projectId: string) => {
    if (!copyTarget || !p.onCopySession || copyBusy) return;
    setCopyBusy(true);
    setCopyError(null);
    try {
      await p.onCopySession(copyTarget.sessionId, projectId);
      setCopyTarget(null);
    } catch (e) {
      // 失败提示留在 Modal 内（含错误码，如「目标项目与源会话相同（BAD_REQUEST）」）
      setCopyError(operationErrorText('复制', e));
    } finally {
      setCopyBusy(false);
    }
  };

  // 项目选择 Modal（issue #39）：B/S 与 local 两个 return 分支都要挂载，抽成变量复用
  const copyModal =
    copyTarget && p.onCopySession ? (
      <CopyProjectModal
        session={copyTarget}
        projects={p.projects}
        busy={copyBusy}
        error={copyError}
        onCopy={(pid) => void doCopy(pid)}
        onClose={closeCopy}
      />
    ) : null;

  const renderSession = (s: SessionSummary, pid?: string) => (
    <SessionRow
      key={s.sessionId}
      session={s}
      pid={pid}
      active={p.activeSid === s.sessionId}
      query={p.sessionQuery}
      onOpen={p.onOpenSession}
      onDelete={p.onDeleteSession}
      onReset={p.onResetSession}
      onRename={p.onRenameSession}
      onPin={p.onPinSession}
      onCopy={p.onCopySession ? () => setCopyTarget(s) : undefined}
      onCloseNav={p.onCloseNav}
    />
  );

  /** issue #15：会话搜索框（两形态共用）；有词时空结果显示提示，清空恢复全部 */
  const searching = p.sessionQuery.trim() !== '';
  const searchBox = (
    <div className="session-search">
      <input
        type="search"
        className="input session-search-input"
        value={p.sessionQuery}
        placeholder="搜索会话（标题 / 消息）"
        aria-label="搜索会话"
        onChange={(e) => p.onSessionQueryChange(e.target.value)}
      />
    </div>
  );
  const emptySearch = (
    <div className="muted small pad">
      没有找到匹配「{p.sessionQuery.trim()}」的会话
      <br />
      换个关键词，或清空搜索框查看全部
    </div>
  );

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
        {p.isBS ? (
          <>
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
          </>
        ) : (
          <>
            {pickable ? (
              <button
                type="button"
                className="rail-btn"
                title="选择本地项目目录"
                aria-label="选择本地项目目录"
                disabled={p.picking}
                onClick={p.onPickDirectory}
              >
                <FolderIcon />
              </button>
            ) : null}
            <span className="rail-spacer" />
          </>
        )}
        <button type="button" className="rail-btn" title="设置" aria-label="设置" onClick={() => go('/settings')}>
          <SettingsIcon />
        </button>
      </aside>
    );
  }

  const brandRow = (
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
  );

  // ---------------------------------------------------------------- B/S：现状不动（04 §1.2 / design/11 W28）
  if (p.isBS) {
    return (
      <aside className="sidebar">
        {brandRow}
        <div className="sidebar-identity">
          <span className="uid-avatar">{initial}</span>
          <div className="uid-meta">
            {p.uid ? (
              <span className="uid-name ellipsis" title={`当前用户：${p.uid}`}>
                当前用户：{p.uid}
              </span>
            ) : (
              <span className="uid-name uid-missing">未带身份</span>
            )}
          </div>
          <button type="button" className="icon-btn" title="切换用户" aria-label="切换用户" onClick={p.onSwitchUser}>
            <SwitchIcon />
          </button>
        </div>

        <div className="sidebar-sessions session-panel">
          <div className="sidebar-sessions-head session-panel-head">
            <span className="session-panel-label">会话</span>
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

          {searchBox}

          <div className="sidebar-session-list">
            {p.sessionsLoading ? (
              [0, 1, 2].map((i) => <span key={i} className="skeleton session-skeleton" />)
            ) : p.sessions.length === 0 ? (
              searching ? (
                emptySearch
              ) : (
                <>
                  <div className="muted small pad">还没有会话</div>
                  <div className="muted small pad">点「+ 新会话」开始</div>
                </>
              )
            ) : (
              p.sessions.map((s) => renderSession(s))
            )}
          </div>
        </div>

        <nav className="nav sidebar-nav">
          <NavLink to="/settings" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <span className="nav-ico">
              <SettingsIcon />
            </span>
            <span>设置</span>
          </NavLink>
        </nav>

        {copyModal}
      </aside>
    );
  }

  // ---------------------------------------------------------------- local：工作区 + 配置两段（design/11 §1.2）
  // issue #21：归档项目默认隐藏；「显示已归档」开启时列出（带「已归档」标记，可恢复）
  const visibleProjects = p.showArchivedProjects
    ? p.projects
    : p.projects.filter((proj) => !proj.archivedAt);
  const hasArchived = p.projects.some((proj) => proj.archivedAt);
  return (
    <aside className="sidebar sidebar-local">
      {brandRow}

      <div className="sidebar-workspace">
        <div className="sidebar-workspace-head">
          <span className="workspace-title">工作区</span>
          {hasArchived && p.onToggleShowArchived ? (
            <button
              type="button"
              className="icon-btn"
              title={p.showArchivedProjects ? '隐藏已归档项目' : '显示已归档项目'}
              aria-label={p.showArchivedProjects ? '隐藏已归档项目' : '显示已归档项目'}
              aria-pressed={Boolean(p.showArchivedProjects)}
              onClick={p.onToggleShowArchived}
            >
              ⊟
            </button>
          ) : null}
          {pickable ? (
            <button
              type="button"
              className="icon-btn"
              title="选择本地项目目录"
              aria-label="选择本地项目目录"
              disabled={p.picking}
              onClick={p.onPickDirectory}
            >
              <FolderIcon />
            </button>
          ) : null}
        </div>
        {searchBox}
        {p.pickError ? <div className="sidebar-workspace-err">{p.pickError}</div> : null}
        {p.archiveError ? <div className="sidebar-workspace-err">{p.archiveError}</div> : null}

        <div className="sidebar-workspace-body">
          {p.projectsLoading ? (
            [0, 1, 2].map((i) => <span key={i} className="skeleton session-skeleton" />)
          ) : p.projectsError ? (
            <div className="sidebar-workspace-empty">
              加载失败{' '}
              <button type="button" className="btn btn-ghost tiny" onClick={p.onReloadProjects}>
                ↻ 重试
              </button>
            </div>
          ) : visibleProjects.length === 0 ? (
            <div className="sidebar-workspace-empty">
              {hasArchived ? '项目都已归档' : '还没有项目'}
              <br />
              {hasArchived
                ? '点右上角 ⊟ 显示已归档项目'
                : pickable
                  ? '点右上角文件夹图标选择本地目录'
                  : '去项目页新建'}
            </div>
          ) : (
            visibleProjects.map((proj) => {
              // issue #15：搜索态下全部项目展开，匹配结果一眼可见；否则跟随手风琴
              const open = searching || p.expandedPid === proj.id;
              const list = p.sessions.filter((s) => s.projectId === proj.id);
              const isDefault = p.defaultProjectId != null && proj.id === p.defaultProjectId;
              return (
                <div key={proj.id}>
                  <div className={`project-row ${p.pid === proj.id ? 'active' : ''}`}>
                    <button
                      type="button"
                      className="project-name"
                      title={proj.name}
                      aria-expanded={open}
                      onClick={() => p.onToggleProject(proj.id)}
                    >
                      {proj.name}
                      {proj.archivedAt ? <span className="project-archived-tag">已归档</span> : null}
                    </button>
                    <button
                      type="button"
                      className="project-add"
                      title={`在 ${proj.name} 新建会话`}
                      aria-label={`在 ${proj.name} 新建会话`}
                      disabled={!p.canCreateSession || p.creatingSessionFor !== null || Boolean(proj.archivedAt)}
                      onClick={() => p.onAddSession(proj.id)}
                    >
                      <PlusIcon />
                    </button>
                    {p.onArchiveProject ? (
                      <button
                        type="button"
                        className="project-archive"
                        title={proj.archivedAt ? `恢复项目 ${proj.name}` : `归档项目 ${proj.name}`}
                        aria-label={proj.archivedAt ? `恢复项目 ${proj.name}` : `归档项目 ${proj.name}`}
                        disabled={isDefault || p.creatingSessionFor !== null}
                        onClick={() => p.onArchiveProject?.(proj.id, !proj.archivedAt)}
                      >
                        {proj.archivedAt ? '⟲' : '⊟'}
                      </button>
                    ) : null}
                  </div>
                  {p.newSessionErrorFor?.pid === proj.id ? (
                    <div className="bubble-error small pad">{p.newSessionErrorFor.error}</div>
                  ) : null}
                  {open ? (
                    <div className="project-sessions">
                      {p.sessionsLoading ? (
                        [0, 1, 2].map((i) => <span key={i} className="skeleton session-skeleton" />)
                      ) : list.length === 0 ? (
                        <div className="muted small pad">
                          {searching ? `没有匹配「${p.sessionQuery.trim()}」的会话` : '当前项目还没有会话'}
                        </div>
                      ) : (
                        list.map((s) => renderSession(s, proj.id))
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="sidebar-config">
        <NavLink to="/settings" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
          <span className="nav-ico">
            <SettingsIcon />
          </span>
          <span>设置</span>
        </NavLink>
      </div>

      {copyModal}
    </aside>
  );
}

/**
 * 「复制到…」项目选择 Modal（issue #39）：两形态共用——B/S 与 local 各返回一个
 * `<aside>`，Modal 必须在两处都挂载，所以抽成变量复用。
 * 项目列表复用侧栏已有 `projects`（不新增请求）；与源会话相同的项目禁用
 * （后端也会 409 拒绝，这里先在 UI 层挡一道）。
 */
function CopyProjectModal({
  session,
  projects,
  busy,
  error,
  onCopy,
  onClose,
}: {
  session: SessionSummary;
  projects: ProjectItem[];
  busy: boolean;
  error: string | null;
  onCopy: (projectId: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open
      title={`复制「${session.title || '未命名会话'}」到…`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
            取消
          </button>
        </>
      }
    >
      <p className="muted small">
        选择目标项目：把该会话的全部已落库消息复制过去成新会话，副本沿用当前标题；原会话保持不变。
      </p>
      {error ? <div className="bubble-error small pad">{error}</div> : null}
      <div className="copy-project-list" role="listbox" aria-label="选择目标项目">
        {projects.length === 0 ? (
          <div className="muted small pad">还没有项目，先去项目页新建</div>
        ) : (
          projects.map((proj) => (
            <button
              key={proj.id}
              type="button"
              role="option"
              aria-selected={false}
              className="copy-project-item"
              disabled={busy || proj.id === session.projectId}
              title={proj.id === session.projectId ? '目标项目不能与源会话相同' : proj.name}
              onClick={() => onCopy(proj.id)}
            >
              <span className="ellipsis">{proj.name}</span>
              {proj.archivedAt ? <span className="project-archived-tag">已归档</span> : null}
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}

/**
 * 会话行（issue #12）：默认点击打开；双击或按 ✎ 就地重命名。
 * 编辑态渲染 input（Enter 保存 / Esc 取消 / blur 保存），保存调 `PATCH /api/sessions/{sid}`。
 * issue #24：置顶会话标题前显示 📌，hover 出置顶/取消置顶按钮（📌 / ⊘）。
 */
function SessionRow({
  session: s,
  pid,
  active,
  query,
  onOpen,
  onDelete,
  onReset,
  onRename,
  onPin,
  onCopy,
  onCloseNav,
}: {
  session: SessionSummary;
  pid?: string;
  active: boolean;
  /** issue #36：当前搜索词（trim 后非空才高亮标题与预览中的命中词） */
  query: string;
  onOpen: (sid: string, pid?: string) => void;
  onDelete: (sid: string) => void;
  /** issue #44：会话重置入口（未提供 onResetSession 时不渲染按钮） */
  onReset?: (sid: string) => void;
  onRename: (sid: string, title: string) => Promise<void>;
  onPin?: (sid: string, pinned: boolean) => Promise<void>;
  /** issue #39：「复制到…」入口（未提供 onCopySession 时不渲染按钮） */
  onCopy?: () => void;
  onCloseNav: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(s.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const startEdit = () => {
    setDraft(s.title);
    setError(null);
    setEditing(true);
  };

  const commit = async () => {
    const title = draft.trim();
    if (!title || title === s.title) {
      setEditing(false);
      return;
    }
    if (title.length > 60) {
      setError('标题不能超过 60 字符');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onRename(s.sessionId, title);
      setEditing(false);
    } catch (e) {
      setError((e as Error).message || '重命名失败');
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    setEditing(false);
    setError(null);
    setDraft(s.title);
  };

  const pinned = Boolean(s.pinnedAt);
  const [pinBusy, setPinBusy] = useState(false);
  const togglePin = async () => {
    if (!onPin || pinBusy) return;
    setPinBusy(true);
    try {
      await onPin(s.sessionId, !pinned);
    } catch {
      // 失败提示由 App 层横幅 / 侧栏错误统一处理，这里只解锁按钮
    } finally {
      setPinBusy(false);
    }
  };

  return (
    <div className={`session-item ${active ? 'active' : ''}`}>
      {editing ? (
        <div className="session-edit">
          <input
            ref={inputRef}
            className="session-edit-input"
            value={draft}
            maxLength={80}
            disabled={saving}
            aria-label="重命名会话"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void commit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancel();
              }
            }}
            onBlur={() => void commit()}
          />
          {error ? <div className="session-edit-error">{error}</div> : null}
        </div>
      ) : (
        <>
          <button
            type="button"
            className="session-open"
            title={s.title || '未命名会话'}
            onClick={() => {
              onCloseNav();
              onOpen(s.sessionId, pid);
            }}
            onDoubleClick={startEdit}
          >
            <span className="session-title ellipsis">
              {pinned ? <span className="session-pin-mark" title="已置顶">📌</span> : null}
              {highlightSegments(s.title || '未命名会话', query).map((seg, i) =>
                seg.hit ? (
                  <mark key={i} className="search-hit">
                    {seg.text}
                  </mark>
                ) : (
                  seg.text
                ),
              )}
            </span>
            {s.lastMessagePreview ? (
              <span className="session-preview ellipsis" title={s.lastMessagePreview}>
                {highlightSegments(s.lastMessagePreview, query).map((seg, i) =>
                  seg.hit ? (
                    <mark key={i} className="search-hit">
                      {seg.text}
                    </mark>
                  ) : (
                    seg.text
                  ),
                )}
              </span>
            ) : null}
            <span className="session-meta muted small">{relTime(s.updatedAt ?? s.createdAt)}</span>
          </button>
          {onPin ? (
            <button
              type="button"
              className="session-pin"
              title={pinned ? '取消置顶' : '置顶会话'}
              aria-label={pinned ? `取消置顶 ${s.title || s.sessionId}` : `置顶会话 ${s.title || s.sessionId}`}
              aria-pressed={pinned}
              disabled={pinBusy}
              onClick={() => void togglePin()}
            >
              {pinned ? '⊘' : '📌'}
            </button>
          ) : null}
          {onReset ? (
            <button
              type="button"
              className="session-reset"
              title="重置会话"
              aria-label={`重置会话 ${s.title || s.sessionId}`}
              onClick={() => onReset(s.sessionId)}
            >
              <RefreshIcon />
            </button>
          ) : null}
          <button
            type="button"
            className="session-rename"
            title="重命名会话"
            aria-label={`重命名会话 ${s.title || s.sessionId}`}
            onClick={startEdit}
          >
            ✎
          </button>
          <button
            type="button"
            className="session-del"
            title="删除会话"
            aria-label={`删除会话 ${s.title || s.sessionId}`}
            onClick={() => onDelete(s.sessionId)}
          >
            <TrashIcon />
          </button>
          {onCopy ? (
            <button
              type="button"
              className="session-copy"
              title="复制到…"
              aria-label={`复制会话 ${s.title || s.sessionId} 到其他项目`}
              onClick={onCopy}
            >
              ⇥
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
