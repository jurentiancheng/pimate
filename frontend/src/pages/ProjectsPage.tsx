import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as api from '../api';
import { Empty, Field, Modal, Notice, Skeleton } from '../components/ui';
import { PlusIcon, TrashIcon } from '../components/icons';
import { relTime, operationErrorText, FLASH_OK_MS } from '../format';
import { useFlash } from '../useFlash';
import type { ProjectItem } from '../types';

interface FormValue {
  name: string;
  description: string;
}

function ProjectFormModal({
  open,
  mode = 'create',
  initial,
  submitting,
  error,
  onSubmit,
  onClose,
}: {
  open: boolean;
  mode?: 'create' | 'edit';
  initial?: FormValue;
  submitting?: boolean;
  error?: string | null;
  onSubmit: (v: FormValue) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const nameError = useMemo(() => {
    const n = name.trim();
    if (!n) return '必填';
    if (n.length > 60) return '名称最长 60 字';
    return null;
  }, [name]);

  return (
    <Modal
      open={open}
      title={mode === 'create' ? '新建项目' : '重命名项目'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={Boolean(nameError) || submitting}
            onClick={() => onSubmit({ name: name.trim(), description: description.trim() })}
          >
            {submitting ? (mode === 'create' ? '创建中…' : '保存中…') : mode === 'create' ? '创建' : '保存'}
          </button>
        </>
      }
    >
      <Field label="名称" error={name ? nameError : null}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="报销制度" />
      </Field>
      <Field label="说明（可选）" hint="说明会写入项目上下文（AGENTS.md），智能体在会话中会读到">
        <textarea
          className="input"
          rows={3}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      {error ? <div className="bubble-error">{error}</div> : null}
    </Modal>
  );
}

/** 项目列表（docs/design/04_ui_ux_design.md §2.1）：卡片网格 + 新建/重命名/归档/删除；issue #21 加「显示已归档」切换 */
export default function ProjectsPage({
  projects,
  loading,
  error,
  canRequest,
  reload,
}: {
  projects: ProjectItem[];
  loading: boolean;
  error: string | null;
  canRequest: boolean;
  reload: () => void;
}) {
  const navigate = useNavigate();
  const [menuId, setMenuId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectItem | null>(null);
  const [deleting, setDeleting] = useState<ProjectItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // issue #21：「显示已归档」切换（默认关）；开启时归档项目也列出，卡片带「已归档」标记
  const [showArchived, setShowArchived] = useState(false);
  // issue #27：重命名/归档成功的轻量提示（页头下方，自动消失 + 可手动关闭）
  const { flash: opFlash, show: showOpFlash, dismiss: dismissOpFlash } = useFlash(FLASH_OK_MS);

  const create = async (v: FormValue) => {
    setSubmitting(true);
    setFormError(null);
    try {
      const created = await api.createProject({ name: v.name, description: v.description || undefined });
      setCreateOpen(false);
      reload();
      navigate(`/projects/${created.id}/chat`);
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const rename = async (v: FormValue) => {
    if (!editing) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await api.patchProject(editing.id, { name: v.name, description: v.description });
      setEditing(null);
      reload();
      // issue #27：成功侧即时反馈
      showOpFlash('已重命名');
    } catch (e) {
      setFormError(operationErrorText('重命名', e));
    } finally {
      setSubmitting(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await api.deleteProject(deleting.id);
      setDeleting(null);
      reload();
      // issue #27：成功侧即时反馈
      showOpFlash('已删除项目');
    } catch (e) {
      setFormError(operationErrorText('删除', e));
    } finally {
      setSubmitting(false);
    }
  };

  /** issue #21：归档 / 取消归档（PATCH archived）；成功后刷新列表与错误提示 */
  const setArchived = async (project: ProjectItem, archived: boolean) => {
    setSubmitting(true);
    setFormError(null);
    try {
      await api.patchProject(project.id, { archived });
      reload();
      // issue #27：成功侧即时反馈
      showOpFlash(archived ? '已归档' : '已取消归档');
    } catch (e) {
      setFormError(operationErrorText(archived ? '归档' : '取消归档', e));
    } finally {
      setSubmitting(false);
    }
  };

  // 「显示已归档」开启时归档项目也列出；后端默认列表已过滤归档，这里只多收 archivedAt 有值的
  const visible = showArchived ? projects : projects.filter((p) => !p.archivedAt);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>项目</h1>
          <p className="muted">每个项目有独立的会话、文档与文件</p>
        </div>
        <div className="row gap">
          {projects.some((p) => p.archivedAt) ? (
            <button
              type="button"
              className="btn btn-ghost"
              aria-pressed={showArchived}
              onClick={() => setShowArchived((v) => !v)}
            >
              {showArchived ? '隐藏已归档' : '显示已归档'}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canRequest}
            onClick={() => {
              setFormError(null);
              setCreateOpen(true);
            }}
          >
            <PlusIcon /> 新建项目
          </button>
        </div>
      </header>

      {opFlash ? (
        // issue #27：重命名/归档/删除成功后的轻量提示（页头下方，自动消失 + 可手动关闭）
        <div className="page-flash">
          <Notice tone="ok" onClose={dismissOpFlash} key={opFlash.seq}>
            {opFlash.text}
          </Notice>
        </div>
      ) : null}

      {error ? (
        <Notice tone="error" title="项目列表加载失败">
          {error}
          <button type="button" className="btn btn-ghost tiny" onClick={reload}>
            重试
          </button>
        </Notice>
      ) : null}

      {!canRequest ? (
        <Empty>需要先带身份进入（见上方提示）</Empty>
      ) : loading ? (
        <div className="project-grid">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height="132px" radius="var(--radius)" />
          ))}
        </div>
      ) : projects.length === 0 && !error ? (
        <Empty>
          <div className="empty-title">还没有项目</div>
          <div className="muted small">创建项目后，可以在项目里聊天、写文档、看文件</div>
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            新建项目
          </button>
        </Empty>
      ) : visible.length === 0 ? (
        <Empty>
          <div className="empty-title">没有可显示的项目</div>
          <div className="muted small">项目都已归档；点「显示已归档」查看或恢复</div>
        </Empty>
      ) : (
        <div className="project-grid">
          {visible.map((p) => (
            <article
              key={p.id}
              className="project-card"
              role="button"
              tabIndex={0}
              onClick={() => navigate(`/projects/${p.id}/chat`)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') navigate(`/projects/${p.id}/chat`);
              }}
            >
              <div className="project-card-head">
                <h2 className="ellipsis" title={p.name}>
                  {p.name}
                </h2>
                {p.archivedAt ? <span className="badge badge-neutral">已归档</span> : null}
                <div className="card-menu-wrap">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`${p.name} 更多操作`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuId(menuId === p.id ? null : p.id);
                    }}
                  >
                    ⋯
                  </button>
                  {menuId === p.id ? (
                    <div className="card-menu" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuId(null);
                          setFormError(null);
                          setEditing(p);
                        }}
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuId(null);
                          void setArchived(p, !p.archivedAt);
                        }}
                      >
                        {p.archivedAt ? '取消归档' : '归档'}
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => {
                          setMenuId(null);
                          setFormError(null);
                          setDeleting(p);
                        }}
                      >
                        <TrashIcon /> 删除
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
              <p className={`project-desc ${p.description ? '' : 'is-empty'}`}>
                {p.description || '未填写说明'}
              </p>
              <div className="muted small">{relTime(p.updatedAt ?? p.createdAt)}</div>
            </article>
          ))}
        </div>
      )}

      {createOpen ? (
        <ProjectFormModal
          open
          mode="create"
          submitting={submitting}
          error={formError}
          onSubmit={(v) => void create(v)}
          onClose={() => setCreateOpen(false)}
        />
      ) : null}

      {editing ? (
        <ProjectFormModal
          open
          mode="edit"
          initial={{ name: editing.name, description: editing.description ?? '' }}
          submitting={submitting}
          error={formError}
          onSubmit={(v) => void rename(v)}
          onClose={() => setEditing(null)}
        />
      ) : null}

      <Modal
        open={Boolean(deleting)}
        title={`删除项目「${deleting?.name ?? ''}」？`}
        onClose={() => setDeleting(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(null)}>
              取消
            </button>
            <button type="button" className="btn btn-danger" disabled={submitting} onClick={() => void remove()}>
              {submitting ? '删除中…' : '删除'}
            </button>
          </>
        }
      >
        <p className="muted">项目下的会话、文档与文件都会被删除，不能恢复。</p>
        {formError ? <div className="bubble-error">{formError}</div> : null}
      </Modal>
    </div>
  );
}
