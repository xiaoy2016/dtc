/**
 * ⑤⑥ 线索池卡（组件化拆出，直连 useB2bStore）
 * 评分排序 + 信号标签 + 入表/忽略/记跟进；头部统计 + 最低分筛选 + 批量入表
 */
import { useState } from 'react';
import {
  Ban, ExternalLink, Inbox, Loader2, Table2, ClipboardList, RefreshCw,
} from 'lucide-react';
import { B2B_SOURCE_TYPE_LABELS, B2B_SIGNAL_LABELS, useB2bStore } from '@/store/b2b';
import { useEmbedBrowser } from '@/store/embed-browser';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import type { B2bCompany } from '../../../electron/shared/contract';
import { CardHeader, CARD, EmptyState, StatCell } from './shared';

export default function CompaniesCard() {
  const {
    companies, companiesLoaded, minScore, loadCompanies, setMinScore,
    ignoreCompany, pushOne, pushAll, pushing,
  } = useB2bStore();
  const newCount = companies.filter((c) => c.status === 'New').length;
  const importedCount = companies.filter((c) => c.status === 'Imported').length;

  return (
    <div className={CARD}>
      <CardHeader
        step="⑤"
        title="线索池"
        desc="按 ICP 匹配 1-10 分排序，信号标签辅助判断"
        accent="emerald"
        actions={
          <>
            <label className="flex items-center gap-1.5 text-xs text-slate-500">
              最低分
              <select
                value={minScore}
                onChange={(e) => void setMinScore(Number(e.target.value))}
                className="px-2 py-1 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-blue-400"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>≥ {n}</option>
                ))}
              </select>
            </label>
            <button
              onClick={() => void loadCompanies()}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border border-slate-200 text-slate-500 hover:border-slate-400"
            >
              <RefreshCw size={12} /> 刷新
            </button>
            <button
              onClick={() => void pushAll()}
              disabled={pushing || newCount === 0}
              title="把当前阈值以上的新线索写入 CRM（线索管理）并生成跟进任务"
              className="flex items-center gap-1 px-3 py-1 rounded-lg text-xs bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              {pushing ? <Loader2 size={12} className="animate-spin" /> : <Table2 size={12} />}
              批量入表（{newCount}）
            </button>
          </>
        }
      />

      {companiesLoaded && companies.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="线索池为空"
          desc="完成 ① 画像和 ③ 采集后，符合 ICP 的企业会出现在这里"
        />
      ) : (
        <>
          {/* 头部统计 */}
          {companies.length > 0 && (
            <div className="flex items-center gap-5 flex-wrap bg-slate-50 rounded-lg px-3 py-2">
              <StatCell label="条线索" value={companies.length} />
              <StatCell label="待处理" value={newCount} tone="blue" />
              <StatCell label="已入 CRM" value={importedCount} tone="emerald" />
            </div>
          )}

          <div className="flex flex-col gap-2">
            {companies.map((c) => (
              <CompanyRow
                key={c.id}
                company={c}
                globalPushing={pushing}
                onPush={() => void pushOne(c)}
                onIgnore={() => void ignoreCompany(c.id)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** 单条企业线索行：评分 + 名称 + 区域/来源/状态 + 信号标签 + 动作 */
function CompanyRow({
  company, globalPushing, onPush, onIgnore,
}: {
  company: B2bCompany;
  globalPushing: boolean;
  onPush: () => void;
  onIgnore: () => void;
}) {
  const [pushing, setPushing] = useState(false);
  const [following, setFollowing] = useState(false);
  const scoreCls =
    company.score >= 8 ? 'bg-rose-500' : company.score >= 6 ? 'bg-amber-500' : 'bg-slate-400';

  return (
    <div className="border border-slate-100 rounded-lg p-3 flex flex-col gap-1.5 min-w-0 hover:border-slate-200 transition-colors">
      {/* 首行：评分 + 公司名（截断）+ 区域/来源/状态（不换行区） */}
      <div className="flex items-center gap-2 min-w-0">
        <span className={cn('text-[11px] font-bold text-white px-1.5 py-0.5 rounded shrink-0 tabular-nums', scoreCls)}>
          {company.score} 分
        </span>
        <span className="text-sm font-medium text-slate-800 truncate min-w-0 flex-1" title={company.name}>
          {company.name}
        </span>
        {company.region && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-600 border border-emerald-100 shrink-0">
            {company.region}
          </span>
        )}
        <span className="text-[10px] text-slate-400 shrink-0">
          {B2B_SOURCE_TYPE_LABELS[company.source] ?? company.source}
        </span>
        {company.status === 'Imported' && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-600 border border-emerald-100 shrink-0">
            已入 CRM
          </span>
        )}
        {company.status === 'Ignored' && (
          <span className="text-[10px] text-slate-300 shrink-0">已忽略</span>
        )}
      </div>

      {company.signals.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {company.signals.map((s) => (
            <span
              key={s}
              className={cn(
                'text-[10px] px-1.5 py-0.5 rounded border font-medium',
                s === 'bid'
                  ? 'bg-rose-50 text-rose-600 border-rose-100'
                  : s === 'finance'
                    ? 'bg-violet-50 text-violet-600 border-violet-100'
                    : 'bg-blue-50 text-blue-600 border-blue-100'
              )}
            >
              {B2B_SIGNAL_LABELS[s] ?? s}
            </span>
          ))}
        </div>
      )}

      {/* 动作行：链接/跟进在左，入表/忽略在右，窄屏自动换行 */}
      <div className="flex items-center gap-2 flex-wrap">
        {company.sourceUrl && (
          <button
            onClick={() => useEmbedBrowser.getState().openUrl(company.sourceUrl, 'B端数据源')}
            className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-blue-600 shrink-0"
          >
            <ExternalLink size={11} /> 在浏览器列打开
          </button>
        )}
        <button
          onClick={() => {
            if (following) return;
            void (async () => {
              const note = window.prompt('跟进备注（将写入跟进记录）');
              if (!note?.trim()) return;
              setFollowing(true);
              try {
                await bridge.followup.add({ leadId: company.id, note: note.trim(), nextAt: null });
                toast.success('跟进已记录');
              } catch (e) {
                toast.error((e as Error).message || '跟进失败');
              } finally {
                setFollowing(false);
              }
            })();
          }}
          disabled={following}
          className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-amber-600 disabled:opacity-40 shrink-0"
        >
          {following ? <Loader2 size={11} className="animate-spin" /> : <ClipboardList size={11} />} 记跟进
        </button>
        <div className="flex-1" />
        {company.status === 'New' && (
          <>
            <button
              onClick={() => {
                if (pushing || globalPushing) return;
                setPushing(true);
                Promise.resolve(onPush()).finally(() => setPushing(false));
              }}
              disabled={pushing || globalPushing}
              className="flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 shrink-0"
            >
              {pushing ? <Loader2 size={11} className="animate-spin" /> : <Table2 size={11} />}
              入表
            </button>
            <button
              onClick={() => {
                if (window.confirm('确定忽略此线索？忽略后不可恢复。')) onIgnore();
              }}
              className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-500 shrink-0"
            >
              <Ban size={11} /> 忽略
            </button>
          </>
        )}
      </div>
    </div>
  );
}
