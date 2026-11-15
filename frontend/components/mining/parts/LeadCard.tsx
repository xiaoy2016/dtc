/**
 * 评论线索卡片（doc5 评论浏览主视图的行单元）
 * 收起 = 概要（作者/评分/信号/摘要/评论原文/阶段）；展开 = 回复匹配 + 需求推测 + 截图证据 + 跟进。
 * 动作区：打开原帖 / 私信话术 / 建联 / 转线索 / 弃用（与执行流一致）。
 */
import { useState } from 'react';
import {
  ChevronDown, ChevronRight, MessageSquare, PhoneCall, UserPlus, XCircle, ExternalLink,
} from 'lucide-react';
import { useMiningStore, type CommentLeadRecord } from '@/store/mining';
import { useEmbedBrowser } from '@/store/embed-browser';
import { bridge } from '@/lib/bridge';
import { COMMENT_STAGE_META, COMMENT_QUALITY_META, PUBLIC_PLATFORM_LABELS, intentSignalLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import ReplyPanel from './ReplyPanel';
import DemandPanel from './DemandPanel';
import EvidenceGallery from './EvidenceGallery';
import FollowUpPanel from './FollowUpPanel';
import { StageStepper, scoreBadgeCls, copyText, DmPanel, ContactForm } from './LeadShared';

export default function LeadCard({ lead }: { lead: CommentLeadRecord }) {
  const { markContacted, toLead, discard, advance } = useMiningStore();
  const openEmbedBrowser = useEmbedBrowser((s) => s.openUrl);
  const [expanded, setExpanded] = useState(false);
  const [dmText, setDmText] = useState<string | null>(null);
  const [contact, setContact] = useState('');
  const [showContact, setShowContact] = useState(false);

  const scoreCls = scoreBadgeCls(lead.intentScore);

  const handleOpenPost = async () => {
    if (!lead.contentRef) {
      toast.info('该线索没有原文链接');
      return;
    }
    // 内嵌浏览器：页内打开原帖，不弹独立窗口
    if (bridge.isElectron) {
      openEmbedBrowser(lead.contentRef, `${PUBLIC_PLATFORM_LABELS[lead.platform] ?? lead.platform} · 原帖`);
    } else {
      window.open(lead.contentRef, '_blank', 'noopener');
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

  const handleCopyDm = async () => {
    if (!dmText?.trim()) return;
    if (await copyText(dmText.trim())) {
      toast.success('私信话术已复制，到平台私信后点「标记已私信」');
      setDmText(null);
    } else {
      toast.error('复制失败');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl flex flex-col">
      {/* 概要行（点击展开/收起） */}
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full text-left p-4 pb-3 flex flex-col gap-2 hover:bg-slate-50/60 rounded-t-xl"
      >
        <div className="flex items-center gap-2 flex-wrap">
          {expanded ? <ChevronDown size={14} className="text-slate-400" /> : <ChevronRight size={14} className="text-slate-400" />}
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
            {PUBLIC_PLATFORM_LABELS[lead.platform] ?? lead.platform}
          </span>
          {lead.stage !== 'Discarded' && (
            <span
              className={cn(
                'text-[10px] px-1.5 py-0.5 rounded border',
                COMMENT_STAGE_META[lead.stage]?.className ?? ''
              )}
            >
              {COMMENT_STAGE_META[lead.stage]?.label ?? lead.stage}
            </span>
          )}
          {/* T-AC-006 质检闸门质量标签：默认 pending_review 不占位，非默认态透出徽标 */}
          {lead.quality !== 'pending_review' && (
            <span
              className={cn(
                'text-[10px] px-1.5 py-0.5 rounded border',
                COMMENT_QUALITY_META[lead.quality]?.className ?? ''
              )}
            >
              {COMMENT_QUALITY_META[lead.quality]?.label ?? lead.quality}
            </span>
          )}
          <div className="flex-1" />
          <StageStepper stage={lead.stage} />
        </div>
        {lead.summary && <div className="text-xs text-slate-600 pl-5">{lead.summary}</div>}
        <div className="text-xs text-slate-400 line-clamp-2 pl-5">「{lead.commentText}」</div>
        {lead.intentSignals.length > 0 && (
          <div className="flex flex-wrap gap-1 pl-5">
            {lead.intentSignals.map((s) => (
              <span key={s} className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-500 border border-blue-100">
                {intentSignalLabel(s)}
              </span>
            ))}
          </div>
        )}
      </button>

      {/* 展开区：四面板 + 动作区 */}
      {expanded && (
        <div className="px-4 pb-4 flex flex-col gap-2.5 border-t border-slate-100 pt-3">
          <ReplyPanel lead={lead} />
          <DemandPanel lead={lead} />
          <EvidenceGallery lead={lead} />
          <FollowUpPanel lead={lead} />

          <div className="flex flex-wrap items-center gap-2">
            {lead.contentRef && (
              <button
                onClick={() => void handleOpenPost()}
                className="flex items-center gap-1 text-xs px-2 py-1 rounded border border-slate-200 text-slate-600 hover:border-blue-300"
              >
                <ExternalLink size={12} /> 打开原帖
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
      )}
    </div>
  );
}
