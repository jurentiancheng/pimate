import { Link } from 'react-router-dom';

const TABS = [
  { key: 'chat', label: '会话' },
  { key: 'docs', label: '文档' },
  { key: 'files', label: '文件' },
] as const;

/** 项目内三个页面的切换条（docs/design/04_ui_ux_design.md §1.4）：会话页带当前 sid，切走再切回不丢会话 */
export default function ProjectTabs({
  pid,
  active,
  sid = null,
  onNavigate,
}: {
  pid: string;
  active: 'chat' | 'docs' | 'files';
  sid?: string | null;
  /** 返回 false = 拦住跳转（文档页有未保存修改时用） */
  onNavigate?: () => boolean;
}) {
  return (
    <nav className="tabs" role="tablist" aria-label="项目页面">
      {TABS.map((t) => {
        const to = t.key === 'chat' && sid ? `/projects/${pid}/chat/${sid}` : `/projects/${pid}/${t.key}`;
        return (
          <Link
            key={t.key}
            to={to}
            role="tab"
            aria-selected={active === t.key}
            className={`tab ${active === t.key ? 'active' : ''}`}
            onClick={(e) => {
              if (onNavigate && !onNavigate()) e.preventDefault();
            }}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
