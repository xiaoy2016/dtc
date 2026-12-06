/**
 * 评论复核工作台（模块入口）
 *
 * 布局：合规声明条 + 评论复核表（按「内容（视频）→ 评论」两级分组）。
 * 采集执行通道 = 用户本地 Chrome + MV3 扩展（B 阶段接入）；本页承载采集产物的
 * 本地规则分级展示 → 人工结构化复核 → 转线索链路。
 * 全程无大模型、数据不出本机（合规红线见 docs/需求/12-评论RPA.html §四）。
 */
import { useEffect } from 'react';
import { useRpaStore } from '@/store/comment-rpa';
import ReviewTable from './parts/ReviewTable';
import { ShieldCheck } from 'lucide-react';

export default function CommentRpaWorkbench() {
  const toast = useRpaStore((s) => s.toast);
  const setToast = useRpaStore((s) => s.setToast);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast, setToast]);

  return (
    <div className="space-y-4">
      {/* 合规声明条 */}
      <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5">
        <ShieldCheck size={16} className="text-emerald-600 mt-0.5 shrink-0" />
        <p className="text-[12px] text-emerald-800 leading-relaxed">
          <b>合规复核</b>：意向判断由本地规则完成，<b>不调用大模型、评论数据不出本机</b>；
          采集结果需人工复核后才转线索。
        </p>
      </div>

      <ReviewTable />

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-lg bg-slate-800 text-white text-[12px] px-4 py-2 shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
