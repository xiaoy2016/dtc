/**
 * 线上运营模块 —— 共享常量定义
 * 所有子组件统一从这里导入，避免重复定义
 */
import type { ContentPlatform, ContentType } from '@/types';

/** 平台中文名 */
export const PLATFORM_LABEL: Record<ContentPlatform, string> = {
  TikTok: '抖音',
  WeChatChannels: '视频号',
  OfficialAccount: '公众号',
  RedNote: '小红书',
  Kuaishou: '快手',
};

/** 平台品牌色（用于图表、Badge 等） */
export const PLATFORM_COLORS: Record<ContentPlatform, string> = {
  TikTok: '#0f172a',
  WeChatChannels: '#10b981',
  OfficialAccount: '#059669',
  RedNote: '#ff2442',
  Kuaishou: '#ff6a00',
};

/** 内容方向分类的人类可读描述 */
export const CATEGORY_LABEL: Record<string, string> = {
  '场景案例': '真实使用场景与客户案例展示',
  '干货教程': '实用知识与选购/避坑教程',
  '产品展示': '产品细节与卖点展示',
  '优惠活动': '促销优惠信息',
  '热点结合': '结合当下热点的内容',
  '知识科普': '行业知识科普',
  // 兼容旧版分类
  '选购指南': '教用户怎么选产品',
  '产品实测': '产品性能测试展示',
};

/** 内容方向分类对应的样式配色（背景+文字+边框） */
export const CATEGORY_COLORS: Record<string, string> = {
  '场景案例': 'bg-blue-50 text-blue-600 border-blue-100',
  '干货教程': 'bg-amber-50 text-amber-600 border-amber-100',
  '产品展示': 'bg-violet-50 text-violet-600 border-violet-100',
  '优惠活动': 'bg-rose-50 text-rose-600 border-rose-100',
  '热点结合': 'bg-cyan-50 text-cyan-600 border-cyan-100',
  '知识科普': 'bg-emerald-50 text-emerald-600 border-emerald-100',
  // 兼容旧版分类
  '选购指南': 'bg-amber-50 text-amber-600 border-amber-100',
  '产品实测': 'bg-violet-50 text-violet-600 border-violet-100',
};

/** 内容形式中文名 */
export const CONTENT_TYPE_LABEL: Record<ContentType, string> = {
  Video: '短视频',
  Article: '图文/文章',
  Campaign: '活动',
};

/** 默认周目标 */
export const DEFAULT_PLATFORM_TARGETS: Record<ContentPlatform, number> = {
  TikTok: 2,
  WeChatChannels: 2,
  OfficialAccount: 1,
  RedNote: 2,
  Kuaishou: 1,
};
