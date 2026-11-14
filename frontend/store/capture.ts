import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { persistedStorage } from './settings';
import { uid } from '@/lib/utils';
import type { LeadSource } from '@/types';

export type CaptureStatus =
  | 'pending' // 已导入，待识别
  | 'ocr' // OCR 识别中
  | 'ocr-done' // 文本就绪（OCR 完成 / 直接粘贴），待 AI 分析
  | 'analyzing' // AI 分析中
  | 'analyzed' // 分析完成
  | 'error';

/** 输入渠道：截图走本地 OCR；文本渠道跳过 OCR 直接分析；AI 挖掘渠道直接生成 B 端线索 */
export type CaptureChannel = 'screenshot' | 'text' | 'ai-mine';

/** 内容来源平台 */
export type SourcePlatform =
  | 'ShortVideo' // 抖音/快手等短视频评论
  | 'RedNote' // 小红书笔记评论
  | 'WeChatChannels' // 微信视频号
  | 'OfficialAccount' // 公众号留言/文章
  | 'PrivateMessage' // 私信咨询
  | 'Other';

export const PLATFORM_LABELS: Record<SourcePlatform, string> = {
  ShortVideo: '抖音/快手',
  RedNote: '小红书',
  WeChatChannels: '视频号',
  OfficialAccount: '公众号',
  PrivateMessage: '私信',
  Other: '其他渠道',
};

/** 采集平台 → 线索管理的来源类型映射 */
export const PLATFORM_TO_LEAD_SOURCE: Record<SourcePlatform, LeadSource> = {
  ShortVideo: 'ShortVideo',
  RedNote: 'RedNote',
  WeChatChannels: 'WeChatChannels',
  OfficialAccount: 'OfficialAccount',
  PrivateMessage: 'PrivateMessage',
  Other: 'SystemCaptured',
};

export interface LeadDemand {
  style?: string;
  space?: string;
  budgetRange?: string;
  timeline?: string;
  city?: string;
}

export interface ExtractedLead {
  id: string;
  authorName: string;
  rawContent: string;
  intentScore: number;
  intentLevel: 'High' | 'Medium' | 'Low';
  signals: string[];
  demand: LeadDemand;
  suggestedReply: string;
  saved: boolean;
}

export interface CaptureItem {
  id: string;
  title: string;
  /** 输入渠道：截图 OCR / 直接粘贴文本 */
  channel: CaptureChannel;
  /** 内容来源平台 */
  platform: SourcePlatform;
  /** 压缩后的预览图（纯 base64，不持久化）；文本渠道为空 */
  imageBase64?: string;
  /** 主进程落盘的原图路径 */
  imagePath?: string;
  /** 文本内容：截图渠道为 OCR 结果，文本渠道为粘贴原文 */
  ocrText?: string;
  ocrLineCount?: number;
  status: CaptureStatus;
  error?: string;
  leads: ExtractedLead[];
  createdAt: string;
}

/** 已入池的线索（后续接入线索管理模块） */
export interface PoolLead {
  id: string;
  name: string;
  source: string;
  demand: string;
  score: number;
  reply: string;
  fromCaptureId: string;
  createdAt: string;
}

interface CaptureState {
  items: CaptureItem[];
  pool: PoolLead[];
  add: (item: {
    title: string;
    channel: CaptureChannel;
    platform: SourcePlatform;
    imageBase64?: string;
    text?: string;
  }) => string;
  update: (id: string, patch: Partial<CaptureItem>) => void;
  remove: (id: string) => void;
  setLeads: (id: string, leads: ExtractedLead[]) => void;
  saveToPool: (captureId: string, leadIds: string[]) => number;
  clear: () => void;
}

export const useCaptureStore = create<CaptureState>()(
  persist(
    (set) => ({
      items: [],
      pool: [],

      add: (item) => {
        const id = uid('cap');
        const isText = item.channel === 'text';
        const isMine = item.channel === 'ai-mine';
        const text = item.text ?? '';
        set((s) => ({
          items: [
            {
              id,
              title: item.title,
              channel: item.channel,
              platform: item.platform,
              imageBase64: item.imageBase64 ?? '',
              // 文本渠道直接把原文作为待分析内容；AI 挖掘渠道无需 OCR 文本
              ocrText: isText ? text : isMine ? (text || undefined) : undefined,
              ocrLineCount: isText ? (text ? text.split('\n').length : 0) : undefined,
              // 截图渠道待 OCR；文本渠道跳过 OCR 待 AI 分析；AI 挖掘渠道待挖掘
              status: (isText ? 'ocr-done' : 'pending') as CaptureStatus,
              leads: [],
              createdAt: new Date().toISOString(),
            },
            ...s.items,
          ],
        }));
        return id;
      },

      update: (id, patch) =>
        set((s) => ({
          items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
        })),

      remove: (id) =>
        set((s) => ({ items: s.items.filter((i) => i.id !== id) })),

      setLeads: (id, leads) =>
        set((s) => ({
          items: s.items.map((i) =>
            i.id === id ? { ...i, leads, status: 'analyzed' as const } : i
          ),
        })),

      saveToPool: (captureId, leadIds) => {
        let added = 0;
        set((s) => {
          const cap = s.items.find((i) => i.id === captureId);
          if (!cap) return s;
          const fresh = cap.leads.filter(
            (l) => leadIds.includes(l.id) && !l.saved
          );
          if (!fresh.length) return s;
          added = fresh.length;
          const leadSource =
            cap.channel === 'ai-mine' ? 'AiMined' : (PLATFORM_TO_LEAD_SOURCE[cap.platform] ?? 'SystemCaptured');
          const poolAdds: PoolLead[] = fresh.map((l) => ({
            id: uid('pl'),
            name: l.authorName,
            source: leadSource,
            demand:
              [
                l.demand.style,
                l.demand.space,
                l.demand.timeline,
                l.demand.city,
              ]
                .filter(Boolean)
                .join(' · ') || l.rawContent.slice(0, 40),
            score: l.intentScore,
            reply: l.suggestedReply,
            fromCaptureId: captureId,
            createdAt: new Date().toISOString(),
          }));
          return {
            pool: [...poolAdds, ...s.pool],
            items: s.items.map((i) =>
              i.id === captureId
                ? {
                    ...i,
                    leads: i.leads.map((l) =>
                      leadIds.includes(l.id) ? { ...l, saved: true } : l
                    ),
                  }
                : i
            ),
          };
        });
        return added;
      },

      clear: () => set({ items: [], pool: [] }),
    }),
    {
      name: 'dtc-dms:capture',
      storage: persistedStorage,
      version: 1,
      // 旧版本数据缺少 channel / platform 字段，迁移时补默认值（视为短视频截图）
      migrate: (persisted: unknown, version: number) => {
        const state = (persisted ?? {}) as Record<string, unknown>;
        if (version < 1 && Array.isArray(state.items)) {
          state.items = (state.items as Record<string, unknown>[]).map((i) => ({
            channel: (i.channel as CaptureChannel) ?? 'screenshot',
            platform: (i.platform as SourcePlatform) ?? 'ShortVideo',
            ...i,
          }));
        }
        return state as unknown as CaptureState;
      },
      // 预览图不持久化（体积大），只保留 OCR 文本与提取结果
      partialize: (s) =>
        ({
          items: s.items.map((i) => ({ ...i, imageBase64: '' })),
          pool: s.pool,
        }) as CaptureState,
    }
  )
);
