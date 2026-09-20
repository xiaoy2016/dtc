import { useState, useMemo } from 'react';
import {
  Lightbulb,
  Search,
  Heart,
  PlayCircle,
  BookOpen,
  Sparkles,
  Loader2,
  Wand2,
} from 'lucide-react';
import { PlatformIcon } from './Common';
import { motion } from 'motion/react';
import type { ContentPlatform, ScheduleItem } from '../../types';

/** 灵感条目结构（接入全网实时爆款后由接口返回） */
interface InspirationItem {
  id: string;
  title: string;
  platform: ContentPlatform;
  category: string;
  tags: string[];
  thumbnail: string;
  likes: number;
}

/**
 * 灵感库数据源。
 * 原先是 src/constants.ts 里写死的示例数据（编造的点赞数 + picsum 占位图），
 * 按「禁止编造数据冒充真实数据」移除；接入真实数据源前保持空态并给出引导。
 */
const INSPIRATIONS: InspirationItem[] = [];
import { useSettingsStore } from '@/store/settings';
import { chatText } from '@/services/llm';
import { extractJson } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { Skeleton } from '@/components/ui/primitives';
import { PLATFORM_LABEL } from './shared-constants';
import TaskQueue from './content/TaskQueue';

interface ContentWorkshopProps {
  onSchedule: (platform: ContentPlatform, title: string) => void;
  /** 所有排期条目，用于筛选"待开发内容"的任务 */
  items?: ScheduleItem[];
  /** 点击"执行"按钮 → 打开内容创作弹窗（文章 / 视频） */
  onExecute?: (item: ScheduleItem) => void;
  /** 内容已就绪的任务 → 直接进入投放 */
  onPublish?: (item: ScheduleItem) => void;
}

export default function ContentWorkshop({ onSchedule, items = [], onExecute, onPublish }: ContentWorkshopProps) {
  const [filter, setFilter] = useState<string>('All');
  const [aiTopic, setAiTopic] = useState('');
  const [aiPlatform, setAiPlatform] = useState<ContentPlatform>('TikTok');
  const [generating, setGenerating] = useState(false);
  const [aiResults, setAiResults] = useState<string[]>([]);
  const [searchKeyword, setSearchKeyword] = useState('');
  const configured = useSettingsStore((s) => Boolean(s.settings.apiKeyConfigured));

  const categories = [
    { id: 'All', label: '全部' },
    { id: 'Case', label: '案例' },
    { id: 'Knowledge', label: '干货' },
    { id: 'Trend', label: '趋势' },
    { id: 'Promotion', label: '活动' },
  ];

  const filteredInspirations = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return INSPIRATIONS.filter((item) => {
      const matchCategory = filter === 'All' || item.category === filter;
      const matchKeyword = !kw || item.title.toLowerCase().includes(kw) || item.tags.some((t) => t.toLowerCase().includes(kw));
      return matchCategory && matchKeyword;
    });
  }, [filter, searchKeyword]);

  const runAiGenerate = async () => {
    if (!aiTopic.trim()) return;
    setGenerating(true);
    try {
      // 公众号产出文章标题，抖音/视频号产出短视频标题
      const isArticle = aiPlatform === 'OfficialAccount';
      const system = `你是建材家居门店的${isArticle ? '公众号主编' : '短视频内容策划'}。根据用户给的主题方向，生成5个适合在${PLATFORM_LABEL[aiPlatform]}发布的爆款${isArticle ? '文章' : '视频'}标题。
要求：
- 标题有吸引力、贴近装修/瓷砖/家居场景
- ${isArticle ? '适合公众号推文，突出干货/数字/痛点，让人想点进来看' : '带数字或悬念，适合短视频封面，3 秒抓住眼球'}
- 每个标题不超过${isArticle ? 24 : 20}字
输出严格 JSON 数组格式：["标题1","标题2","标题3","标题4","标题5"]
只输出 JSON，不要其他文字。`;
      const raw = await chatText(
        [
          { role: 'system', content: system },
          { role: 'user', content: aiTopic.trim() },
        ],
        { temperature: 0.7 }
      );
      const titles = extractJson<string[]>(raw);
      if (Array.isArray(titles) && titles.length > 0) {
        setAiResults(titles);
        toast.success(`已生成 5 个${isArticle ? '文章' : '视频'}标题`);
      } else {
        toast.error('AI 返回格式异常');
      }
    } catch (e) {
      toast.error(`AI 生成失败：${(e as Error).message}`);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 待开发任务队列（文章 / 视频分组） */}
      {(onExecute || onPublish) && <TaskQueue items={items} onExecute={onExecute ?? (() => {})} onPublish={onPublish} />}

      {/* AI 辅助创作（通用工具） */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-violet-50 flex items-center justify-center text-violet-600">
            <Wand2 size={20} />
          </div>
          <div>
            <h3 className="font-bold text-slate-900">AI 选题助手</h3>
            <p className="text-xs text-slate-500">选择平台与内容方向，AI 生成爆款标题供你挑选排期</p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <select
            value={aiPlatform}
            onChange={(e) => setAiPlatform(e.target.value as ContentPlatform)}
            className="px-4 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:border-blue-500 appearance-none"
          >
            <option value="TikTok">抖音（短视频）</option>
            <option value="WeChatChannels">视频号（短视频）</option>
            <option value="OfficialAccount">公众号（文章）</option>
          </select>
          <input
            type="text"
            value={aiTopic}
            onChange={(e) => setAiTopic(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && runAiGenerate()}
            placeholder="输入内容方向，如「奶油风瓷砖」「防滑测试」「装修避坑」..."
            className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
          />
          <button
            onClick={runAiGenerate}
            disabled={!aiTopic.trim() || generating || !configured}
            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold transition-all ${
              !aiTopic.trim() || generating || !configured
                ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                : 'bg-violet-600 text-white hover:bg-violet-700 shadow-lg shadow-violet-500/20'
            }`}
          >
            {generating ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
            生成标题
          </button>
        </div>

        {!configured && (
          <p className="text-xs text-amber-600 mb-3">需要先在「设置」配置 AI 模型才能使用此功能</p>
        )}

        {generating && (
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">AI 正在生成...</p>
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 p-3 bg-violet-50/30 border border-violet-100 rounded-xl">
                <Skeleton className="w-6 h-6 rounded-full shrink-0" />
                <Skeleton className="h-3 flex-1" />
                <Skeleton className="h-6 w-14 rounded-lg shrink-0" />
              </div>
            ))}
          </div>
        )}

        {!generating && aiResults.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">AI 生成结果</p>
            {aiResults.map((title, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                className="flex items-center justify-between gap-3 p-3 bg-violet-50/50 border border-violet-100 rounded-xl"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="shrink-0 w-6 h-6 rounded-full bg-violet-100 text-violet-600 text-xs font-bold flex items-center justify-center">
                    {i + 1}
                  </span>
                  <p className="text-sm font-medium text-slate-800 truncate">{title}</p>
                </div>
                <button
                  onClick={() => onSchedule(aiPlatform, title)}
                  className="shrink-0 text-xs font-bold text-violet-600 hover:text-violet-700 bg-white px-3 py-1.5 rounded-lg border border-violet-100 hover:bg-violet-50 transition-colors"
                >
                  排期
                </button>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* 灵感库 */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600">
              <Lightbulb size={20} />
            </div>
            <div>
              <h3 className="font-bold text-slate-900">爆款灵感库</h3>
              <p className="text-xs text-slate-500">暂未接入实时数据源 · 可用下方 AI 生成选题</p>
            </div>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="搜索灵感关键词..."
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
            />
          </div>
        </div>

        <div className="flex gap-2 mb-6 overflow-x-auto pb-2 scrollbar-hide">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setFilter(cat.id)}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all whitespace-nowrap ${
                filter === cat.id
                  ? 'bg-amber-600 text-white shadow-md shadow-amber-600/20'
                  : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {filteredInspirations.length === 0 && (
            <div className="col-span-full py-10 text-center">
              <Lightbulb size={28} className="mx-auto text-slate-300 mb-3" />
              <p className="text-sm font-bold text-slate-500">灵感库暂未接入数据源</p>
              <p className="text-xs text-slate-400 mt-1">可先用「AI 生成选题」获取选题建议</p>
            </div>
          )}
          {filteredInspirations.map((item) => (
            <motion.div
              key={item.id}
              whileHover={{ y: -4 }}
              className="group bg-white rounded-2xl border border-slate-100 overflow-hidden hover:shadow-xl hover:shadow-slate-200/50 transition-all"
            >
              <div className="relative aspect-[4/3] overflow-hidden">
                <img
                  src={item.thumbnail}
                  alt={item.title}
                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                  referrerPolicy="no-referrer"
                />
                <div className="absolute top-3 left-3">
                  <PlatformIcon platform={item.platform} />
                </div>
                <div className="absolute top-3 right-3">
                  <div className="w-8 h-8 rounded-full bg-black/20 backdrop-blur-md flex items-center justify-center text-white">
                    {item.platform === 'OfficialAccount' ? <BookOpen size={18} /> : <PlayCircle size={18} />}
                  </div>
                </div>
              </div>

              <div className="p-4">
                <h4 className="text-sm font-bold text-slate-900 line-clamp-2 mb-3 leading-snug group-hover:text-amber-600 transition-colors">
                  {item.title}
                </h4>
                <div className="flex flex-wrap gap-1.5 mb-4">
                  {item.tags.map((tag, idx) => (
                    <span key={idx} className="text-[10px] text-slate-400 font-medium">
                      #{tag}
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-slate-50">
                  <div className="flex items-center gap-1.5 text-slate-400">
                    <Heart size={14} className="text-rose-500 fill-rose-500" />
                    <span className="text-xs font-bold">{(item.likes / 1000).toFixed(1)}k</span>
                  </div>
                  <button
                    onClick={() => onSchedule(item.platform, item.title)}
                    className="text-[10px] font-bold text-blue-600 hover:text-blue-700 bg-blue-50 px-2 py-1 rounded-lg transition-colors"
                  >
                    立即排期
                  </button>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </div>
  );
}
