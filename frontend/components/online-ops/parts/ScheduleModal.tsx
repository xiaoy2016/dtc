import { useState, useEffect, useMemo } from 'react';
import { Check, Clock, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { ContentPlatform, ContentType, ScheduleItem } from '../../../types';
import { addDays, todayStr } from '@/store/online-ops';
import { WEEKDAY_LABELS } from '@/lib/utils';

interface ScheduleModalProps {
  open: boolean;
  date: string;
  editing: ScheduleItem | null;
  /** 新建时预填的标题（从灵感库/AI 生成带入） */
  initialTitle?: string;
  /** 新建时预填的平台 */
  initialPlatform?: ContentPlatform;
  onClose: () => void;
  onSave: (data: ScheduleFormData) => void;
}

export interface ScheduleFormData {
  title: string;
  platform: ContentPlatform;
  type: ContentType;
  date: string;
  time: string;
  markPublished: boolean;
  exposure: string;
  clicks: string;
  leadsCaptured: string;
}

const EMPTY_FORM: ScheduleFormData = {
  title: '',
  platform: 'TikTok',
  type: 'Video',
  date: '',
  time: '10:00',
  markPublished: false,
  exposure: '',
  clicks: '',
  leadsCaptured: '',
};

/** 平台 → 默认内容形式：公众号 / 小红书 = 图文文章，其余 = 短视频 */
function defaultTypeOf(platform: ContentPlatform): ContentType {
  return platform === 'OfficialAccount' || platform === 'RedNote' ? 'Article' : 'Video';
}

export default function ScheduleModal({
  open,
  date,
  editing,
  initialTitle,
  initialPlatform,
  onClose,
  onSave,
}: ScheduleModalProps) {
  const [form, setForm] = useState<ScheduleFormData>(EMPTY_FORM);
  /** OP-17：用户是否手动选过内容形式；选过则切平台时不再强制联动覆盖 */
  const [typeTouched, setTypeTouched] = useState(false);

  /**
   * OP-08：日期范围动态计算——默认覆盖 -90 ~ +180 天，并保证当前选中日期
   * 一定在选项内（编辑跨月/久远排期时 select 不再显示空白，也可改期到更远日期）
   */
  const dateOptions = useMemo(() => {
    const today = todayStr();
    const bounds = [addDays(today, -90), addDays(today, 180)];
    if (form.date) bounds.push(form.date);
    bounds.sort();
    const start = bounds[0];
    const end = bounds[bounds.length - 1];
    const options: { date: string; day: string; isPast: boolean }[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const dayIdx = new Date(`${d}T00:00:00`).getDay();
      options.push({ date: d, day: WEEKDAY_LABELS[dayIdx], isPast: d < today });
    }
    return options;
  }, [form.date]);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setTypeTouched(true); // 编辑场景：已有形式视为用户选定，切平台不覆盖
      setForm({
        title: editing.title,
        platform: editing.platform,
        type: editing.type,
        date: editing.date,
        time: editing.time ?? '10:00',
        markPublished: editing.status === 'Published',
        exposure: editing.exposure != null ? String(editing.exposure) : '',
        clicks: editing.clicks != null ? String(editing.clicks) : '',
        leadsCaptured: editing.leadsCaptured != null ? String(editing.leadsCaptured) : '',
      });
    } else {
      const platform = initialPlatform ?? 'TikTok';
      setTypeTouched(false);
      setForm({
        ...EMPTY_FORM,
        date,
        title: initialTitle ?? '',
        platform,
        // 内容形式与平台联动：公众号 / 小红书=图文文章，其余=短视频
        type: defaultTypeOf(platform),
      });
    }
  }, [open, date, editing, initialTitle, initialPlatform]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-100 overflow-hidden"
            >
              <div className="p-6 border-b border-slate-50 flex justify-between items-center bg-slate-50/50">
                <div>
                  <h4 className="font-bold text-slate-900">
                    {editing ? '修改排期' : '立即排期'}
                  </h4>
                  <p className="text-xs text-slate-500">安排在：{form.date}</p>
                </div>
                <button
                  onClick={onClose}
                  className="p-2 hover:bg-white rounded-xl text-slate-400 hover:text-slate-600 transition-all"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="p-6 space-y-5 max-h-[65vh] overflow-y-auto">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                    内容标题
                  </label>
                  <input
                    type="text"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="输入发布内容的标题..."
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">发布平台</label>
                    <select
                      value={form.platform}
                      onChange={(e) => {
                        const platform = e.target.value as ContentPlatform;
                        setForm((f) => ({
                          ...f,
                          platform,
                          // OP-17：平台联动仅在用户未手动选过形式时生效，不覆盖用户手选
                          type: typeTouched ? f.type : defaultTypeOf(platform),
                        }));
                      }}
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:border-blue-500 appearance-none"
                    >
                      <option value="TikTok">抖音</option>
                      <option value="WeChatChannels">视频号</option>
                      <option value="OfficialAccount">公众号</option>
                      <option value="RedNote">小红书</option>
                      <option value="Kuaishou">快手</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">内容形式</label>
                    <select
                      value={form.type}
                      onChange={(e) => {
                        setTypeTouched(true);
                        setForm({ ...form, type: e.target.value as ContentType });
                      }}
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:border-blue-500 appearance-none"
                    >
                      <option value="Video">短视频</option>
                      <option value="Article">图文/文章</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">日期</label>
                    <select
                      value={form.date}
                      onChange={(e) => setForm({ ...form, date: e.target.value })}
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:border-blue-500 appearance-none"
                    >
                      {dateOptions.map((d) => (
                        <option key={d.date} value={d.date}>
                          {d.isPast ? '◀ ' : ''}{d.day} · {d.date.slice(5)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">发布时间</label>
                    <div className="relative">
                      <Clock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                      <input
                        type="time"
                        value={form.time}
                        onChange={(e) => setForm({ ...form, time: e.target.value })}
                        className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-100 overflow-hidden">
                  <button
                    onClick={() => setForm({ ...form, markPublished: !form.markPublished })}
                    className={`w-full flex items-center justify-between px-4 py-3 transition-colors ${
                      form.markPublished ? 'bg-emerald-50/60' : 'bg-slate-50/60 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2 text-sm font-bold text-slate-700">
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                          form.markPublished ? 'bg-emerald-500 border-emerald-500' : 'border-slate-300'
                        }`}
                      >
                        {form.markPublished && <Check size={10} className="text-white" />}
                      </span>
                      已发布（录入效果数据）
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {form.markPublished ? '计入本周进度与数据分析' : '保持待发布'}
                    </span>
                  </button>

                  <AnimatePresence>
                    {form.markPublished && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="grid grid-cols-3 gap-3 p-4 bg-white">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1">曝光量</label>
                            <input
                              type="number"
                              min={0}
                              value={form.exposure}
                              onChange={(e) => setForm({ ...form, exposure: e.target.value })}
                              placeholder="0"
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1">点击量</label>
                            <input
                              type="number"
                              min={0}
                              value={form.clicks}
                              onChange={(e) => setForm({ ...form, clicks: e.target.value })}
                              placeholder="0"
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1">留资数</label>
                            <input
                              type="number"
                              min={0}
                              value={form.leadsCaptured}
                              onChange={(e) => setForm({ ...form, leadsCaptured: e.target.value })}
                              placeholder="0"
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-sm"
                            />
                          </div>
                        </div>
                        <p className="px-4 pb-3 text-[10px] text-slate-400 leading-4">
                          效果数据将汇入「数据复盘」面板；取消勾选（撤回发布）会同步清除效果数据，
                          发布明细历史仍保留在「投放中心」
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <div className="p-6 bg-slate-50/50 border-t border-slate-50 flex gap-3">
                <button
                  onClick={onClose}
                  className="flex-1 px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition-all"
                >
                  取消
                </button>
                <button
                  onClick={() => onSave(form)}
                  disabled={!form.title.trim()}
                  className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 transition-all shadow-lg shadow-blue-500/20 disabled:opacity-50 disabled:shadow-none flex items-center justify-center gap-2"
                >
                  <Check size={18} />
                  {editing ? '保存修改' : '确认排期'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
