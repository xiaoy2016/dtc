import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Key,
  Loader2,
  ScanText,
  XCircle,
} from 'lucide-react';
import { bridge } from '@/lib/bridge';
import {
  PROVIDER_LABEL,
  useSettingsStore,
  type AISettings,
} from '@/store/settings';
import { testConnection } from '@/services/llm';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import type { LLMProviderId } from '../../../electron/shared/contract';

const PROVIDERS = Object.keys(PROVIDER_LABEL) as LLMProviderId[];

function Section({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100">
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        {desc && <p className="mt-1 text-xs text-slate-400">{desc}</p>}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-600 mb-1.5">{label}</label>
      {children}
      {hint && <p className="mt-1.5 text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

const inputCls =
  'w-full h-9 bg-white border border-slate-200 rounded-lg px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition-colors';

const btnCls =
  'h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 transition-colors whitespace-nowrap disabled:opacity-50';

export default function SettingsView() {
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const setProvider = useSettingsStore((s) => s.setProvider);
  const loadKeyStatus = useSettingsStore((s) => s.loadKeyStatus);
  const saveApiKey = useSettingsStore((s) => s.saveApiKey);
  const clearApiKey = useSettingsStore((s) => s.clearApiKey);

  const [showKey, setShowKey] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<{
    available: boolean;
    reason?: string;
  } | null>(null);

  useEffect(() => {
    void bridge.ocr.isAvailable().then(setOcrStatus);
  }, []);

  const set = (patch: Partial<AISettings>) => updateSettings(patch);

  const onSaveKey = async () => {
    if (!keyInput.trim()) {
      toast.error('请填写 API Key');
      return;
    }
    setSavingKey(true);
    try {
      await saveApiKey(keyInput);
      setKeyInput('');
      setEditingKey(false);
      setShowKey(false);
      toast.success('API Key 已加密保存到本机');
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
    } finally {
      setSavingKey(false);
    }
  };

  const onClearKey = async () => {
    try {
      await clearApiKey();
      setKeyInput('');
      toast.success('已清除 API Key');
    } catch (e) {
      toast.error(`清除失败：${(e as Error).message}`);
    }
  };

  const onTest = async () => {
    if (!settings.apiKeyConfigured) {
      toast.error('请先配置 API Key');
      return;
    }
    setTesting(true);
    try {
      const reply = await testConnection();
      toast.success(`连接成功：${reply}`);
    } catch (e) {
      toast.error(`连接失败：${(e as Error).message}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-4">
      {/* 模型服务 */}
      <Section title="AI 模型服务" desc="用于截图线索的意向分析与话术生成，API Key 仅保存在本机">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Field label="服务商">
              <select
                value={settings.provider}
                onChange={(e) => setProvider(e.target.value as LLMProviderId)}
                className={inputCls}
              >
                {PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_LABEL[p]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="模型名称">
              <input
                value={settings.model}
                onChange={(e) => set({ model: e.target.value })}
                placeholder="deepseek-chat"
                className={inputCls}
              />
            </Field>
          </div>

          <Field
            label="API Key"
            hint={
              settings.apiKeyConfigured
                ? '已加密保存在本机（系统安全存储），不回显原文'
                : '仅保存在本机，经系统安全存储加密，不会明文落盘'
            }
          >
            {settings.apiKeyConfigured && !editingKey ? (
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Key size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={settings.apiKeyPreview}
                    readOnly
                    className={cn(inputCls, 'pl-9 font-mono text-slate-500')}
                  />
                </div>
                <button
                  onClick={() => setEditingKey(true)}
                  className={btnCls}
                  type="button"
                >
                  更换
                </button>
                <button onClick={onClearKey} className={btnCls} type="button">
                  清除
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Key size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    placeholder={settings.provider === 'deepseek' ? 'sk-...' : '填写服务商 API Key'}
                    className={cn(inputCls, 'pl-9 pr-9 font-mono')}
                    autoComplete="off"
                  />
                  <button
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    type="button"
                  >
                    {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                <button
                  onClick={onSaveKey}
                  disabled={savingKey}
                  className={cn(btnCls, 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800')}
                  type="button"
                >
                  {savingKey ? '保存中…' : '保存'}
                </button>
                {settings.apiKeyConfigured && (
                  <button
                    onClick={() => {
                      setEditingKey(false);
                      setKeyInput('');
                    }}
                    className={btnCls}
                    type="button"
                  >
                    取消
                  </button>
                )}
              </div>
            )}
          </Field>

          {settings.provider === 'custom' && (
            <Field label="接口地址（Base URL）" hint="OpenAI 兼容端点，如 https://api.siliconflow.cn/v1">
              <input
                value={settings.baseUrl}
                onChange={(e) => set({ baseUrl: e.target.value })}
                placeholder="https://..."
                className={inputCls}
              />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-4">
            <Field label="温度（Temperature）" hint="分析任务建议 0.1-0.4，越低越稳定">
              <input
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={settings.temperature}
                onChange={(e) => set({ temperature: Number(e.target.value) })}
                className={inputCls}
              />
            </Field>
            <Field label="最大 Tokens">
              <input
                type="number"
                min={256}
                max={32768}
                step={256}
                value={settings.maxTokens}
                onChange={(e) => set({ maxTokens: Number(e.target.value) })}
                className={inputCls}
              />
            </Field>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              onClick={onTest}
              disabled={testing}
              className={cn(
                'inline-flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-medium transition-colors',
                testing
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  : 'bg-blue-600 text-white hover:bg-blue-700'
              )}
            >
              {testing && <Loader2 size={14} className="animate-spin" />}
              {testing ? '测试中…' : '测试连接'}
            </button>
            <span className="text-[11px] text-slate-400">
              DeepSeek Key 获取：platform.deepseek.com
            </span>
          </div>
        </div>
      </Section>

      {/* 本地 OCR */}
      <Section title="本地 OCR（系统级）" desc="截图文字识别使用 macOS Vision 框架，完全本地运行、无需密钥">
        <div
          className={cn(
            'flex items-start gap-3 p-4 rounded-xl border',
            ocrStatus?.available
              ? 'bg-emerald-50/60 border-emerald-100'
              : 'bg-amber-50/60 border-amber-100'
          )}
        >
          <div
            className={cn(
              'w-8 h-8 rounded-lg flex items-center justify-center shrink-0',
              ocrStatus?.available
                ? 'bg-emerald-100 text-emerald-600'
                : 'bg-amber-100 text-amber-600'
            )}
          >
            {ocrStatus === null ? (
              <Loader2 size={15} className="animate-spin" />
            ) : ocrStatus.available ? (
              <CheckCircle2 size={15} />
            ) : (
              <XCircle size={15} />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-800">
              {ocrStatus === null
                ? '检测中…'
                : ocrStatus.available
                  ? '系统 OCR 可用（macOS Vision · 离线）'
                  : '系统 OCR 不可用'}
            </p>
            {ocrStatus && !ocrStatus.available && ocrStatus.reason && (
              <p className="mt-1 text-[11px] text-amber-700 leading-5 break-all">
                {ocrStatus.reason}
              </p>
            )}
            <p className="mt-1.5 text-[11px] text-slate-400 flex items-center gap-1">
              <ScanText size={11} />
              支持中文 + 英文混合识别，识别过程不联网
            </p>
          </div>
        </div>
      </Section>

      {/* 使用说明 */}
      <Section title="使用流程">
        <ol className="space-y-2.5 text-xs text-slate-600 leading-5 list-decimal pl-4">
          <li>
            在抖音 App / 网页端打开自己账号的作品评论区，截图（尽量完整、清晰，避免深色模式）
          </li>
          <li>进入「智能获客」页，Cmd+V 粘贴截图（支持批量），点击「批量识别」</li>
          <li>系统先本地 OCR 识别文字，再交给 AI 分析装修意向并生成建议话术</li>
          <li>勾选有价值的线索「存入线索池」，后续跟进</li>
        </ol>
      </Section>
    </div>
  );
}
