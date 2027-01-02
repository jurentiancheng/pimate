import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import * as api from '../api';
import { Badge, Empty, Field, Modal, Notice, Skeleton, Spinner } from '../components/ui';
import { DocIcon } from '../components/icons';
import { Markdown } from '../components/Markdown';
import { DOC_NAME_ERROR, docExportFileName, docFileName, operationErrorText, FLASH_OK_MS } from '../format';
import { useFlash } from '../useFlash';
import { confirmLeave, setLeaveGuard } from '../leaveGuard';
import { useMediaQuery } from '../useMediaQuery';

/** 文档页（docs/design/04_ui_ux_design.md §2.3）：左列表 + 右编辑器（Markdown 原文编辑 / 预览互斥） */
export default function DocsPage() {
  const { pid = '', did } = useParams();
  const navigate = useNavigate();
  // 窄屏把文档列表收成顶部 <select>（docs/design/04_ui_ux_design.md §4.2）；宽屏不渲染，保证页面只有一个 select（§7 V1）
  const narrow = useMediaQuery('(max-width: 767px)');

  const [items, setItems] = useState<string[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [text, setText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<'edit' | 'preview'>('preview');
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<{ status: number; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('新文档.md');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // issue #42：导出 Markdown（前端拼 Blob 下载，同会话导出 #13 的零后端路径）
  const [exporting, setExporting] = useState(false);
  // issue #27：删除文档成功后的轻量提示（自动消失 + 可手动关闭）
  const { flash: opFlash, show: showOpFlash, dismiss: dismissOpFlash } = useFlash(FLASH_OK_MS);

  const loadList = useCallback(async () => {
    if (!pid) return;
    setListLoading(true);
    try {
      setItems(await api.listDocs(pid));
      setListError(null);
    } catch (e) {
      setItems([]);
      setListError((e as Error).message);
    } finally {
      setListLoading(false);
    }
  }, [pid]);

  const loadDoc = useCallback(
    async (name: string) => {
      setReading(true);
      setReadError(null);
      setSaveError(null);
      try {
        const res = await api.readDoc(pid, name);
        setText(res.content ?? '');
        setDirty(false);
        setMode('preview');
      } catch (e) {
        const err = e as api.ApiError;
        setReadError({ status: err.status, message: err.message });
      } finally {
        setReading(false);
      }
    },
    [pid],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (did) void loadDoc(did);
    else {
      setText('');
      setReadError(null);
      setDirty(false);
    }
  }, [did, loadDoc]);

  // 未保存保护：切文档/tabs 前 confirm，关标签页走 beforeunload
  useEffect(() => {
    setLeaveGuard(dirty ? () => window.confirm('有未保存的修改，确定离开？') : null);
    return () => setLeaveGuard(null);
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    const fn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', fn);
    return () => window.removeEventListener('beforeunload', fn);
  }, [dirty]);

  const save = useCallback(async () => {
    if (!did || !dirty || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api.putDoc(pid, did, text);
      setDirty(false);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }, [pid, did, text, dirty, saving]);

  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [save]);

  const openDoc = (name: string) => {
    if (!confirmLeave()) return;
    setDirty(false);
    navigate(`/projects/${pid}/docs/${encodeURIComponent(name)}`);
  };

  // 导出 Markdown（issue #42）：把当前打开文档的原始 Markdown 文本经 Blob 下载为 <文档名>.md。
  // 内容以页面 text 态为准（读取成功即与库一致），不做渲染转换；空文档导出为空内容文件不报错；
  // 未选中 / 读取失败 / 读取中时按钮禁用（见工具条 disabled）。
  const exportMarkdown = useCallback(() => {
    if (!did || reading || readError || exporting) return;
    setExporting(true);
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = docExportFileName(did);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setSaveError(`导出失败：${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  }, [did, text, reading, readError, exporting]);

  const createDoc = async () => {
    const name = docFileName(newName);
    if (!name) return;
    setCreating(true);
    setCreateError(null);
    try {
      await api.createDoc(pid, { name, content: '' });
      setCreateOpen(false);
      await loadList();
      setDirty(false);
      navigate(`/projects/${pid}/docs/${encodeURIComponent(name)}`);
    } catch (e) {
      setCreateError((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const removeDoc = async () => {
    if (!did) return;
    setDeleting(true);
    setCreateError(null);
    try {
      await api.deleteDoc(pid, did);
      setDeleteOpen(false);
      setDirty(false);
      await loadList();
      // issue #27：成功侧即时反馈（跳转后仍显示，2.5s 自动消失）
      showOpFlash('已删除文档');
      navigate(`/projects/${pid}/docs`);
    } catch (e) {
      setDeleteOpen(false);
      setSaveError(operationErrorText('删除文档', e));
    } finally {
      setDeleting(false);
    }
  };

  const displayName = useMemo(() => (did ? did.replace(/\.md$/i, '') : ''), [did]);
  const newNameError = useMemo(() => (newName.trim() && !docFileName(newName) ? DOC_NAME_ERROR : null), [newName]);

  const status = saving ? (
    <Badge tone="neutral">保存中…</Badge>
  ) : dirty ? (
    <Badge tone="warn">未保存</Badge>
  ) : (
    <Badge tone="ok">已保存</Badge>
  );

  return (
    <div className="page doc-page">
      {opFlash ? (
        // issue #27：删除文档成功后的轻量提示（页面顶部，自动消失 + 可手动关闭）
        <div className="page-flash">
          <Notice tone="ok" onClose={dismissOpFlash} key={opFlash.seq}>
            {opFlash.text}
          </Notice>
        </div>
      ) : null}
      {narrow ? (
        <select
          className="mobile-picker"
          aria-label="选择文档"
        value={did ?? ''}
        onChange={(e) => {
          if (e.target.value) openDoc(e.target.value);
          else if (confirmLeave()) {
            setDirty(false);
            navigate(`/projects/${pid}/docs`);
          }
        }}
      >
        <option value="">选择文档</option>
        {items.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
        </select>
      ) : null}
      <aside className="doc-list">
        <div className="panel-head">
          <span>文档</span>
          <button
            type="button"
            className="btn btn-ghost tiny"
            onClick={() => {
              setNewName('新文档.md');
              setCreateError(null);
              setCreateOpen(true);
            }}
          >
            + 新建文档
          </button>
        </div>
        <div className="doc-list-body">
          {listLoading ? (
            <div className="skeleton-stack">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} height="30px" />
              ))}
            </div>
          ) : null}
          {!listLoading && listError ? (
            <div className="pad">
              <Notice tone="error" title="文档列表加载失败">
                {listError}
                <button type="button" className="btn btn-ghost tiny" onClick={() => void loadList()}>
                  重试
                </button>
              </Notice>
            </div>
          ) : null}
          {!listLoading && !listError && items.length === 0 ? (
            <div className="muted small pad">还没有文档</div>
          ) : null}
          {items.map((name) => (
            <button
              key={name}
              type="button"
              className={`doc-item ${did === name ? 'active' : ''}`}
              title={name}
              onClick={() => openDoc(name)}
            >
              <DocIcon />
              <span className="ellipsis">{name.replace(/\.md$/i, '')}</span>
            </button>
          ))}
        </div>
      </aside>

      <section className="doc-editor">
        {!did ? (
          <Empty>
            <div className="empty-title">选择或新建一篇文档</div>
            <div className="muted small">也可以先在会话里聊天，回答下方点「存为文档」。</div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setNewName('新文档.md');
                setCreateError(null);
                setCreateOpen(true);
              }}
            >
              新建文档
            </button>
          </Empty>
        ) : (
          <>
            <div className="doc-toolbar">
              <div className="row gap">
                <span className="mono ellipsis" title={did}>
                  {did}
                </span>
                {reading ? <Badge tone="neutral">读取中…</Badge> : readError ? null : status}
              </div>
              <div className="row gap">
                <button
                  type="button"
                  className={`btn btn-chip ${mode === 'edit' ? 'active' : ''}`}
                  onClick={() => setMode('edit')}
                  disabled={Boolean(readError)}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className={`btn btn-chip ${mode === 'preview' ? 'active' : ''}`}
                  onClick={() => setMode('preview')}
                  disabled={Boolean(readError)}
                >
                  预览
                </button>
                {mode === 'edit' ? (
                  <button type="button" className="btn btn-primary" disabled={!dirty || saving} onClick={() => void save()}>
                    {saving ? '保存中…' : '保存'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-chip"
                  title="导出为 Markdown"
                  disabled={reading || Boolean(readError) || exporting}
                  onClick={() => void exportMarkdown()}
                >
                  {exporting ? '导出中…' : '导出 Markdown'}
                </button>
                <button type="button" className="btn btn-ghost danger-ghost" onClick={() => setDeleteOpen(true)}>
                  删除
                </button>
              </div>
            </div>

            {saveError ? <div className="bubble-error pad-inline">保存失败：{saveError}</div> : null}

            {reading ? (
              <div className="doc-body-centered">
                <Spinner label="读取文档…" />
              </div>
            ) : readError ? (
              <div className="doc-body-centered">
                {readError.status === 404 ? (
                  <Empty>
                    <div className="empty-title">文档不存在</div>
                    <Link className="btn btn-ghost" to={`/projects/${pid}/docs`}>
                      返回文档列表
                    </Link>
                  </Empty>
                ) : (
                  <Notice tone="error" title="读取失败">
                    {readError.message}
                    <button type="button" className="btn btn-ghost tiny" onClick={() => void loadDoc(did)}>
                      重试
                    </button>
                  </Notice>
                )}
              </div>
            ) : mode === 'edit' ? (
              <textarea
                className="doc-textarea"
                value={text}
                spellCheck={false}
                onChange={(e) => {
                  setText(e.target.value);
                  setDirty(true);
                }}
              />
            ) : (
              <div className="doc-preview">
                <Markdown text={text || `（空文档：${displayName}）`} />
              </div>
            )}
          </>
        )}
      </section>

      <Modal
        open={createOpen}
        title="新建文档"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCreateOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!docFileName(newName) || creating}
              onClick={() => void createDoc()}
            >
              {creating ? '创建中…' : '创建'}
            </button>
          </>
        }
      >
        <Field label="文件名" hint="自动补 .md" error={newNameError}>
          <input className="input mono" value={newName} onChange={(e) => setNewName(e.target.value)} />
        </Field>
        {createError ? <div className="bubble-error">{createError}</div> : null}
      </Modal>

      <Modal
        open={deleteOpen}
        title={`删除文档「${did ?? ''}」？`}
        onClose={() => setDeleteOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleteOpen(false)}>
              取消
            </button>
            <button type="button" className="btn btn-danger" disabled={deleting} onClick={() => void removeDoc()}>
              {deleting ? '删除中…' : '删除'}
            </button>
          </>
        }
      >
        <p className="muted">删除后不能恢复。</p>
      </Modal>
    </div>
  );
}
