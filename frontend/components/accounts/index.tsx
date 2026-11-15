/**
 * 采集账号管理（ADR-0021 · T-AC-001）
 *
 * Agent-first 分工（工作流 L-1B）：本页 = 记录（列表/健康度）+ 修改调整
 * （重新登录 / 删除）；新增账号走 Agent save_account 写工具（保存后回执
 * 引导回到本页扫码登录）。登录动作调既有 container 登录窗链路
 *（bridge.accounts.openLoginWindow → 主进程 BrowserWindow 扫码 + Cookie 持久化）。
 */
import React, { useEffect, useState } from 'react';
import { QrCode, RefreshCw, Trash2, ScanFace, Loader2, UserRoundX, Power } from 'lucide-react';
import { useAccountsStore } from '@/store/accounts';
import { bridge } from '@/lib/bridge';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import type { AccountStatus, CollectorAccount } from '../../../client/shared/contract';

const PLATFORM_LABEL: Record<string, string> = {
  TikTok: '抖音',
  WeChatChannels: '微信视频号',
  OfficialAccount: '微信公众号',
  RedNote: '小红书',
  Kuaishou: '快手',
};

const STATUS_META: Record<AccountStatus, { label: string; cls: string }> = {
  connected: { label: '已连接', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  unverified: { label: '未验证', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  expired: { label: '已过期', cls: 'bg-red-50 text-red-700 border-red-200' },
};

function fmtTime(iso?: string | null): string {
  if (!iso) return '从未';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN', { hour12: false });
}

function StatusBadge({ status }: { status: AccountStatus }) {
  const meta = STATUS_META[status] ?? STATUS_META.unverified;
  return (
    <span className={cn('inline-block rounded-full border px-2 py-0.5 text-xs font-medium', meta.cls)}>
      {meta.label}
    </span>
  );
}

function AccountRow({ account, onChanged }: { account: CollectorAccount; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const remove = useAccountsStore((s) => s.remove);
  const setEnabledState = useAccountsStore((s) => s.setEnabled);
  const connected = account.status === 'connected';
  // 参与巡航开关（T-AC-010）：存量数据 enabled 缺省视为启用
  const enabled = account.enabled !== false;

  const openLogin = async () => {
    setBusy(true);
    try {
      const r = await bridge.accounts.openLoginWindow(account.id);
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '打开登录窗口失败');
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = async () => {
    setBusy(true);
    try {
      await setEnabledState(account.id, !enabled);
      toast.success(enabled ? `已停用「${account.name}」的巡航参与` : `已启用「${account.name}」参与巡航`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  };

  const doRemove = async () => {
    if (!window.confirm(`删除采集账号「${account.name}」？其浏览器会话与登录态将随之清除。`)) return;
    setBusy(true);
    try {
      await remove(account.id);
      toast.success('采集账号已删除，会话与登录态已清除');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={cn(
        'flex items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 transition-opacity',
        !enabled && 'opacity-55'
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold text-slate-900">{account.name}</span>
          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">
            {PLATFORM_LABEL[account.platform] ?? account.platform}
          </span>
          <StatusBadge status={account.status} />
          {!enabled && (
            <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-400">
              已停用
            </span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-slate-400">
          <span>最近检查：{fmtTime(account.lastChecked)}</span>
          <span className={cn(account.sessionAlive ? 'text-emerald-600' : '')}>
            本机会话：{account.sessionAlive ? '已建立' : '未建立'}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          onClick={toggleEnabled}
          disabled={busy}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50',
            enabled
              ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
              : 'border-slate-200 text-slate-400 hover:bg-slate-50 hover:text-slate-600'
          )}
          title={enabled ? '停用后该账号不参与巡航自动选号' : '启用后该账号参与巡航自动选号'}
        >
          <Power size={14} />
          {enabled ? '已启用' : '已停用'}
        </button>
        <button
          onClick={openLogin}
          disabled={busy}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50',
            connected
              ? 'border-slate-200 text-slate-600 hover:bg-slate-50'
              : 'border-blue-200 text-blue-600 hover:bg-blue-50'
          )}
          title={connected ? '会话可能过期，重新扫码验证' : '打开登录窗口扫码授权'}
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : connected ? <RefreshCw size={14} /> : <QrCode size={14} />}
          {connected ? '重新登录' : '扫码登录'}
        </button>
        <button
          onClick={doRemove}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
          title="删除账号并清除会话"
        >
          <Trash2 size={14} />
          删除
        </button>
      </div>
    </div>
  );
}

export default function AccountsView({ onGoAgent }: { onGoAgent?: () => void }) {
  const accounts = useAccountsStore((s) => s.accounts);
  const loaded = useAccountsStore((s) => s.loaded);
  const error = useAccountsStore((s) => s.error);
  const load = useAccountsStore((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  // 登录窗关闭后焦点归还主窗（T-FIX-005/006）：窗口重新聚焦时回读账号状态
  useEffect(() => {
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const connectedCount = accounts.filter((a) => a.status === 'connected').length;

  // 平台维度汇总条（T-AC-010）：可用 = enabled && connected；待登录 = 启用但未连接/失效
  const platformStats = Object.entries(
    accounts.reduce<Record<string, { available: number; waiting: number }>>((acc, a) => {
      const key = PLATFORM_LABEL[a.platform] ?? a.platform;
      acc[key] ??= { available: 0, waiting: 0 };
      if (a.enabled !== false && a.status === 'connected') acc[key].available += 1;
      else if (a.enabled !== false) acc[key].waiting += 1;
      return acc;
    }, {})
  );

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <ScanFace size={20} className="text-blue-600" />
            采集账号
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            平台登录态会话登记（登录态保存在本机浏览器会话分区，不存任何密码凭证）。
            新增账号可在「AI 助手」对话里说，例如「帮我添加一个小红书采集账号」。
          </p>
        </div>
        <div className="shrink-0 text-right text-xs text-slate-400">
          共 {accounts.length} 个 · 已连接 {connectedCount} 个
        </div>
      </div>

      {platformStats.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {platformStats.map(([label, s]) => (
            <span
              key={label}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
                s.available > 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-amber-200 bg-amber-50 text-amber-700'
              )}
              title={`可用 = 已启用且已连接；待登录 = 已启用但未连接或已失效`}
            >
              {label} {s.available} 可用
              {s.waiting > 0 ? ` / ${s.waiting} 待登录` : ''}
            </span>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
          {error}
        </div>
      )}

      {loaded && accounts.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <UserRoundX size={28} className="text-slate-300" />
          <p className="text-sm font-medium text-slate-500">还没有采集账号</p>
          <p className="max-w-md text-xs text-slate-400">
            到「AI 助手」对话里说「帮我添加一个小红书采集账号」，保存后回到这里点「扫码登录」完成平台授权；
            巡航采集将复用该登录态。
          </p>
          {onGoAgent && (
            <button
              onClick={onGoAgent}
              className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
            >
              <ScanFace size={16} />
              去 AI 助手添加账号
            </button>
          )}
        </div>
      )}

      <div className="space-y-2">
        {accounts.map((a) => (
          <AccountRow key={a.id} account={a} onChanged={() => void load()} />
        ))}
      </div>
    </div>
  );
}
