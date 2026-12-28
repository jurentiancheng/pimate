import { useCallback, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import * as api from './api';
import * as identity from './identity';
import { Badge, Notice } from './components/ui';
import { ChatIcon, LogoMark, PlugIcon, SkillIcon } from './components/icons';
import ChatPage from './pages/ChatPage';
import SkillsPage from './pages/SkillsPage';
import McpPage from './pages/McpPage';
import type { AppItem, Health } from './types';

const NAV = [
  { to: '/chat', label: '智能体', icon: <ChatIcon /> },
  { to: '/skills', label: '技能管理', icon: <SkillIcon /> },
  { to: '/mcp', label: 'MCP 管理', icon: <PlugIcon /> },
];

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  // 地址栏 uid（docs/36 §4.6）：main.tsx 渲染前已写进 sessionStorage；非法时记下原始值用于横幅
  const [uid] = useState<string | null>(() => identity.currentUid());
  const [uidIssue] = useState<string | null>(() => identity.uidRejection());
  // 当前业务系统（决策 5：控制台形态）；切换 = 换一个系统的会话，存 localStorage
  const [apps, setApps] = useState<AppItem[]>([]);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [appId, setAppIdState] = useState(() => localStorage.getItem('murre.appId') || 'demo');

  const setAppId = useCallback((id: string) => {
    localStorage.setItem('murre.appId', id);
    setAppIdState(id);
  }, []);

  const loadHealth = useCallback(async () => {
    try {
      setHealth(await api.getHealth());
      setHealthError(null);
      setUnauthorized(false);
    } catch (e) {
      setHealth(null);
      setHealthError((e as Error).message);
      setUnauthorized((e as api.ApiError)?.code === 'UNAUTHORIZED');
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    const timer = window.setInterval(() => void loadHealth(), 10_000);
    return () => window.clearInterval(timer);
  }, [loadHealth]);

  const authMode = health?.auth?.mode;

  // 业务系统清单：身份模式确定后再拉（gateway 下缺 X-User-Id 会 401，等 health 通了自然重试）
  useEffect(() => {
    if (!authMode) return;
    void api
      .listApps()
      .then((res) => {
        setApps(res.items ?? []);
        setAppsError(null);
      })
      .catch((e) => {
        // 401 不再吞成空列表（docs/39 §2.2）：页面要能说清「缺身份」而不是空白下拉
        setApps([]);
        setAppsError((e as Error).message);
      });
  }, [authMode]);

  useEffect(() => {
    if (apps.length && !apps.some((a) => a.id === appId)) setAppId(apps[0].id);
  }, [apps, appId, setAppId]);

  const statusTone = healthError ? 'error' : health?.status === 'ok' ? 'ok' : 'warn';
  const statusText = healthError
    ? '后端未连通'
    : health?.status === 'ok'
      ? '运行正常'
      : health?.status === 'degraded'
        ? '降级（mock）'
        : '未知';

  const identityText =
    authMode === 'local' ? '本地模式（local）' : authMode === 'gateway' ? (uid ? `uid：${uid}` : '未带身份') : '—';

  // 顶部横幅优先级：身份问题 > 健康检查失败 > 业务系统清单失败
  const banner =
    uidIssue !== null
      ? { title: '地址栏 uid 非法', body: `「${uidIssue}」不是合法用户标识：需小写字母或数字开头，只用 a-z0-9._@-，最长 64 位` }
      : authMode === 'gateway' && !uid
        ? { title: '未带身份', body: '请在地址栏附带 ?uid=<用户标识> 进入（或由网关透传 X-User-Id）' }
        : healthError
          ? { title: '后端未连通', body: unauthorized ? '后端要求 X-User-Id（AUTH_MODE=gateway）' : healthError }
          : appsError
            ? { title: '业务系统清单加载失败', body: appsError }
            : null;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-logo">
            <LogoMark />
          </span>
          <div className="brand-text">
            <div className="brand-title">Pi 智能体基座</div>
            <div className="brand-sub">Demo 控制台</div>
          </div>
        </div>

        <div className="app-picker">
          <label className="app-picker-label" htmlFor="app-select">
            业务系统
          </label>
          <select
            id="app-select"
            className="app-picker-select"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            disabled={apps.length === 0}
            title="切换业务系统会新建一个属于它的会话"
          >
            {apps.length === 0 ? <option value={appId}>{appId}（未加载）</option> : null}
            {apps.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>

        <div className="nav-group">
          <div className="nav-group-title">工作区</div>
          <nav className="nav">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}
              >
                <span className="nav-ico">{item.icon}</span>
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="status-card">
          <div className="status-card-head">
            <span className="status-card-title">运行状态</span>
            <Badge tone={statusTone}>{statusText}</Badge>
          </div>
          <dl className="status-list">
            <div className="status-row">
              <dt>身份</dt>
              <dd>{identityText}</dd>
            </div>
            <div className="status-row">
              <dt>模型</dt>
              <dd className="ellipsis" title={health?.model ? `${health.model.provider}/${health.model.id}` : ''}>
                {health?.model ? `${health.model.provider}/${health.model.id}` : '—'}
              </dd>
            </div>
            <div className="status-row">
              <dt>Pi</dt>
              <dd>{health?.pi?.version ?? '—'}</dd>
            </div>
            <div className="status-row">
              <dt>会话</dt>
              <dd>{health?.sessions?.active ?? 0} 个</dd>
            </div>
            <div className="status-row">
              <dt>技能</dt>
              <dd>
                {health?.skills?.enabled ?? 0} 启用 · {health?.skills?.disabled ?? 0} 停用
              </dd>
            </div>
            <div className="status-row">
              <dt>MCP</dt>
              <dd>
                {health?.mcp?.connected ?? 0} / {health?.mcp?.servers ?? 0} 在线
              </dd>
            </div>
          </dl>
          <div className="status-foot">
            <span className="mono small ellipsis" title={api.API_PREFIX}>
              {api.API_PREFIX}
            </span>
            {healthError ? (
              <button type="button" className="btn btn-ghost tiny" onClick={() => void loadHealth()}>
                重试
              </button>
            ) : null}
          </div>
        </div>
      </aside>

      <main className="main">
        {banner ? (
          <Notice tone="error" title={banner.title}>
            {banner.body}
          </Notice>
        ) : null}
        <Routes>
          <Route path="/" element={<Navigate to="/chat" replace />} />
          <Route path="/chat" element={<ChatPage appId={appId} apps={apps} />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/mcp" element={<McpPage />} />
          <Route path="*" element={<Navigate to="/chat" replace />} />
        </Routes>
      </main>
    </div>
  );
}
