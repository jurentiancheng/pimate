import { useCallback, useEffect, useState } from 'react';
import * as api from '../api';
import { redactProviderError } from '../format';
import { Badge } from './ui';
import ProviderFormModal, { type ProviderFormValue } from './ProviderFormModal';
import type { ModelProvider, ProviderPreset, ProviderTestResult } from '../types';

/**
 * 首次运行引导（docs/design/04_ui_ux_design.md §2.7，契约 docs/specs/10_desktop_packaging.md §9）。
 * 无后端改动：预设来自 GET /api/model-providers，「测试」先保存再测（D-21），
 * 「保存并设为默认」= POST/PATCH → POST /{id}/default，不拦测试结果。
 */
export default function OnboardingModal({
  open,
  onDone,
  onSkip,
  onClose,
}: {
  open: boolean;
  onDone: () => void;
  onSkip: () => void;
  onClose: () => void;
}) {
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [items, setItems] = useState<ModelProvider[]>([]);
  const [presetsError, setPresetsError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ProviderTestResult | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [idError, setIdError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setPresetsError(null);
    try {
      const data = await api.listModelProviders();
      setPresets(data.presets ?? []);
      setItems(data.items ?? []);
    } catch (e) {
      setPresetsError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  /** 保存供应商拿 id：已有同 id 就 PATCH，否则 POST（「测试」必须先有条目，D-21） */
  const persist = async (v: ProviderFormValue): Promise<ModelProvider> => {
    const body = { name: v.name, preset: v.id ?? null, api: v.api, baseUrl: v.baseUrl, apiKey: v.apiKey, models: v.models };
    if (v.id && items.some((p) => p.id === v.id)) return api.patchModelProvider(v.id, body);
    try {
      const created = await api.createModelProvider({ ...body, id: v.id });
      setItems((prev) => [...prev, created]);
      return created;
    } catch (e) {
      if ((e as api.ApiError).code !== 'PROVIDER_EXISTS') throw e;
      const patched = await api.patchModelProvider(v.id!, body);
      setItems((prev) => [...prev.filter((p) => p.id !== patched.id), patched]);
      return patched;
    }
  };

  const fail = (e: unknown) => {
    const err = e as api.ApiError;
    if (err.code === 'PROVIDER_EXISTS') setIdError(err.message);
    else if (err.code === 'PROVIDER_INVALID') setServerError(`保存失败 ${err.code}：${err.message}`);
    else setServerError(`保存失败 ${err.code ?? 'UNKNOWN'}：${err.message}`);
  };

  const onTest = async (v: ProviderFormValue) => {
    setTesting(true);
    setResult(null);
    setServerError(null);
    setIdError(null);
    try {
      const saved = await persist(v);
      try {
        setResult(await api.testModelProvider(saved.id));
      } catch (e) {
        const err = e as api.ApiError;
        // 接口级 401/403 交给全局横幅；其余按「失败」就地显示
        setResult(
          err.status === 401 || err.status === 403
            ? null
            : { ok: false, latencyMs: 0, errorMessage: err.message },
        );
        if (err.status === 401 || err.status === 403) setServerError(`测试失败 ${err.code}：${err.message}`);
      }
    } catch (e) {
      fail(e);
    } finally {
      setTesting(false);
    }
  };

  const onSave = async (v: ProviderFormValue) => {
    setSubmitting(true);
    setServerError(null);
    setIdError(null);
    try {
      const saved = await persist(v);
      await api.setDefaultModelProvider(saved.id, v.models[0]?.id);
      onDone();
    } catch (e) {
      fail(e);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ProviderFormModal
      open={open}
      onboarding
      presets={presets}
      submitting={submitting}
      testing={testing}
      serverError={serverError ?? (presetsError ? `预设加载失败：${presetsError}` : null)}
      idError={idError}
      onTest={(v) => void onTest(v)}
      onSubmit={(v) => void onSave(v)}
      onSkip={onSkip}
      onClose={onClose}
      testState={
        result ? (
          <>
            <Badge tone={result.ok ? 'ok' : 'error'}>{result.ok ? '连通' : '失败'}</Badge>
            <span className={result.ok ? undefined : 'err-text'}>
              {result.ok
                ? `${result.latencyMs}ms`
                : result.httpStatus
                  ? `HTTP ${result.httpStatus}${result.errorMessage ? ` · ${redactProviderError(result.errorMessage)}` : ''}`
                  : `网络错误 · ${redactProviderError(result.errorMessage ?? '')}`}
            </span>
          </>
        ) : null
      }
    />
  );
}
