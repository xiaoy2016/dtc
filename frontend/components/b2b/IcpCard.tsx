/**
 * ① ICP 画像卡（组件化拆出，直连 useB2bStore）
 * 粘贴官网/产品线描述 → AI 生成理想客户画像 → 微调保存
 */
import { useEffect, useState } from 'react';
import { Save, Sparkles, UserRoundSearch } from 'lucide-react';
import { useB2bStore } from '@/store/b2b';
import { CardHeader, CARD } from './shared';

export default function IcpCard() {
  const { icp, icpLoading, generateIcp, saveIcp } = useB2bStore();
  const [rawInput, setRawInput] = useState(icp?.rawInput ?? '');
  const [draft, setDraft] = useState(icp);
  const [keywordsText, setKeywordsText] = useState('');

  // store 画像变化（生成/保存后）同步到本地编辑态
  useEffect(() => {
    if (icp) {
      setDraft(icp);
      setRawInput(icp.rawInput);
      setKeywordsText(icp.keywords.join('、'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [icp?.id, icp?.createdAt]);

  const handleSave = async () => {
    if (!draft) return;
    await saveIcp({ ...draft, keywords: keywordsText.split(/[、,，\s]+/).filter(Boolean) });
  };

  return (
    <div className={CARD}>
      <CardHeader
        step="①"
        title="生成画像（ICP）"
        desc="AI 分析官网/产品线，自动产出理想客户画像"
        accent="violet"
        actions={icp && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-50 text-violet-500 border border-violet-100">
            已生成
          </span>
        )}
      />

      <textarea
        value={rawInput}
        onChange={(e) => setRawInput(e.target.value)}
        rows={3}
        maxLength={4000}
        disabled={icpLoading}
        placeholder="粘贴公司官网介绍/产品线描述，如：我们做高端通体大理石瓷砖，主打工程渠道，为地产与装企提供瓷砖定制方案……"
        className="text-xs p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:border-violet-400 resize-none disabled:opacity-60"
      />

      <div className="flex items-center gap-2">
        <button
          onClick={() => void generateIcp(rawInput)}
          disabled={icpLoading || rawInput.trim().length < 10}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-medium hover:bg-violet-700 disabled:opacity-40"
        >
          {icpLoading ? (
            <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
          ) : (
            <Sparkles size={14} />
          )}
          {icp ? '重新生成画像' : 'AI 生成画像'}
        </button>
        {draft && (
          <button
            onClick={() => void handleSave()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-600 text-sm hover:border-violet-300"
          >
            <Save size={13} /> 保存修改
          </button>
        )}
        <div className="flex-1" />
        <span className="text-[10px] text-slate-300 tabular-nums">{rawInput.length}/4000</span>
      </div>

      {draft && (
        <div className="flex flex-col gap-2.5 bg-violet-50/40 border border-violet-100 rounded-lg p-3">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
            <span className="text-slate-500">
              行业：<span className="font-medium text-slate-800">{draft.industry || '—'}</span>
            </span>
            <span className="text-slate-500">
              规模：<span className="font-medium text-slate-800">{draft.sizeHint || '—'}</span>
            </span>
          </div>
          <div className="text-xs text-slate-500">
            产品线：<span className="text-slate-800">{draft.productLine}</span>
          </div>
          <div className="flex items-start gap-2 text-xs min-w-0">
            <span className="text-slate-500 shrink-0 mt-0.5">ICP 关键词：</span>
            <input
              value={keywordsText}
              onChange={(e) => setKeywordsText(e.target.value)}
              className="flex-1 min-w-0 text-xs p-1.5 rounded border border-violet-200 focus:outline-none focus:border-violet-400"
              placeholder="顿号分隔，如：机械制造、精密加工"
            />
          </div>
          {draft.regions.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {draft.regions.map((r) => (
                <span
                  key={r}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-white text-emerald-600 border border-emerald-100"
                >
                  {r}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
