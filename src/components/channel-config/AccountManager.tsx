/**
 * 渠道账号管理 —— 渠道配置模块主栏
 *
 * 卡片式账号列表 + 新增/编辑弹窗 + 扫码验证。
 * 验证方式统一为手机扫码（BrowserView 打开平台登录页），不记录账号密码；
 * 测试登录成功后验证状态即「已验证」。渠道下拉由主进程 descriptor（registry 镜像）驱动，
 * 新增渠道后此处零改动。
 */
import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Eraser,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from '@/components/ui/Toast';
import { Modal } from '@/components/ui/Modal';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { useChannelAccountsStore } from '@/store/channel-accounts';
import { MODE_LABEL } from '@/services/publish/registry';
import { PlatformIcon } from '@/components/online-ops/Common';
import type {
  ChannelAccount,
  ChannelAccountInput,
  ChannelDescriptor,
  ChannelPlatform,
  ChannelSessionSnapshot,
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
  const [saving, setSaving] = useState(false);
  /** 凭证表单状态（明文，只在保存时传一次） */
  const [credentials, setCredentials] = useState<Record<string, string>>(() => {
    if (editing?.credentialPreview) {
      // 编辑时用掩码值填充（保存时主进程会识别掩码并保留原值）
      return { ...editing.credentialPreview };
    }
    return {};
  });

  const currentDesc = descriptors.find((d) => d.platform === platform);
  const defaultMode = currentDesc?.defaultMode ?? 'semi-auto';
  const hasApiFields = currentDesc?.fields && currentDesc.fields.length > 0;
  const help = currentDesc?.credentialHelp;

  const submit = async () => {
    if (!name.trim()) {
      toast.error('请填写账号名称');
      return;
    }
    if (hasApiFields && defaultMode === 'api') {
      const missing = currentDesc!.fields.filter(
        (f) => !credentials[f.key]?.trim() || credentials[f.key].includes('•')
      );
      if (missing.length > 0) {
        toast.error(`请填写：${missing.map((m) => m.label).join('、')}`);
        return;
      }
    }

    setSaving(true);
    try {
      await onSave({
        id: editing?.id,
        platform,
        name: name.trim(),
        mode: defaultMode,
        credentials: hasApiFields ? credentials : {},
      });
      onClose();
    } catch {
      // 错误已在 onSave 中 toast；保持弹窗打开，用户可直接改后重试
    } finally {
      setSaving(false);
    }
  };

  const updateCred = (key: string, value: string) => {
    setCredentials((prev) => ({ ...prev, [key]: value }));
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
                onChange={(e) => setPlatform(e.target.value as ChannelPlatform)}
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

          {/* API 凭证输入区（仅 api 模式渠道显示） */}
          {hasApiFields && defaultMode === 'api' && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5">
                <div className="w-1 h-3.5 bg-blue-500 rounded-full" />
                <p className="text-xs font-bold text-slate-700">API 凭证</p>
              </div>
              {currentDesc!.fields.map((field) => (
                <div key={field.key}>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">
                    {field.label}
                  </label>
                  <input
                    type={field.secret ? 'password' : 'text'}
                    value={credentials[field.key] ?? ''}
                    onChange={(e) => updateCred(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    className={inputCls}
                    autoComplete="off"
                  />
                </div>
              ))}

              {/* 配置指引 */}
              {help && (
                <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-100 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold text-blue-700">配置指引</p>
                    <a
                      href={help.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-[11px] text-blue-600 hover:underline"
                    >
                      打开公众平台 ↗
                    </a>
                  </div>
                  {help.setupSteps && help.setupSteps.length > 0 && (
                    <ol className="text-[11px] text-blue-700/90 leading-5 list-decimal list-inside space-y-0.5">
                      {help.setupSteps.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                  )}
                  {help.ipWhitelistHint && (
                    <div className="pt-1.5 border-t border-blue-100/70">
                      <p className="text-[11px] text-amber-700 leading-4">
                        ⚠️ {help.ipWhitelistHint}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 半自动模式提示 */}
          {defaultMode === 'semi-auto' && (
            <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-100">
              <p className="text-[11px] text-amber-700 leading-4">
                统一采用手机扫码方式确认登录，无需记录账号密码。保存后点击账号卡片的「扫码验证」，
                登录成功即标记为已验证。
              </p>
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
  const { accounts, descriptors, loaded, error, load, save, remove, test } =
    useChannelAccountsStore();
  const [modal, setModal] = useState<{ open: boolean; editing: ChannelAccount | null }>({
    open: false,
    editing: null,
  });
  const [testingId, setTestingId] = useState<string | null>(null);
  /** 待删除的账号（二次确认弹窗） */
  const [deleting, setDeleting] = useState<ChannelAccount | null>(null);
  const [removing, setRemoving] = useState(false);
  /* ---------- OP-26：账号会话（浏览器数据）监控 ---------- */
  const [snapshots, setSnapshots] = useState<Record<string, ChannelSessionSnapshot>>({});
  const [probingId, setProbingId] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  /** 拉取各账号的 Cookie 快照（无窗口，零打扰） */
  const loadSnapshots = async (list: ChannelAccount[]) => {
    try {
      const entries = await Promise.all(
        list.map(async (a) => [a.id, await bridge.channel.sessionSnapshot(a.id)] as const)
      );
      setSnapshots(Object.fromEntries(entries));
    } catch {
      // 快照失败不影响主流程
    }
  };

  useEffect(() => {
    if (loaded && accounts.length) void loadSnapshots(accounts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, accounts]);

  /** IPC 报错提示（含主进程未更新时的重启指引） */
  const ipcError = (prefix: string, e: unknown) => {
    const msg = (e as Error).message ?? String(e);
    if (msg.includes('No handler registered')) {
      toast.error(`${prefix}失败：请重启应用（主进程未包含会话监控模块）`);
    } else {
      toast.error(`${prefix}失败：${msg}`);
    }
  };

  /** 深度探测：隐形窗口校验登录态（有效复用 / 失效降级 expired + 清残留） */
  const onProbeSession = async (id: string) => {
    setProbingId(id);
    try {
      const r = await bridge.channel.sessionProbe(id);
      if (r.loggedIn) toast.success('登录态有效，投放脚本可直接复用（无需重新扫码）');
      else toast.info(r.message);
      await load();
      await loadSnapshots(accounts);
    } catch (e) {
      ipcError('会话检测', e);
    } finally {
      setProbingId(null);
    }
  };

  /** 维护：清理该账号的浏览器会话数据（验证状态一并取消，下次扫码干净起步） */
  const onClearSession = async (id: string) => {
    try {
      const r = await bridge.channel.sessionClear(id);
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
      await load();
      await loadSnapshots(accounts);
    } catch (e) {
      ipcError('清理', e);
    }
  };

  const onTest = async (id: string) => {
    setTestingId(id);
    try {
      const r = await test(id);
      if (r.ok) toast.success(r.message);
      else if (r.browserOpened) {
        toast.info(r.message);
      } else toast.error(r.message);
    } catch (e) {
      toast.error(`测试失败：${(e as Error).message}`);
    } finally {
      setTestingId(null);
    }
  };

  /** 保存：同渠道同名去重（CH-04）；失败向上抛出，弹窗保持打开（CH-02） */
  const onSave = async (input: ChannelAccountInput) => {
    const dup = accounts.find(
      (a) =>
        a.platform === input.platform &&
        a.name === input.name.trim() &&
        a.id !== input.id
    );
    if (dup) {
      toast.error('该渠道下已存在同名账号，请换个名称');
      throw new Error('duplicate account name');
    }
    try {
      await save(input);
    } catch (e) {
      toast.error(`保存失败：${(e as Error).message}`);
      throw e;
    }
    toast.success('渠道账号已保存');
  };

  /** 删除：确认弹窗内执行，成功才提示（CH-01） */
  const onConfirmDelete = async () => {
    if (!deleting || removing) return;
    setRemoving(true);
    try {
      await remove(deleting.id);
      toast.success('已删除渠道账号');
    } catch (e) {
      toast.error(`删除失败：${(e as Error).message}`);
    } finally {
      setRemoving(false);
      setDeleting(null);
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

      {error && (
        <div className="mb-4 flex items-center justify-between gap-3 p-3 rounded-xl bg-rose-50 border border-rose-200">
          <p className="text-xs text-rose-600">渠道配置加载失败：{error}</p>
          <button
            onClick={() => void load()}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 h-7 rounded-lg bg-white border border-rose-200 text-xs font-bold text-rose-600 hover:bg-rose-100 transition-colors"
          >
            <RefreshCw size={11} />
            重试
          </button>
        </div>
      )}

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
            const snap = snapshots[a.id];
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
                  <div className="flex items-center gap-3 mt-1 text-[11px] text-slate-400 flex-wrap">
                    <span className="flex items-center gap-1">
                      {a.status === 'connected' ? (
                        <>
                          <CheckCircle2 size={11} className="text-emerald-500" />
                          <span className="text-emerald-600 font-medium">已验证</span>
                        </>
                      ) : a.status === 'expired' ? (
                        <>
                          <XCircle size={11} className="text-rose-500" />
                          <span className="text-rose-600 font-medium">登录已失效</span>
                        </>
                      ) : (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                          未验证
                        </>
                      )}
                    </span>
                    {/* OP-26：会话数据监控（Cookie 快照）——仅半自动模式显示 */}
                    {a.mode === 'semi-auto' && snap && (
                      <span
                        className="flex items-center gap-1"
                        title={`会话监控 · 检查于 ${new Date(snap.checkedAt).toLocaleString('zh-CN', { hour12: false })}`}
                      >
                        <Database size={11} />
                        {snap.verdict === 'present' ? (
                          <span className="text-emerald-600 font-medium">
                            Cookie {snap.domainCookieCount}
                            {snap.earliestExpiry
                              ? ` · 最早过期 ${new Date(snap.earliestExpiry).toLocaleDateString('zh-CN')}`
                              : ' · 含会话级'}
                          </span>
                        ) : (
                          <span className="text-slate-400">无会话数据</span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {/* API 模式：连接测试按钮（实调平台凭证） */}
                  {a.mode === 'api' && (
                    <button
                      onClick={() => void onTest(a.id)}
                      disabled={testingId === a.id}
                      className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-emerald-600 hover:border-emerald-200 hover:bg-emerald-50 transition-all"
                      title="连接测试（验证 AppID/AppSecret 是否有效）"
                    >
                      {testingId === a.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                    </button>
                  )}

                  {/* 半自动模式：扫码验证 + 会话探测 + 清理会话 */}
                  {a.mode === 'semi-auto' && (
                    <>
                      <button
                        onClick={() => void onTest(a.id)}
                        disabled={testingId === a.id}
                        className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-blue-600 hover:border-blue-200 hover:bg-blue-50 transition-all"
                        title="扫码验证（手机扫码登录后标记为已验证；Cookie 持久化后投放免扫码）"
                      >
                        {testingId === a.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <RefreshCw size={13} />
                        )}
                      </button>
                      {/* OP-26：会话深度探测（隐形窗口，校验登录态是否仍有效） */}
                      <button
                        onClick={() => void onProbeSession(a.id)}
                        disabled={probingId === a.id}
                        className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-emerald-600 hover:border-emerald-200 hover:bg-emerald-50 transition-all"
                        title="检测登录态（隐形窗口校验 Cookie 是否仍有效，失效自动降级并清理残留）"
                      >
                        {probingId === a.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <ShieldCheck size={13} />
                        )}
                      </button>
                      {/* OP-26：会话维护（清理浏览器数据，下次扫码干净起步） */}
                      <button
                        onClick={() => void onClearSession(a.id)}
                        className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-amber-600 hover:border-amber-200 hover:bg-amber-50 transition-all"
                        title="清理会话数据（Cookie 清空，下次投放需重新扫码）"
                      >
                        <Eraser size={13} />
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => setModal({ open: true, editing: a })}
                    className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-all"
                    title="编辑"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    onClick={() => setDeleting(a)}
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

      {/* 删除二次确认（CH-01） */}
      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="删除渠道账号"
        width="sm"
        footer={
          <>
            <button
              onClick={() => setDeleting(null)}
              className="px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition-colors"
            >
              取消
            </button>
            <button
              onClick={() => void onConfirmDelete()}
              disabled={removing}
              className="px-4 py-2 bg-rose-600 text-white rounded-xl text-sm font-bold hover:bg-rose-700 transition-colors disabled:opacity-60 flex items-center gap-2"
            >
              {removing && <Loader2 size={14} className="animate-spin" />}
              确认删除
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600 leading-6">
          确定删除账号
          <span className="font-bold text-slate-900 mx-1">{deleting?.name}</span>
          吗？该操作不可撤销。
        </p>
      </Modal>
    </div>
  );
}
