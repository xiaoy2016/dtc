/**
 * 执行流时间线（主视图）：反映 AI 执行过程
 * 每条线索一行：阶段 stepper + 最近一条执行轨迹 + 异常高亮 + 动作直达（私信/建联/转线索/弃用）
 */
import { useState } from 'react';
import { Copy, MessageSquare, PhoneCall, UserPlus, XCircle, AlertTriangle } from 'lucide-react';
import { useMiningStore, type CommentLeadRecord, type CommentLeadStage } from '@/store/mining';
import { COMMENT_STAGE_META, leadSourceLabel, PUBLIC_PLATFORM_LABELS } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import {
  StageStepper, scoreBadgeCls, copyText, DmPanel, ContactForm,
} from './LeadShared';

/** 平台显示：公域平台用公域标签，其余原样（渠道标签仅自有账号启用后使用） */
const platformLabel = (p: string): string => PUBLIC_PLATFORM_LABELS[p] ?? p;

function LeadRow({ lead }: { lead: CommentLeadRecord }) {
  const { markContacted, toLead, discard, advance } = useMiningStore();
  const [dmText, setDmText] = useState<string | null>(null);
  const [contact, setContact] = useState('');
  const [showContact, setShowContact] = useState(false);

  const lastLog = lead.executionLog[lead.executionLog.length - 1];
  const isError = lastLog?.action === 'error' || lastLog?.action === 'pause';
  const scoreCls = scoreBadgeCls(lead.intentScore);

  const handleCopyReply = async () => {
    if (await copyText(lead.suggestedReply)) {
      toast.success('回复话术已复制，请到平台手动回复后点「标记已回复」');
    } else {
      toast.error('复制失败');
    }
  };

  const handleCopyDm = async () => {
    if (!dmText?.trim()) return;
    if (await copyText(dmText.trim())) {
      toast.success('私信话术已复制，请到平台私信后点「标记已私信」');
      setDmText(null);
    } else {
      toast.error('复制失败');
    }
  };

  const handleContact = async () => {
    if (!contact.trim()) return;
    try {
      await markContacted(lead.id, contact.trim());
      // 登记成功才清空输入；失败保留内容供重试
      setShowContact(false);
      setContact('');
    } catch (e) {
      toast.error((e as Error).message || '建联登记失败');
    }
  };

  const handleToLead = () => {
    void toLead(lead.id).catch((e) => toast.error((e as Error).message));
  };

  return (
    <div
      className={cn(
        'bg-white border rounded-xl p-4 flex flex-col gap-2',
        isError ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200'
      )}
    >
      <div className="flex items-center gap-2">
        <span className="font-medium text-sm text-slate-800">{lead.authorName}</span>
        {lead.commentCount > 1 && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-fuchsia-50 text-fuchsia-600 border border-fuchsia-100">
            重复出现 ×{lead.commentCount}
          </span>
        )}
        <span className={cn('text-[10px] px-1.5 py-0.5 rounded border font-bold', scoreCls)}>
          {lead.intentScore} 分
        </span>
        <span className="text-[10px] text-slate-400">
          {leadSourceLabel(lead.sourceType === 'public' ? 'PublicForum' : 'CommentMining')} · {platformLabel(lead.platform)}
        </span>
        <div className="flex-1" />
        <StageStepper stage={lead.stage} />
      </div>

      {lead.summary && <div className="text-xs text-slate-600">{lead.summary}</div>}
      <div className="text-xs text-slate-400 line-clamp-2">「{lead.commentText}」</div>

      {isError && lastLog && (
        <div className="flex items-start gap-1.5 text-xs text-rose-600">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          <span>
            {lastLog.detail}
            {lastLog.result ? `：${lastLog.result}` : ''}
          </span>
        </div>
      )}

      {/* 动作区：按阶段可达（公域线索走复制话术 + 手动标记） */}
      <div className="flex flex-wrap items-center gap-2">
        {lead.suggestedReply && (
          <button
            onClick={handleCopyReply}
            className="flex items-center gap-1 text-xs px-2 py-1 rounded border border-slate-200 text-slate-600 hover:border-blue-300"
          >
            <Copy size={12} /> 复制回复话术
          </button>
        )}
        {lead.stage === 'New' && (
          <button
            onClick={() => void advance(lead.id, 'Replied', '人工公屏回复后标记')}
            className="text-xs px-2 py-1 rounded border border-cyan-200 text-cyan-600 hover:bg-cyan-50"
          >
            标记已回复
          </button>
        )}
        {lead.suggestedDm && (lead.stage === 'New' || lead.stage === 'Replied') && dmText === null && (
          <button
            onClick={() => setDmText(lead.suggestedDm)}
            className="flex items-center gap-1 text-xs px-2 py-1 rounded border border-blue-200 text-blue-600 hover:bg-blue-50"
          >
            <MessageSquare size={12} /> 私信话术
          </button>
        )}
        {lead.stage === 'Replied' && (
          <button
            onClick={() => void advance(lead.id, 'Messaged', '人工私信后标记')}
            className="text-xs px-2 py-1 rounded border border-amber-200 text-amber-600 hover:bg-amber-50"
          >
            标记已私信
          </button>
        )}
        {lead.stage !== 'Imported' && lead.stage !== 'Discarded' && !showContact && (
          <button
            onClick={() => setShowContact(true)}
            className="flex items-center gap-1 text-xs px-2 py-1 rounded border border-emerald-200 text-emerald-600 hover:bg-emerald-50"
          >
            <PhoneCall size={12} /> 建联
          </button>
        )}
        {lead.stage === 'Contacted' && (
          <button
            onClick={handleToLead}
            className="flex items-center gap-1 text-xs px-2 py-1 rounded bg-violet-600 text-white hover:bg-violet-700"
          >
            <UserPlus size={12} /> 转入线索
          </button>
        )}
        {lead.stage !== 'Discarded' && lead.stage !== 'Imported' && (
          <button
            onClick={() => void discard(lead.id)}
            className="flex items-center gap-1 text-xs px-2 py-1 rounded text-slate-400 hover:text-rose-500"
          >
            <XCircle size={12} /> 弃用
          </button>
        )}
      </div>

      {dmText !== null && (
        <DmPanel
          value={dmText}
          onChange={setDmText}
          onCopy={() => void handleCopyDm()}
          onClose={() => setDmText(null)}
          copied={false}
        />
      )}

      {showContact && (
        <ContactForm
          value={contact}
          onChange={setContact}
          onSubmit={() => void handleContact()}
          onCancel={() => setShowContact(false)}
        />
      )}
    </div>
  );
}

export default function RunTimeline() {
  const { items, loaded, filter, setFilter } = useMiningStore();
  const stageTabs: (CommentLeadStage | 'All')[] = [
    'All', 'New', 'Replied', 'Messaged', 'Contacted', 'Imported',
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1.5 flex-wrap">
        {stageTabs.map((s) => (
          <button
            key={s}
            onClick={() => void setFilter({ ...filter, stage: s === 'All' ? undefined : s })}
            className={cn(
              'px-3 py-1 rounded-full text-xs border transition-all',
              (s === 'All' && !filter.stage) || filter.stage === s
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
            )}
          >
            {s === 'All' ? '全部' : COMMENT_STAGE_META[s]?.label ?? s}
          </button>
        ))}
      </div>

      {!loaded && <div className="text-sm text-slate-400 py-8 text-center">加载中…</div>}
      {loaded && items.length === 0 && (
        <div className="text-sm text-slate-400 py-12 text-center border border-dashed border-slate-200 rounded-xl">
          {filter.stage
            ? `「${COMMENT_STAGE_META[filter.stage]?.label ?? filter.stage}」阶段暂无线索——切换其他阶段看看`
            : '暂无评论线索——点击上方「开始挖掘」，AI 会自动采集评论区、识别意向并生成话术'}
        </div>
      )}
      {items.map((lead) => (
        <LeadRow key={lead.id} lead={lead} />
      ))}
    </div>
  );
}
