/**
 * 渠道账号管理 —— 渠道配置模块主栏
 *
 * 卡片式账号列表 + 新增/编辑弹窗 + 连接测试。
 * 渠道下拉 / 投放模式 / 凭证字段全部由主进程 descriptor（registry 镜像）驱动渲染，
 * 新增渠道后此处零改动。凭证加密存主进程 SQLite，界面只显示掩码。
 */
import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from '@/components/ui/Toast';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { useChannelAccountsStore } from '@/store/channel-accounts';
import { MODE_LABEL } from '@/services/publish/registry';
import { PlatformIcon } from '@/components/online-ops/Common';
import type {
  ChannelAccount,
  ChannelAccountInput,
  ChannelAccountMode,
  ChannelDescriptor,
  ChannelPlatform,
} from '../../../electron/shared/contract';

const inputCls =
  'w-full h-9 bg-white border border-slate-200 rounded-lg px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition-colors';

/* ------------------------------ 账号表单弹窗 ------------------------------ */

function AccountModal({
  descriptors,
  editing,
  onClose,
  onSave,
}: {
  descriptors: ChannelDescriptor[];
  editing: ChannelAccount | null;
  onClose: () => void;
  onSave: (input: ChannelAccountInput) => Promise<void>;
}) {
  const [platform, setPlatform] = useState<ChannelPlatform>(
    editing?.platform ?? 'OfficialAccount'
  );
  const [name, setName] = useState(editing?.name ?? '');
  const [mode, setMode] = useState<ChannelAccountMode>(
    editing?.mode ?? 'semi-auto'
  );
  /** 凭证值：编辑时回填掩码，用户不改则保留旧值（主进程合并） */
  const [cred, setCred] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const meta = descriptors.find((d) => d.platform === platform);
  useEffect(() => {
    setMode(editing?.mode ?? meta?.defaultMode ?? 'semi-auto');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform]);

  const submit = async () => {
    if (!name.trim()) {
      toast.error('请填写账号名称');
      return;
    }
    // api 模式必填校验（与主进程 validateCredentials 语义一致）；编辑时未改字段沿用旧值，跳过
    if (mode === 'api' && meta) {
      const missing = meta.fields.find((f) => !cred[f.key] || cred[f.key].includes('•'));
      if (missing && !editing) {
        toast.error(`请填写 ${missing.label}`);
        return;
      }
    }
    setSaving(true);
    try {
      await onSave({
        id: editing?.id,
        platform,
        name: name.trim(),
        mode,
        credentials: cred,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-100 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
          <h4 className="font-bold text-slate-900 text-sm">
            {editing ? '编辑渠道账号' : '新增渠道账号'}
          </h4>
          <button onClick={onClose} className="p-1.5 hover:bg-white rounded-lg text-slate-400">
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">渠道</label>
              <select
                value={platform}
                onChange={(e) => {
                  setPlatform(e.target.value as ChannelPlatform);
                  setCred({});
                }}
                disabled={!!editing}
                className={cn(inputCls, !!editing && 'bg-slate-50 text-slate-400')}
              >
                {descriptors.map((d) => (
                  <option key={d.platform} value={d.platform}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                账号名称
              </label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：XX瓷砖官方号"
                className={inputCls}
              />
            </div>
          </div>

          {/* 投放模式（descriptor.modes 驱动） */}
          {meta && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">投放模式</label>
              <div className="flex gap-2">
                {meta.modes.map((m) => (
                  <button
                    key={m}
                    onClick={() => setMode(m)}
                    className={cn(
                      'flex-1 px-3 py-2 rounded-lg border text-xs font-bold transition-all',
                      mode === m
                        ? 'bg-blue-50 border-blue-300 text-blue-700'
                        : 'bg-white border-slate-200 text-slate-400 hover:border-slate-300'
                    )}
                  >
                    {MODE_LABEL[m]}
                    {m === 'api' && !meta.capabilities.apiPublish && (
                      <span className="ml-1 text-[10px] text-amber-500">需资质</span>
                    )}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-400">{meta.tierDesc}</p>
            </div>
          )}

          {/* 凭证字段（descriptor.fields 驱动） */}
          {meta && meta.fields.length > 0 && (
            <div className="space-y-3 p-4 rounded-xl bg-slate-50 border border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                  <Link2 size={11} />
                  API 凭证（{mode === 'api' ? '直投必需' : 'API 模式下使用'}）
                </p>
                {meta.credentialHelp && (
                  <button
                    onClick={() =>
                      void bridge.browser.open(meta.credentialHelp!.url, meta.label)
                    }
                    className="shrink-0 inline-flex items-center gap-1 h-6 px-2 rounded-md border border-blue-200 bg-blue-50 text-blue-600 text-[10px] font-bold hover:bg-blue-100 transition-colors"
                  >
                    <ExternalLink size={10} />
                    去平台获取
                  </button>
                )}
              </div>
              {meta.credentialHelp?.hint && (
                <p className="text-[10px] text-slate-400">{meta.credentialHelp.hint}</p>
              )}
              {meta.fields.map((f) => (
                <div key={f.key}>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {f.label}
                  </label>
                  <input
                    value={
                      editing?.credentialPreview[f.key] && !cred[f.key]
                        ? editing.credentialPreview[f.key]
                        : cred[f.key] ?? ''
                    }
                    onChange={(e) => setCred((c) => ({ ...c, [f.key]: e.target.value }))}
                    placeholder={f.placeholder}
                    className={cn(inputCls, 'font-mono text-xs')}
                    autoComplete="off"
                  />
                </div>
              ))}
              {editing && (
                <p className="text-[10px] text-slate-400">
                  凭证已加密存储；留空或保持掩码不变则沿用原值
                </p>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-slate-50/50 border-t border-slate-100 flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100"
          >
            取消
          </button>
          <button
            onClick={() => void submit()}
            disabled={saving}
            className="flex-1 px-4 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 shadow-lg shadow-blue-500/20 disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            保存
          </button>
        </div>
      </motion.div>
    </div>
  );
}

/* ------------------------------ 主组件 ------------------------------ */

export default function AccountManager() {
  const { accounts, descriptors, loaded, load, save, remove, test } =
    useChannelAccountsStore();
  const [modal, setModal] = useState<{ open: boolean; editing: ChannelAccount | null }>({
    open: false,
    editing: null,
  });
  const [testingId, setTestingId] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  const onTest = async (id: string) => {
    setTestingId(id);
    try {
      const r = await test(id);
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    } catch (e) {
      toast.error(`测试失败：${(e as Error).message}`);
    } finally {
      setTestingId(null);
    }
  };

  const onSave = async (input: ChannelAccountInput) => {
    try {
      await save(input);
      toast.success('渠道账号已保存（凭证加密存储）');
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
          <Link2 size={15} className="text-blue-600" />
          渠道账号
          <span className="px-1.5 py-0.5 bg-slate-900 text-white text-[10px] font-bold rounded">
            {accounts.length}
          </span>
        </h3>
        <button
          onClick={() => setModal({ open: true, editing: null })}
          className="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 bg-blue-600 text-white rounded-lg text-xs font-bold hover:bg-blue-700 transition-colors"
        >
          <Plus size={13} />
          新增账号
        </button>
      </div>

      {accounts.length === 0 ? (
        <div className="py-8 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50">
          <p className="text-xs text-slate-400">
            还没有配置渠道账号，新增一个即可在运营排期中投放
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {accounts.map((a) => {
            const meta = descriptors.find((d) => d.platform === a.platform);
            return (
              <div
                key={a.id}
                className="flex items-center gap-3 p-3.5 rounded-xl border border-slate-200 bg-white hover:border-blue-200 transition-all"
              >
                <PlatformIcon platform={a.platform} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-bold text-slate-800">{a.name}</p>
                    <span className="px-1.5 py-0.5 bg-slate-900 text-white text-[10px] font-bold rounded">
                      {meta?.label ?? a.platform}
                    </span>
                    <span
                      className={cn(
                        'px-1.5 py-0.5 text-[10px] font-bold rounded border',
                        a.mode === 'api'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                      )}
                    >
                      {MODE_LABEL[a.mode]}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 mt-1 text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                      {a.status === 'connected' ? (
                        <>
                          <CheckCircle2 size={11} className="text-emerald-500" />
                          <span className="text-emerald-600 font-medium">已连接</span>
                        </>
                      ) : a.status === 'expired' ? (
                        <>
                          <XCircle size={11} className="text-rose-500" />
                          <span className="text-rose-600 font-medium">凭证失效</span>
                        </>
                      ) : (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                          未验证
                        </>
                      )}
                    </span>
                    {Object.entries(a.credentialPreview).map(([k, v]) => (
                      <span key={k} className="font-mono">
                        {k}: {v}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => void onTest(a.id)}
                    disabled={testingId === a.id}
                    className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-blue-600 hover:border-blue-200 hover:bg-blue-50 transition-all"
                    title="测试连接"
                  >
                    {testingId === a.id ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <RefreshCw size={13} />
                    )}
                  </button>
                  <button
                    onClick={() => setModal({ open: true, editing: a })}
                    className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-all"
                    title="编辑"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    onClick={() => {
                      remove(a.id);
                      toast.info('已删除渠道账号');
                    }}
                    className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition-all"
                    title="删除"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AnimatePresence>
        {modal.open && (
          <AccountModal
            descriptors={descriptors}
            editing={modal.editing}
            onClose={() => setModal({ open: false, editing: null })}
            onSave={onSave}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
