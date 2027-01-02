import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import * as api from '../api';
import { Badge, Empty, Notice, Skeleton, Spinner } from '../components/ui';
import { DocIcon, FileIcon, FolderIcon } from '../components/icons';
import { Markdown } from '../components/Markdown';
import { filterTreeNodes } from '../format';
import type { FileFilterNode } from '../format';
import { useMediaQuery } from '../useMediaQuery';
import type { ProjectFileNode } from '../types';

const MAX_PREVIEW = 512 * 1024;
/** 上传单文件上限（与后端 UPLOAD_MAX_SIZE 默认一致，issue #16）；前端先拦，后端 413 兜底 */
const UPLOAD_MAX_SIZE = 2 * 1024 * 1024;

interface TreeNode extends ProjectFileNode {
  children: TreeNode[];
}

/** 平铺路径 → 目录树；以 . 开头的条目整段隐藏（docs/design/04_ui_ux_design.md §2.4） */
function buildTree(files: ProjectFileNode[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', kind: 'dir', children: [] };
  const byPath = new Map<string, TreeNode>([['', root]]);
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    if (parts.some((s) => s.startsWith('.'))) continue;
    let prefix = '';
    let parent = root;
    parts.forEach((part, i) => {
      const path = prefix ? `${prefix}/${part}` : part;
      const isFile = i === parts.length - 1 && f.kind !== 'dir';
      let node = byPath.get(path);
      if (!node) {
        node = { name: part, path, kind: isFile ? 'file' : 'dir', size: isFile ? f.size : undefined, children: [] };
        byPath.set(path, node);
        parent.children.push(node);
      }
      parent = node;
      prefix = path;
    });
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

function TreeView({
  nodes,
  depth = 0,
  pid,
  activePath,
  onSelect,
}: {
  nodes: FileFilterNode[];
  depth?: number;
  pid: string;
  activePath: string | null;
  onSelect: (path: string) => void;
}) {
  return (
    <>
      {nodes.map((n) =>
        n.kind === 'dir' ? (
          <div key={n.path}>
            <div className="tree-row dir" style={{ paddingLeft: 8 + depth * 12 }}>
              <FolderIcon />
              <span className="ellipsis">{n.name}</span>
            </div>
            <TreeView nodes={n.children ?? []} depth={depth + 1} pid={pid} activePath={activePath} onSelect={onSelect} />
          </div>
        ) : (
          <div
            key={n.path}
            className={`tree-row file ${activePath === n.path ? 'active' : ''}`}
            style={{ paddingLeft: 8 + depth * 12 }}
          >
            <button type="button" className="tree-open" title={n.path} onClick={() => onSelect(n.path)}>
              {n.name.toLowerCase().endsWith('.md') ? <DocIcon /> : <FileIcon />}
              <span className="ellipsis">{n.name}</span>
            </button>
            {/^docs\/.+\.md$/i.test(n.path) ? (
              <Link className="tree-doc-link" to={`/projects/${pid}/docs/${encodeURIComponent(n.name)}`}>
                在文档中打开
              </Link>
            ) : null}
          </div>
        ),
      )}
    </>
  );
}

/** 文件页（docs/design/04_ui_ux_design.md §2.4）：项目文件树只读浏览，选中路径走 URL query */
export default function FilesPage() {
  const { pid = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const narrow = useMediaQuery('(max-width: 767px)');
  const selected = params.get('path');

  const [files, setFiles] = useState<ProjectFileNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);
  // 文件树过滤关键词（issue #49）：空 = 不过滤
  const [filterQuery, setFilterQuery] = useState('');

  const [content, setContent] = useState('');
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<{
    kind: 'unsupported' | 'invalid' | 'missing' | 'error';
    message: string;
  } | null>(null);

  // 上传状态（issue #16）
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const uploadMsgTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const tree = useMemo(() => buildTree(files), [files]);
  // issue #49：纯函数过滤（空过滤原样返回）；目录仅因含命中后代而保留
  const filteredTree = useMemo(() => filterTreeNodes(tree, filterQuery), [tree, filterQuery]);

  const loadTree = useCallback(async () => {
    setLoading(true);
    try {
      setFiles(await api.listProjectFiles(pid));
      setTreeError(null);
    } catch (e) {
      setFiles([]);
      setTreeError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [pid]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  // 上传消息 8s 后自动消失（issue #16）
  const showUploadMsg = useCallback((tone: 'ok' | 'error', text: string) => {
    setUploadMsg({ tone, text });
    if (uploadMsgTimer.current) clearTimeout(uploadMsgTimer.current);
    uploadMsgTimer.current = setTimeout(() => setUploadMsg(null), 8000);
  }, []);

  useEffect(() => () => {
    if (uploadMsgTimer.current) clearTimeout(uploadMsgTimer.current);
  }, []);

  /** 上传入口（issue #16）：逐个上传选中文件；>2MB 前端先拦；成功后刷新文件树 */
  const handleUpload = useCallback(
    async (list: FileList | null) => {
      if (!list || list.length === 0) return;
      const files = Array.from(list);
      // 目标目录 = 当前选中文件所在目录；未选中 = 项目根
      const dir = selected ? selected.split('/').slice(0, -1).join('/') : '';
      setUploading(true);
      let okCount = 0;
      const errors: string[] = [];
      for (const f of files) {
        if (f.size > UPLOAD_MAX_SIZE) {
          errors.push(`${f.name}：超过 2MB 上限`);
          continue;
        }
        try {
          await api.uploadProjectFile(pid, f, dir);
          okCount += 1;
        } catch (e) {
          const err = e as api.ApiError;
          errors.push(`${f.name}：${err.message}`);
        }
      }
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (okCount > 0) {
        await loadTree();
        showUploadMsg('ok', `已上传 ${okCount} 个文件`);
      }
      if (errors.length > 0) {
        showUploadMsg('error', `上传失败：${errors.join('；')}`);
      }
    },
    [pid, selected, loadTree, showUploadMsg],
  );

  const loadFile = useCallback(
    async (path: string) => {
      setReading(true);
      setFileError(null);
      try {
        const res = await api.readProjectFile(pid, path);
        const size = res.size ?? 0;
        // 是否文本由后端判定（UTF-8 可解码且 ≤512KB），前端不猜扩展名
        if (res.isText === false || size > MAX_PREVIEW) {
          setContent('');
          setFileError({ kind: 'unsupported', message: `不支持预览（${Math.round(size / 1024)} KB）` });
        } else {
          setContent(res.content ?? '');
        }
      } catch (e) {
        const err = e as api.ApiError;
        setContent('');
        setFileError(
          err.status === 404
            ? { kind: 'missing', message: '文件不存在' }
            : err.status === 400 || err.status === 403
              ? { kind: 'invalid', message: '只能读取当前项目目录内的文件' }
              : { kind: 'error', message: `文件读取失败：${err.message}` },
        );
      } finally {
        setReading(false);
      }
    },
    [pid],
  );

  useEffect(() => {
    if (selected) void loadFile(selected);
    else {
      setContent('');
      setFileError(null);
    }
  }, [selected, loadFile]);

  const isMarkdown = Boolean(selected && selected.toLowerCase().endsWith('.md'));

  return (
    <div className="page file-page">
      {narrow ? (
        <select
          className="mobile-picker"
          aria-label="选择文件"
        value={selected ?? ''}
        onChange={(e) => setParams(e.target.value ? { path: e.target.value } : {})}
      >
        <option value="">选择文件</option>
        {files
          .filter((f) => f.kind !== 'dir' && !f.path.split('/').some((s) => s.startsWith('.')))
          .map((f) => (
            <option key={f.path} value={f.path}>
              {f.path}
            </option>
          ))}
        </select>
      ) : null}
      <aside className="file-tree">
        <div className="panel-head">
          <span>文件</span>
          <span className="panel-head-actions">
            <Badge tone="neutral">只读</Badge>
            <button
              type="button"
              className="btn btn-ghost tiny"
              disabled={uploading}
              title={uploading ? '上传中…' : '上传文件到当前目录'}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? <Spinner /> : '上传'}
            </button>
          </span>
        </div>
        <div className="file-tree-filter">
          <input
            type="search"
            className="input file-tree-filter-input"
            value={filterQuery}
            placeholder="过滤文件（名称 / 路径）"
            aria-label="过滤文件"
            onChange={(e) => setFilterQuery(e.target.value)}
          />
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => void handleUpload(e.target.files)}
        />
        {uploadMsg ? (
          <div className="file-upload-msg">
            <Notice tone={uploadMsg.tone} onClose={() => setUploadMsg(null)}>
              {uploadMsg.text}
            </Notice>
          </div>
        ) : null}
        <div className="file-tree-body">
          {loading ? (
            <div className="skeleton-stack">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} height="24px" />
              ))}
            </div>
          ) : null}
          {!loading && treeError ? (
            <div className="pad">
              <Notice tone="error" title="文件树加载失败">
                {treeError}
                <button type="button" className="btn btn-ghost tiny" onClick={() => void loadTree()}>
                  重试
                </button>
              </Notice>
            </div>
          ) : null}
          {!loading && !treeError ? (
            filterQuery.trim() && filteredTree.length === 0 ? (
              <div className="muted small pad">没有匹配的文件</div>
            ) : (
              <TreeView
                nodes={filteredTree}
                pid={pid}
                activePath={selected}
                onSelect={(path) => setParams({ path })}
              />
            )
          ) : null}
        </div>
        <div className="file-tree-foot muted small">隐藏了 . 开头的文件</div>
      </aside>

      <section className="file-viewer">
        {selected ? (
          <>
            <div className="file-toolbar">
              <span className="mono ellipsis" title={selected}>
                {selected}
              </span>
              <Badge tone="neutral">只读</Badge>
            </div>
            {reading ? (
              <div className="doc-body-centered">
                <Spinner label="读取文件…" />
              </div>
            ) : fileError ? (
              <div className="doc-body-centered">
                {fileError.kind === 'missing' ? (
                  <Empty>
                    <div className="empty-title">文件不存在</div>
                    <button type="button" className="btn btn-ghost" onClick={() => setParams({})}>
                      返回文件列表
                    </button>
                  </Empty>
                ) : fileError.kind === 'unsupported' ? (
                  <Empty>{fileError.message}</Empty>
                ) : (
                  <Notice tone="error" title={fileError.kind === 'invalid' ? '路径非法' : '文件读取失败'}>
                    {fileError.message}
                  </Notice>
                )}
              </div>
            ) : isMarkdown ? (
              <div className="doc-preview">
                <Markdown text={content} />
              </div>
            ) : (
              <pre className="file-pre mono">{content}</pre>
            )}
          </>
        ) : (
          <div className="doc-body-centered">
            <Empty>从左侧选择一个文件</Empty>
          </div>
        )}
        <div className="file-viewer-foot muted small">
          代码文件编辑在 P1（编程模式）开放；文档请在「文档」里编辑
        </div>
      </section>
    </div>
  );
}
