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

/**
 * 「实例信息」的 工作区 行 + 关于 分组（docs/design/04_ui_ux_design.md §2.5.3 / D-24 / D-25）。
 * 无 window.murre（B/S、浏览器预览）→ 只渲染 后端 / pi 两行，不渲染工作区行与导出按钮。
 */
function AboutBlock({ health }: { health: Health | null }) {
  const murre = window.murre;
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const exportNow = async () => {
    if (!murre?.exportDiagnostics) return;
    setExporting(true);
    setResult(null);
    try {
      const res = await murre.exportDiagnostics();
      if (res?.canceled) return;
      setResult(
        res?.error ? { ok: false, text: `导出失败：${res.error}` } : { ok: true, text: '诊断包已生成，已在访达中显示' },
      );
    } catch (e) {
      setResult({ ok: false, text: `导出失败：${(e as Error).message}` });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="about-group">
      <span className="status-label">关于</span>
      <dl className="status-list">
        {murre?.workspace ? <Row label="工作区" value={murre.workspace} /> : null}
        {murre?.versions ? (
          <>
            <Row label="App" value={murre.versions.app ?? '—'} />
            <Row label="Electron" value={murre.versions.electron ?? '—'} />
          </>
        ) : null}
        <Row label="后端" value={health?.version ?? '—'} />
        <Row
          label="pi"
          value={health ? (health.pi?.installed === false ? '未安装' : (health.pi?.version ?? '—')) : '—'}
        />
      </dl>
      {murre?.exportDiagnostics ? (
        <div className="row gap">
          <button type="button" className="btn btn-ghost tiny" disabled={exporting} onClick={() => void exportNow()}>
            {exporting ? '导出中…' : '导出诊断包'}
          </button>
          {result ? <span className={result.ok ? 'small' : 'err-text small'}>{result.text}</span> : null}
        </div>
      ) : null}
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
          <AboutBlock health={health} />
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
