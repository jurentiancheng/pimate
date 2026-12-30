import { useState } from 'react';
import { Badge, Notice } from '../components/ui';
import * as api from '../api';
import SkillsPage from './SkillsPage';
import McpPage from './McpPage';
import ModelProvidersPanel from './ModelProvidersPanel';
import type { Health } from '../types';

const TAB_KEY = 'murre.settingsTab';
type Tab = 'skills' | 'mcp' | 'providers' | 'instance';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'skills', label: '技能' },
  { key: 'mcp', label: 'MCP' },
  { key: 'providers', label: '模型供应商' },
  { key: 'instance', label: '实例信息' },
];

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="status-row">
      <dt>{label}</dt>
      <dd className="ellipsis" title={value}>
        {value}
      </dd>
    </div>
  );
}

/** 设置页（docs/design/04_ui_ux_design.md §2.5）：实例级技能 / MCP / 信息；写权限由 auth.canWrite 决定 */
export default function SettingsPage({ health, uid }: { health: Health | null; uid: string | null }) {
  const [tab, setTab] = useState<Tab>(() => {
    const saved = localStorage.getItem(TAB_KEY);
    return saved === 'mcp' || saved === 'providers' || saved === 'instance' ? saved : 'skills';
  });
  const pick = (t: Tab) => {
    localStorage.setItem(TAB_KEY, t);
    setTab(t);
  };
  const readOnly = health?.auth?.canWrite === false;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>设置</h1>
          <p className="muted">技能、MCP、模型供应商与实例信息属于整个实例；只有写权限用户可修改</p>
        </div>
      </header>

      <nav className="tabs" role="tablist" aria-label="设置">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={`tab ${tab === t.key ? 'active' : ''}`}
            onClick={() => pick(t.key)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {readOnly ? (
        <Notice tone="info">
          当前身份（{uid ?? '本地'}）只读：技能、MCP 与模型供应商的修改仅限写权限用户
        </Notice>
      ) : null}

      {tab === 'skills' ? <SkillsPage readOnly={readOnly} /> : null}
      {tab === 'mcp' ? <McpPage readOnly={readOnly} /> : null}
      {tab === 'providers' ? <ModelProvidersPanel readOnly={readOnly} /> : null}
      {tab === 'instance' ? (
        <section className="item-card">
          <div className="item-head">
            <span className="item-name">实例信息</span>
            <Badge tone={health ? 'ok' : 'warn'}>{health ? '已连接' : '未连接'}</Badge>
          </div>
          <dl className="status-list instance-list">
            <Row
              label="模型"
              value={health?.model ? `${health.model.provider}/${health.model.id}` : '—'}
            />
            <Row label="Pi" value={health?.pi?.version ?? '—'} />
            <Row
              label="身份"
              value={`${health?.auth?.mode ?? '—'}${health?.auth?.hmac ? ' · hmac 开' : ' · hmac 关'}`}
            />
            <Row label="存储" value={health?.auth?.schema ?? '—'} />
            <Row
              label="技能"
              value={`${health?.skills?.enabled ?? 0} 启用 · ${health?.skills?.disabled ?? 0} 停用`}
            />
            <Row label="MCP" value={`${health?.mcp?.connected ?? 0} / ${health?.mcp?.servers ?? 0} 在线`} />
          </dl>
          <div className="status-foot">
            <span className="mono small ellipsis" title={api.API_PREFIX}>
              {api.API_PREFIX}
            </span>
          </div>
        </section>
      ) : null}
    </div>
  );
}
