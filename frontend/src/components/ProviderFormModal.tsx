import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Field, Modal, Spinner } from './ui';
import type { ModelProvider, ProviderApi, ProviderPreset } from '../types';

export interface ProviderFormValue {
  name: string;
  /** 仅新建态；空 = 后端按 name 生成 slug */
  id?: string;
  api: ProviderApi;
  baseUrl: string;
  /** 编辑态未改则原样为 `***`（后端视为不改） */
  apiKey: string;
  models: Array<{ id: string; name?: string }>;
  /** 保存成功后追加 POST /{id}/default {modelId: models[0].id} */
  makeDefault: boolean;
}

interface Row {
  id: string;
  name: string;
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ID_ERROR = '只允许小写字母、数字、连字符，首位不能是连字符，最长 32 位';
const URL_ERROR = '地址需以 http:// 或 https:// 开头';

const rows = (models: Array<{ id: string; name?: string }>): Row[] =>
  models.length ? models.map((m) => ({ id: m.id, name: m.name ?? '' })) : [{ id: '', name: '' }];

/** 新增 / 编辑供应商表单（docs/design/04_ui_ux_design.md §2.5.2）：全部校验就地红字、不发请求 */
export default function ProviderFormModal({
  open,
  mode = 'create',
  initial = null,
  presetKey = null,
  presets = [],
  submitting = false,
  serverError = null,
  idError = null,
  isCurrentDefault = false,
  firstProvider = false,
  /** 首启引导态（04 §2.7）：预设卡代替下拉、隐藏「保存后设为默认」、底部 跳过/测试/保存并设为默认 */
  onboarding = false,
  testing = false,
  testState = null,
  onTest,
  onSkip,
  onSubmit,
  onClose,
}: {
  open: boolean;
  mode?: 'create' | 'edit';
  initial?: ModelProvider | null;
  presetKey?: string | null;
  presets?: ProviderPreset[];
  submitting?: boolean;
  serverError?: string | null;
  idError?: string | null;
  isCurrentDefault?: boolean;
  firstProvider?: boolean;
  onboarding?: boolean;
  testing?: boolean;
  testState?: ReactNode;
  onTest?: (v: ProviderFormValue) => void;
  onSkip?: () => void;
  onSubmit: (v: ProviderFormValue) => void;
  onClose: () => void;
}) {
  const [pid, setPid] = useState('');
  const [name, setName] = useState('');
  const [api, setApi] = useState<ProviderApi>('openai-completions');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<Row[]>([{ id: '', name: '' }]);
  const [makeDefault, setMakeDefault] = useState(false);
  const [preset, setPreset] = useState('custom');
  const [touched, setTouched] = useState(false);
  const [snapshot, setSnapshot] = useState('');

  useEffect(() => {
    if (!open) return;
    const presetRow = presets.find((p) => p.preset === presetKey) ?? null;
    const next = {
      pid: mode === 'edit' && initial ? initial.id : (presetRow?.preset ?? ''),
      name: mode === 'edit' && initial ? initial.name : (presetRow?.name ?? ''),
      api: mode === 'edit' && initial ? initial.api : (presetRow?.api ?? 'openai-completions'),
      baseUrl: mode === 'edit' && initial ? initial.baseUrl : (presetRow?.baseUrl ?? ''),
      apiKey: mode === 'edit' && initial ? initial.apiKey : '',
      models: rows(mode === 'edit' && initial ? initial.models : (presetRow?.models ?? [])),
      makeDefault: mode === 'edit' ? isCurrentDefault : firstProvider,
      preset: mode === 'edit' ? (initial?.preset ?? 'custom') : (presetRow?.preset ?? 'custom'),
    };
    setPid(next.pid);
    setName(next.name);
    setApi(next.api);
    setBaseUrl(next.baseUrl);
    setApiKey(next.apiKey);
    setModels(next.models);
    setMakeDefault(next.makeDefault);
    setPreset(next.preset);
    setTouched(false);
    setSnapshot(JSON.stringify(next));
  }, [open, mode, initial, presetKey, presets, isCurrentDefault, firstProvider]);

  const applyPreset = (key: string) => {
    setPreset(key);
    const row = presets.find((p) => p.preset === key);
    if (!row) return;
    setPid(row.preset);
    setName(row.name);
    setApi(row.api);
    setBaseUrl(row.baseUrl);
    setModels(rows(row.models));
  };

  const current = JSON.stringify({ pid, name, api, baseUrl, apiKey, models, makeDefault, preset });
  const close = () => {
    if (current !== snapshot && !window.confirm('放弃未保存的修改？')) return;
    onClose();
  };

  const nameError = name.trim() && name.trim().length <= 64 ? null : '名称必填（1–64 字）';
  const pidError = pid.trim() && !ID_RE.test(pid.trim()) ? ID_ERROR : null;
  const urlError = /^https?:\/\//.test(baseUrl.trim()) ? null : URL_ERROR;
  const modelLines = useMemo(() => {
    const out: string[] = [];
    if (!models.length) out.push('至少填一个模型');
    else if (models.some((m) => !m.id.trim())) out.push('模型 id 必填');
    const ids = models.map((m) => m.id.trim()).filter(Boolean);
    const dup = ids.find((id, i) => ids.indexOf(id) !== i);
    if (dup) out.push(`模型 id 重复：${dup}`);
    return out;
  }, [models]);
  const invalid = Boolean(nameError || pidError || urlError || modelLines.length);

  const submit = () => {
    setTouched(true);
    if (invalid) return;
    onSubmit(formValue());
  };

  const formValue = (): ProviderFormValue => ({
    name: name.trim(),
    id: mode === 'create' ? pid.trim() || undefined : undefined,
    api,
    baseUrl: baseUrl.trim().replace(/\/+$/, ''),
    apiKey,
    models: models.map((m) => ({ id: m.id.trim(), name: m.name.trim() || undefined })),
    makeDefault,
  });

  /** 引导态「测试」：先过校验，再交给上层先保存后测（D-21） */
  const test = () => {
    setTouched(true);
    if (invalid) return;
    onTest?.(formValue());
  };

  const setRow = (index: number, patch: Partial<Row>) =>
    setModels(models.map((m, i) => (i === index ? { ...m, ...patch } : m)));

  return (
    <Modal
      open={open}
      wide
      title={onboarding ? '先配一个模型' : mode === 'create' ? '新增供应商' : `编辑供应商 · ${initial?.name ?? ''}`}
      onClose={onboarding ? onClose : close}
      footer={
        onboarding ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={onSkip} disabled={submitting || testing}>
              跳过
            </button>
            <span className="spacer" />
            <button type="button" className="btn btn-ghost" onClick={test} disabled={submitting || testing}>
              {testing ? <Spinner label="测试中" /> : '测试'}
            </button>
            <button type="button" className="btn btn-primary" onClick={submit} disabled={submitting || testing}>
              {submitting ? <Spinner label="保存中" /> : '保存并设为默认'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={close} disabled={submitting}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={submit} disabled={submitting}>
              {submitting ? <Spinner label="保存中" /> : mode === 'create' ? '添加' : '保存'}
            </button>
          </>
        )
      }
    >
      {onboarding ? (
        <>
          <p className="muted small">
            选一个供应商、填上 API Key，就能开始对话。也可以稍后在「设置 → 模型供应商」里配置。
          </p>
          {presets.length ? (
            <div className="preset-row">
              {presets.map((p) => (
                <button
                  key={p.preset}
                  type="button"
                  className={`preset-card ${preset === p.preset ? 'active' : ''}`}
                  onClick={() => applyPreset(p.preset)}
                >
                  <strong>{p.name}</strong>
                  <span className="mono small ellipsis" title={p.baseUrl}>
                    {p.baseUrl}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {!onboarding && mode === 'create' ? (
        <Field
          label="预设"
          hint={preset === 'custom' ? undefined : `已带入 ${presets.find((p) => p.preset === preset)?.name} 初值，可继续修改`}
        >
          <select className="input" value={preset} onChange={(e) => applyPreset(e.target.value)}>
            <option value="custom">自定义</option>
            {presets.map((p) => (
              <option key={p.preset} value={p.preset}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}

      <Field label="名称" error={name || touched ? nameError : null}>
        <input
          className="input"
          value={name}
          placeholder="我的模型"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>

      <Field
        label="标识"
        error={idError ?? (pid || touched ? pidError : null)}
        hint={mode === 'create' ? '留空 = 按名称生成；创建后不可修改' : '标识不可修改'}
      >
        <input
          className="input mono"
          value={pid}
          readOnly={mode === 'edit'}
          title={mode === 'edit' ? '标识不可修改' : undefined}
          placeholder="my-provider"
          onChange={(e) => setPid(e.target.value)}
        />
      </Field>

      <Field label="协议">
        <div className="row gap">
          {(['openai-completions', 'anthropic-messages'] as ProviderApi[]).map((value) => (
            <button
              key={value}
              type="button"
              className={`btn btn-chip ${api === value ? 'active' : ''}`}
              onClick={() => setApi(value)}
            >
              {value === 'openai-completions' ? 'openai' : 'anthropic'}
            </button>
          ))}
        </div>
      </Field>

      <Field label="Base URL" error={baseUrl || touched ? urlError : null}>
        <input
          className="input mono"
          value={baseUrl}
          placeholder={
            api === 'anthropic-messages' ? 'https://api.minimaxi.com/anthropic' : 'https://api.deepseek.com'
          }
          onChange={(e) => setBaseUrl(e.target.value)}
        />
      </Field>

      <Field
        label="API Key"
        hint={mode === 'edit' ? '保留 *** 表示不修改原 Key' : '可留空，之后再填'}
      >
        <input
          className="input mono"
          type="password"
          value={apiKey}
          placeholder={mode === 'edit' ? '***' : 'sk-...'}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setApiKey(e.target.value)}
        />
      </Field>

      <div className="field">
        <span className="field-label">模型清单</span>
        <div className="model-rows">
          {models.map((m, i) => (
            <div className="model-row" key={i}>
              <input
                className="input mono"
                value={m.id}
                placeholder="deepseek-chat"
                onChange={(e) => setRow(i, { id: e.target.value })}
              />
              <input
                className="input"
                value={m.name}
                placeholder="显示名（可选）"
                onChange={(e) => setRow(i, { name: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-ghost tiny"
                disabled={models.length === 1}
                onClick={() => setModels(models.filter((_, idx) => idx !== i))}
              >
                删除
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-ghost tiny"
          onClick={() => setModels([...models, { id: '', name: '' }])}
        >
          + 加一行
        </button>
        {modelLines.length ? <span className="field-error">{modelLines.join('；')}</span> : null}
      </div>

      {onboarding ? (
        <>
          <p className="onboarding-note">「测试」会先保存这条供应商</p>
          {testState ? <div className="test-state">{testState}</div> : null}
        </>
      ) : (
        <label className="row gap small">
          <input
            type="checkbox"
            checked={makeDefault}
            disabled={mode === 'edit' && isCurrentDefault}
            onChange={(e) => setMakeDefault(e.target.checked)}
          />
          保存后设为默认
        </label>
      )}

      {serverError ? <div className="err-text small">{serverError}</div> : null}
    </Modal>
  );
}
