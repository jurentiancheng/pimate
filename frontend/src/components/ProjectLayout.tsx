import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useParams } from 'react-router-dom';
import * as api from '../api';
import { Empty, Notice, Skeleton } from './ui';
import ProjectTabs from './ProjectTabs';
import { confirmLeave } from '../leaveGuard';
import type { ProjectItem } from '../types';

export interface ProjectCtxValue {
  pid: string;
  project: ProjectItem | null;
  canRequest: boolean;
}

const Ctx = createContext<ProjectCtxValue | null>(null);

/** B/S 不走 ProjectLayout（没有项目壳），所以这里返回 null 而不抛错（04 §8 H10） */
export function useProject(): ProjectCtxValue | null {
  return useContext(Ctx);
}

/** 项目壳（仅形态 1）：项目头 + tabs + Outlet；会话列表归侧栏，这里不再持有 */
export default function ProjectLayout({ canRequest }: { canRequest: boolean }) {
  const { pid = '' } = useParams();
  const { pathname } = useLocation();
  const [project, setProject] = useState<ProjectItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

      <Ctx.Provider value={{ pid, project, canRequest }}>
        <div className="project-body">
          <Outlet />
        </div>
      </Ctx.Provider>
    </div>
  );
}
