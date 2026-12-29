import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useParams } from 'react-router-dom';
import * as api from '../api';
import { Empty, Notice, Skeleton } from './ui';
import ProjectTabs from './ProjectTabs';
import type { ProjectItem, SessionSummary } from '../types';

export interface ProjectCtxValue {
  pid: string;
  project: ProjectItem | null;
  canRequest: boolean;
  sessions: SessionSummary[];
  reloadSessions: () => Promise<void>;
  /** 页面注册「离开确认」；返回 false 表示用户取消（docs/design/04_ui_ux_design.md §2.3 未保存保护） */
  setGuard: (fn: (() => boolean) | null) => void;
  confirmLeave: () => boolean;
}

const Ctx = createContext<ProjectCtxValue | null>(null);

export function useProject(): ProjectCtxValue {
  const value = useContext(Ctx);
  if (!value) throw new Error('useProject 必须在 /projects/:pid/* 路由内使用');
  return value;
}

/** 项目壳：项目头 + tabs + Outlet；会话列表由 App 拉（侧栏共用同一份数据） */
export default function ProjectLayout({
  sessions,
  reloadSessions,
  canRequest,
}: {
  sessions: SessionSummary[];
  reloadSessions: () => Promise<void>;
  canRequest: boolean;
}) {
  const { pid = '' } = useParams();
  const { pathname } = useLocation();
  const [project, setProject] = useState<ProjectItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guardRef = useRef<(() => boolean) | null>(null);

  const load = useCallback(async () => {
    if (!pid || !canRequest) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setProject(await api.getProject(pid));
      setNotFound(false);
      setError(null);
    } catch (e) {
      const err = e as api.ApiError;
      setProject(null);
      setNotFound(err.status === 404);
      setError(err.status === 404 ? null : err.message);
    } finally {
      setLoading(false);
    }
  }, [pid, canRequest]);

  useEffect(() => {
    void load();
  }, [load]);

  const setGuard = useCallback((fn: (() => boolean) | null) => {
    guardRef.current = fn;
  }, []);
  const confirmLeave = useCallback(() => !guardRef.current || guardRef.current(), []);

  const active = pathname.includes('/docs') ? 'docs' : pathname.includes('/files') ? 'files' : 'chat';
  const sid = pathname.match(/\/chat\/([^/]+)/)?.[1] ?? null;

  if (!canRequest) {
    return (
      <div className="page">
        <Empty>
          <div className="empty-title">需要先带身份进入</div>
          <div className="muted small">见页面顶部的身份提示。</div>
        </Empty>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="page">
        <Empty>
          <div className="empty-title">项目不存在</div>
          <div className="muted small">它可能已被删除，或不属于当前用户。</div>
          <Link className="btn btn-primary" to="/projects">
            返回项目列表
          </Link>
        </Empty>
      </div>
    );
  }

  return (
    <div className="project-layout">
      <header className="project-head">
        <div className="project-head-main">
          {loading ? (
            <Skeleton width="200px" height="22px" />
          ) : (
            <h1 className="ellipsis" title={project?.name}>
              {project?.name ?? '项目'}
            </h1>
          )}
          {project?.description ? (
            <p className="muted small ellipsis" title={project.description}>
              {project.description}
            </p>
          ) : null}
        </div>
        <ProjectTabs pid={pid} active={active} sid={sid} onNavigate={confirmLeave} />
      </header>

      {error ? (
        <div className="project-body-pad">
          <Notice tone="error" title="项目加载失败">
            {error}
            <button type="button" className="btn btn-ghost tiny" onClick={() => void load()}>
              重试
            </button>
          </Notice>
        </div>
      ) : null}

      <Ctx.Provider
        value={{ pid, project, canRequest, sessions, reloadSessions, setGuard, confirmLeave }}
      >
        <div className="project-body">
          <Outlet />
        </div>
      </Ctx.Provider>
    </div>
  );
}
