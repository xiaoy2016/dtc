import { useState } from 'react';
import { motion } from 'motion/react';
import { Sparkles, Check, ArrowRight, Building2 } from 'lucide-react';
import { useSettingsStore } from '@/store/settings';

/** 预置行业选项 */
const INDUSTRIES = [
  '建材家居',
  '餐饮美食',
  '美妆个护',
  '服装服饰',
  '母婴亲子',
  '教育培训',
  '汽车服务',
  '数码家电',
  '运动健身',
  '宠物服务',
  '本地生活服务',
  '其他',
];

/**
 * 进入系统时的行业选择引导。
 * 未选择行业前以全屏遮罩呈现，选择后持久化到 settings 并消失。
 */
export default function IndustryWelcome() {
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const [selected, setSelected] = useState('');
  const [custom, setCustom] = useState('');
  const isCustom = selected === '其他';

  const canConfirm = selected !== '' && (!isCustom || custom.trim().length > 0);

  const handleConfirm = () => {
    if (!canConfirm) return;
    const industry = isCustom ? custom.trim() : selected;
    updateSettings({ industry });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-6">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-xl bg-white rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* 头部 */}
        <div className="px-8 pt-8 pb-6 bg-gradient-to-br from-slate-900 to-slate-800 text-center">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white/10 flex items-center justify-center mb-3">
            <Sparkles size={24} className="text-blue-400" />
          </div>
          <h2 className="text-xl font-bold text-white">欢迎使用小Y智客</h2>
          <p className="text-xs text-slate-400 mt-1.5">
            选择你所在的行业，AI 运营专家将据此定制内容规划与获客策略
          </p>
        </div>

        {/* 行业选择 */}
        <div className="p-8">
          <div className="flex items-center gap-2 mb-4">
            <Building2 size={14} className="text-slate-400" />
            <span className="text-xs font-bold text-slate-500">选择所属行业</span>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
            {INDUSTRIES.map((name) => {
              const active = selected === name;
              return (
                <button
                  key={name}
                  onClick={() => setSelected(name)}
                  className={`relative px-3 py-2.5 rounded-xl border text-sm font-bold transition-all ${
                    active
                      ? 'bg-blue-50 text-blue-700 border-blue-300 ring-2 ring-blue-500/20'
                      : 'bg-slate-50 text-slate-600 border-slate-100 hover:border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {active && (
                    <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-blue-600 flex items-center justify-center">
                      <Check size={10} className="text-white" strokeWidth={3} />
                    </span>
                  )}
                  {name}
                </button>
              );
            })}
          </div>

          {isCustom && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              className="mt-4 overflow-hidden"
            >
              <input
                autoFocus
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleConfirm()}
                placeholder="请输入你的行业，如：珠宝定制、口腔诊所…"
                maxLength={20}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/10"
              />
            </motion.div>
          )}

          <button
            onClick={handleConfirm}
            disabled={!canConfirm}
            className={`mt-6 w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-bold transition-all ${
              canConfirm
                ? 'bg-blue-600 text-white hover:bg-blue-500 shadow-lg shadow-blue-500/25'
                : 'bg-slate-100 text-slate-400 cursor-not-allowed'
            }`}
          >
            进入系统
            <ArrowRight size={16} />
          </button>

          <p className="mt-3 text-center text-[11px] text-slate-400">
            行业将用于 AI 运营规划、内容创作与获客分析
          </p>
        </div>
      </motion.div>
    </div>
  );
}
