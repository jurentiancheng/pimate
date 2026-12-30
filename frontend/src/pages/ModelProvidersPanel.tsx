import { useCallback, useEffect, useState } from 'react';
import * as api from '../api';
import { Badge, Empty, Notice, Spinner, Toggle } from '../components/ui';
import { PlusIcon, RefreshIcon, TrashIcon } from '../components/icons';
import ProviderFormModal, { type ProviderFormValue } from '../components/ProviderFormModal';
import type { ModelProvider, ModelProvidersResponse, ProviderPreset, ProviderTestResult } from '../types';

const apiLabel = (value: string) => (value === 'anthropic-messages' ? 'anthropic' : 'openai');

/** 失败信息渲染前再脱敏一次（双保险；后端已过 redact） */
const redact = (text: string) =>
  text
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{12,}/g, '$1***')
    .replace(/(PI_API_KEY\s*[=:]\s*)\S+/g, '$1***')
    .slice(0, 120);

/** 「模型供应商」tab（docs/design/04_ui_ux_design.md §2.5.1）：实例级配置，接口契约 docs/specs/09_model_providers.md */
export default function ModelProvidersPanel({ readOnly = false }: { readOnly?: boolean }) {
  const [data, setData] = useState<ModelProvidersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ProviderTestResult | null>>({});
  const [modelChoice, setModelChoice] = useState<Record<string, string>>({});

  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [formInitial, setFormInitial] = useState<ModelProvider | null>(null);
  const [formPreset, setFormPreset] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [idError, setIdError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      setData(await api.listModelProviders());
      setError(null);
    } catch (e) {
      const err = e as api.ApiError;
      setError({ title: `加载失败 ${err.code ?? 'UNKNOWN'}`, message: err.message });
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const items = data?.items ?? [];
  const presets: ProviderPreset[] = data?.presets ?? [];
  const defaults = { providerId: data?.defaultProviderId ?? null, modelId: data?.defaultModelId ?? null };
  const defaultProvider = items.find((p) => p.id === defaults.providerId) ?? null;

  const fail = (e: unknown, code: string) => {
    const err = e as api.ApiError;
    setError({ title: `${code} ${err.code ?? 'UNKNOWN'}`, message: err.message });
  };

  const toggle = async (p: ModelProvider, next: boolean) => {
    setBusy(p.id);
    setError(null);
    setNotice(null);
    try {
      await api.patchModelProvider(p.id, { enabled: next });
      setNotice(
        `${next ? '已启用' : '已停用'} ${p.name}` +
          (!next && p.isDefault ? '；默认已清除，会话回落 env 配置' : ''),
      );
      await load(true);
    } catch (e) {
      fail(e, '启停失败');
    } finally {
      setBusy(null);
    }
  };

  const makeDefault = async (p: ModelProvider, modelId: string) => {
    setBusy(p.id);
    setError(null);
    setNotice(null);
    try {
      const res = await api.setDefaultModelProvider(p.id, modelId);
      setNotice(`默认已切到 ${p.name} / ${res.defaultModelId}；已开空闲会话将重启`);
      await load(true);
    } catch (e) {
      fail(e, '设为默认失败');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (p: ModelProvider) => {
    if (
      !window.confirm(
        `删除供应商「${p.name}」？\n删除后默认供应商会被清空（会话回落 env 配置）；历史记录里的模型快照保留。`,
      )
    )
      return;
    setBusy(p.id);
    setError(null);
    setNotice(null);
    try {
      await api.deleteModelProvider(p.id);
      setNotice(`已删除 ${p.name}`);
      await load(true);
    } catch (e) {
      fail(e, '删除失败');
    } finally {
      setBusy(null);
    }
  };

  const test = async (p: ModelProvider) => {
    setTesting(p.id);
    setResults((prev) => ({ ...prev, [p.id]: null }));
    try {
      const res = await api.testModelProvider(p.id);
      setResults((prev) => ({ ...prev, [p.id]: res }));
    } catch (e) {
      // 接口级 401/403 交给全局横幅，卡片上不写假结果
      const err = e as api.ApiError;
      if (err.status === 401 || err.status === 403) setError({ title: `测试失败 ${err.code}`, message: err.message });
      else setResults((prev) => ({ ...prev, [p.id]: { ok: false, latencyMs: 0, errorMessage: err.message } }));
    } finally {
      setTesting(null);
    }
  };

  const openCreate = (preset: string | null) => {
    setFormMode('create');
    setFormInitial(null);
    setFormPreset(preset);
    setServerError(null);
    setIdError(null);
    setFormOpen(true);
  };

  const openEdit = (p: ModelProvider) => {
    setFormMode('edit');
    setFormInitial(p);
    setFormPreset(null);
    setServerError(null);
    setIdError(null);
    setFormOpen(true);
  };

  const submitForm = async (v: ProviderFormValue) => {
    setSubmitting(true);
    setServerError(null);
    setIdError(null);
    let saved: ModelProvider | null = null;
    try {
      saved =
        formMode === 'create'
          ? await api.createModelProvider({
              id: v.id,
              name: v.name,
              preset: formPreset,
              api: v.api,
              baseUrl: v.baseUrl,
              apiKey: v.apiKey,
              models: v.models,
            })
          : await api.patchModelProvider(formInitial!.id, {
              name: v.name,
              api: v.api,
              baseUrl: v.baseUrl,
              apiKey: v.apiKey,
              models: v.models,
            });
      if (v.makeDefault) {
        try {
          await api.setDefaultModelProvider(saved.id, v.models[0]?.id);
        } catch (e) {
          setServerError(`已保存，但设为默认失败：${(e as Error).message}`);
          await load(true);
          return;
        }
      }
      setFormOpen(false);
      setNotice(`${formMode === 'create' ? '已添加' : '已保存'} ${v.name}`);
      await load(true);
    } catch (e) {
      const err = e as api.ApiError;
      if (err.code === 'PROVIDER_EXISTS') setIdError(err.message);
      else if (err.code === 'PROVIDER_INVALID') setServerError(`保存失败 ${err.code}：${err.message}`);
      else if (err.code === 'PROVIDERS_UNAVAILABLE')
        setServerError(`保存失败 ${err.code}：${err.message}（配置文件读写失败，默认未改变）`);
      else setServerError(`保存失败 ${err.code ?? 'UNKNOWN'}：${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const modelFor = (p: ModelProvider) =>
    modelChoice[p.id] ?? (p.isDefault && defaults.modelId ? defaults.modelId : (p.models[0]?.id ?? ''));

  const testState = (p: ModelProvider) => {
    if (testing === p.id) {
      return (
        <div className="test-state">
          <Spinner label={`正在测试 ${p.baseUrl}`} />
        </div>
      );
    }
    const res = results[p.id];
    if (!res) return null;
    const message = res.errorMessage ? redact(res.errorMessage) : '';
    return (
      <div className="test-state">
        <Badge tone={res.ok ? 'ok' : 'error'}>{res.ok ? '连通' : '失败'}</Badge>
        <span className={res.ok ? undefined : 'err-text'}>
          {res.ok
            ? `${res.latencyMs}ms`
            : res.httpStatus
              ? `HTTP ${res.httpStatus}${message ? ` · ${message}` : ''}`
              : `网络错误 · ${message}`}
        </span>
      </div>
    );
  };

  return (
    <div className="embed-page">
      <div className="row gap embed-toolbar">
        <Badge tone="warn">实例级配置</Badge>
        {defaultProvider ? (
          <Badge tone="ok">
            默认：{defaultProvider.name} / {defaults.modelId}
          </Badge>
        ) : (
          <Badge tone="neutral">未设默认</Badge>
        )}
        <span className="spacer" />
        <button type="button" className="btn btn-ghost" onClick={() => void load()} disabled={loading}>
          <RefreshIcon /> 刷新
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={readOnly}
          title={readOnly ? '需要写权限' : undefined}
          onClick={() => openCreate(null)}
        >
          <PlusIcon /> 新增供应商
        </button>
      </div>

      {error ? (
        <Notice tone="error" title={error.title} onClose={() => setError(null)}>
          {error.message}
          <div className="row gap">
            <button type="button" className="btn btn-ghost tiny" onClick={() => void load()}>
              重试
            </button>
          </div>
        </Notice>
      ) : null}
      {notice ? (
        <Notice tone="ok" onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}

      {presets.length ? (
        <div className="preset-row">
          {presets.map((preset) => {
            const added = items.some((i) => i.id === preset.preset);
            return (
              <div className="preset-card" key={preset.preset}>
                <strong>{preset.name}</strong>
                <div className="row gap small">
                  <Badge tone="neutral">{apiLabel(preset.api)}</Badge>
                  <span className="mono small ellipsis" title={preset.baseUrl}>
                    {preset.baseUrl}
                  </span>
                </div>
                <div className="muted small">
                  {preset.models.length} 个模型：
                  {preset.models.slice(0, 2).map((m) => m.id).join('、')}
                </div>
                {added ? (
                  <button type="button" className="btn btn-chip" disabled>
                    已添加
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary tiny"
                    disabled={readOnly}
                    title={readOnly ? '需要写权限' : undefined}
                    onClick={() => openCreate(preset.preset)}
                  >
                    添加
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      <section className="item-list">
        {loading ? (
          <>
            <div className="item-card skeleton" style={{ height: 96 }} />
            <div className="item-card skeleton" style={{ height: 96 }} />
          </>
        ) : null}

        {!loading && items.length === 0 ? (
          <Empty>
            还没有供应商
            <div className="muted small">
              {readOnly ? '需要写权限用户添加' : '从上面的预设添加，或点「+ 新增供应商」'}
            </div>
          </Empty>
        ) : null}

        {items.map((p) => {
          const testTitle = readOnly
            ? '需要写权限'
            : p.apiKey !== '***'
              ? '先填写 API Key'
              : undefined;
          return (
            <article key={p.id} className={`item-card ${p.enabled ? '' : 'is-off'}`}>
              <div className="item-head">
                <span className="item-name" title={p.name}>
                  {p.name}
                </span>
                {p.isDefault ? <Badge tone="ok">默认</Badge> : null}
                <Badge tone="neutral">{apiLabel(p.api)}</Badge>
                {p.enabled ? null : <Badge tone="neutral">已停用</Badge>}
                <span className="spacer" />
                <span title={readOnly ? '需要写权限' : undefined}>
                  <Toggle
                    checked={p.enabled}
                    disabled={readOnly || busy === p.id}
                    label={`切换 ${p.name} 启停`}
                    onChange={(next) => void toggle(p, next)}
                  />
                </span>
              </div>

              <dl className="item-meta">
                <div className="meta-row">
                  <dt>标识</dt>
                  <dd className="mono">{p.id}</dd>
                </div>
                <div className="meta-row">
                  <dt>端点</dt>
                  <dd className="mono ellipsis" title={p.baseUrl}>
                    {p.baseUrl}
                  </dd>
                </div>
                <div className="meta-row">
                  <dt>Key</dt>
                  <dd className="mono">{p.apiKey === '***' ? '***' : '未填写'}</dd>
                </div>
                <div className="meta-row">
                  <dt>默认模型</dt>
                  <dd>
                    <div className="row gap">
                      <select
                        className="provider-model-select"
                        value={modelFor(p)}
                        onChange={(e) => setModelChoice({ ...modelChoice, [p.id]: e.target.value })}
                      >
                        {p.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id}
                          </option>
                        ))}
                      </select>
                      {p.isDefault ? (
                        <button type="button" className="btn btn-ghost tiny" disabled>
                          已设为默认
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-ghost tiny"
                          disabled={readOnly || busy === p.id}
                          title={readOnly ? '需要写权限' : undefined}
                          onClick={() => void makeDefault(p, modelFor(p))}
                        >
                          设为默认
                        </button>
                      )}
                    </div>
                  </dd>
                </div>
              </dl>

              <div className="item-foot provider-actions">
                <button
                  type="button"
                  className="btn btn-ghost tiny"
                  disabled={readOnly || busy === p.id || testing === p.id || p.apiKey !== '***'}
                  title={testTitle}
                  onClick={() => void test(p)}
                >
                  {testing === p.id ? '测试中…' : '测试'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost tiny"
                  disabled={readOnly}
                  title={readOnly ? '需要写权限' : undefined}
                  onClick={() => openEdit(p)}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="btn btn-ghost tiny danger"
                  disabled={readOnly || busy === p.id}
                  title={readOnly ? '需要写权限' : undefined}
                  onClick={() => void remove(p)}
                >
                  <TrashIcon /> 删除
                </button>
              </div>
              {testState(p)}
            </article>
          );
        })}
      </section>

      <ProviderFormModal
        open={formOpen}
        mode={formMode}
        initial={formInitial}
        presetKey={formPreset}
        presets={presets}
        submitting={submitting}
        serverError={serverError}
        idError={idError}
        isCurrentDefault={Boolean(formInitial?.isDefault)}
        firstProvider={items.length === 0}
        onSubmit={(v) => void submitForm(v)}
        onClose={() => setFormOpen(false)}
      />
    </div>
  );
}
