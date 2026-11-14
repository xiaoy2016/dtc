import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import { toast } from '@/components/ui/Toast';
import {
  uid,
  toDateStr,
  weekStart,
  addDays,
  todayStr,
  WEEK_VIEW_LABELS,
} from '@/lib/utils';
import type { ContentPlatform, ContentPlan, ScheduleItem, OpsPlan, CalendarViewMode } from '@/types';

/* ------------------------------ 周工具 ------------------------------ */
/* 日期工具统一收敛在 frontend/lib/utils.ts，此处 re-export 让既有调用方无需改动 */

export { weekStart, addDays, todayStr };

/**
 * 根据日历视图模式与导航偏移计算锚定日期（YYYY-MM-DD）。
 * - day：偏移 N 天
 * - week：偏移 N 周
 * - month：偏移 N 个月（先归一到 1 号再加减，避免 31 日溢出跳月）
 */
export function calendarAnchorDate(
  view: CalendarViewMode,
  navOffset: number,
  today = new Date()
): string {
  const d = new Date(today);
  if (navOffset !== 0) {
    if (view === 'day') {
      d.setDate(d.getDate() + navOffset);
    } else if (view === 'week') {
      d.setDate(d.getDate() + navOffset * 7);
    } else {
      d.setDate(1);
      d.setMonth(d.getMonth() + navOffset);
    }
  }
  return toDateStr(d);
}

export function currentWeek(today = new Date()): { date: string; day: string }[] {
  const start = weekStart(today);
  return Array.from({ length: 7 }, (_, i) => ({
    date: addDays(start, i),
    day: WEEK_VIEW_LABELS[i],
  }));
}

/* ------------------------------ 月工具 ------------------------------ */

/** 月视图起始日（含上个月尾部补齐到周一） */
export function monthGridStart(today = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth(), 1);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return toDateStr(d);
}

/** 月视图 42 格（6 行 × 7 列） */
export function currentMonthGrid(today = new Date()): { date: string; day: string; inCurrentMonth: boolean }[] {
  const start = monthGridStart(today);
  const curMonth = today.getMonth();
  return Array.from({ length: 42 }, (_, i) => {
    const date = addDays(start, i);
    const d = new Date(`${date}T00:00:00`);
    return { date, day: WEEK_VIEW_LABELS[i % 7], inCurrentMonth: d.getMonth() === curMonth };
  });
}

export function selectMonthItems(items: ScheduleItem[], today = new Date()): ScheduleItem[] {
  const start = monthGridStart(today);
  const end = addDays(start, 41);
  return items.filter((i) => i.date >= start && i.date <= end);
}

/* ------------------------------ Store ------------------------------ */

interface OnlineOpsState {
  items: ScheduleItem[];
  plans: ContentPlan[];
  opsPlan: OpsPlan | null;
  businessProfile: string;
  /** SQLite 是否已加载（仅首次） */
  loaded: boolean;

  /** 从 SQLite 全量加载 */
  loadFromDb: () => Promise<void>;

  addItem: (item: Omit<ScheduleItem, 'id'>) => string;
  updateItem: (id: string, patch: Partial<ScheduleItem>) => void;
  removeItem: (id: string) => void;
  togglePublished: (id: string, metrics?: { exposure?: number; clicks?: number; leadsCaptured?: number }) => void;
  updatePlan: (platform: ContentPlatform, patch: Partial<ContentPlan>) => void;
  /** 批量写入排期草稿，返回生成的排期 id 列表（用于生成工单） */
  addDraftItems: (drafts: Omit<ScheduleItem, 'id'>[]) => string[];
  setOpsPlan: (plan: OpsPlan | null) => void;
  setBusinessProfile: (profile: string) => void;
  /** 清空所有排期（保留 plans 配置） */
  clearAllItems: () => void;
}

/** 容错解析 content_plans.directions（DB 里是 JSON 字符串，降级实现/坏数据兜底为空数组） */
function parseDirections(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw as string[];
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const DEFAULT_PLANS: ContentPlan[] = [
  { platform: 'TikTok', weeklyTarget: 2, directions: ['陶瓷装修案例', '产品实测', '装修避坑', '优惠活动'] },
  { platform: 'WeChatChannels', weeklyTarget: 2, directions: ['本地装修案例', '瓷砖铺贴效果', '产品质感实测', '线上专属优惠'] },
  { platform: 'OfficialAccount', weeklyTarget: 1, directions: ['陶瓷装修知识', '产品解读', '门店活动', '客户案例复盘'] },
  { platform: 'RedNote', weeklyTarget: 2, directions: ['装修效果图种草', '瓷砖避坑笔记', '门店探店', '客户家装故事'] },
  { platform: 'Kuaishou', weeklyTarget: 1, directions: ['瓷砖铺贴实拍', '装修干货', '门店活动'] },
];

export const useOnlineOpsStore = create<OnlineOpsState>((set, get) => ({
  items: [],
  plans: DEFAULT_PLANS,
  opsPlan: null,
  businessProfile: '',
  loaded: false,

  /** 从 SQLite 全量加载所有数据 */
  loadFromDb: async () => {
    try {
      const [dbItems, dbPlans, dbOpsPlan] = await Promise.all([
        bridge.ops.scheduleList(),
        bridge.ops.planList(),
        // OP-02：AI 运营计划按本周周一起始键读回，重启/切 tab 后计划卡片不再丢失
        bridge.ops.opsPlanGet(weekStart()),
      ]);

      // 转换 DB 行到前端类型
      const items: ScheduleItem[] = dbItems.map((r) => ({
        id: r.id,
        date: r.date,
        platform: r.platform,
        title: r.title,
        type: r.type,
        status: r.status,
        time: r.time ?? undefined,
        content: r.content ?? undefined,
        exposure: r.exposure ?? 0,
        clicks: r.clicks ?? 0,
        leadsCaptured: r.leadsCaptured ?? 0,
        publishedAt: r.publishedAt ?? undefined,
        publishedUrl: r.publishedUrl ?? undefined,
        channelAccountId: r.channelAccountId ?? undefined,
      }));

      const plans: ContentPlan[] = dbPlans.length > 0
        ? dbPlans.map((r) => ({
            platform: r.platform,
            weeklyTarget: r.weeklyTarget,
            directions: Array.isArray(r.directions)
              ? r.directions
              : parseDirections(r.directions),
          }))
        : DEFAULT_PLANS;

      set({ items, plans, opsPlan: dbOpsPlan, loaded: true });
    } catch (err) {
      console.error('[online-ops] loadFromDb failed:', err);
      set({ loaded: true });
    }
  },

  addItem: (item) => {
    const id = uid('sch');
    const scheduleItem: ScheduleItem = { ...item, id };
    set((s) => ({ items: [...s.items, scheduleItem] }));

    // 异步写入 SQLite（不阻塞 UI）；写库失败回滚内存并提示，避免「界面有、重启丢」
    bridge.ops
      .scheduleAdd({
        id,
        date: scheduleItem.date,
        platform: scheduleItem.platform,
        title: scheduleItem.title,
        type: scheduleItem.type,
        status: scheduleItem.status,
        time: scheduleItem.time ?? null,
        content: scheduleItem.content ?? null,
        exposure: scheduleItem.exposure ?? 0,
        clicks: scheduleItem.clicks ?? 0,
        leadsCaptured: scheduleItem.leadsCaptured ?? 0,
        publishedAt: scheduleItem.publishedAt ?? null,
      })
      .catch((e) => {
        set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
        toast.error(`排期保存失败：${(e as Error).message}`);
      });
    return id;
  },

  updateItem: (id, patch) => {
    const prev = get().items.find((i) => i.id === id);
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    }));
    bridge.ops.scheduleUpdate(id, patch).catch((e) => {
      if (prev) {
        set((s) => ({ items: s.items.map((i) => (i.id === id ? prev : i)) }));
      }
      toast.error(`排期更新失败：${(e as Error).message}`);
    });
  },

  removeItem: (id) => {
    const prev = get().items.find((i) => i.id === id);
    set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    bridge.ops.scheduleRemove(id).catch((e) => {
      if (prev) {
        set((s) => ({ items: [...s.items, prev] }));
      }
      toast.error(`排期删除失败：${(e as Error).message}`);
    });
  },

  togglePublished: (id, metrics) => {
    const current = get().items.find((i) => i.id === id);
    if (!current) return;

    let patch: Partial<ScheduleItem>;
    if (current.status === 'Published') {
      // OP-13：撤回时一并清理发布痕迹字段（效果数据真值在 publish_records，不会丢历史），
      // 避免再次发布后 publishedAt 展示旧发布时间的语义混乱
      patch = {
        status: 'Planned' as const,
        exposure: 0,
        clicks: 0,
        leadsCaptured: 0,
        publishedAt: undefined,
      };
    } else {
      // v0.3 P04：发布时间真值在 publish_records，此处仅同步状态与效果数据
      patch = {
        status: 'Published' as const,
        ...(metrics?.exposure != null ? { exposure: metrics.exposure } : {}),
        ...(metrics?.clicks != null ? { clicks: metrics.clicks } : {}),
        ...(metrics?.leadsCaptured != null ? { leadsCaptured: metrics.leadsCaptured } : {}),
      };
    }
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    }));
    bridge.ops.scheduleUpdate(id, patch).catch((e) => {
      set((s) => ({ items: s.items.map((i) => (i.id === id ? current : i)) }));
      toast.error(`状态更新失败：${(e as Error).message}`);
    });
  },

  updatePlan: (platform, patch) => {
    const prev = get().plans.find((p) => p.platform === platform);
    set((s) => ({
      plans: s.plans.map((p) => (p.platform === platform ? { ...p, ...patch } : p)),
    }));
    bridge.ops.planUpdate(platform, patch).catch((e) => {
      if (prev) {
        set((s) => ({ plans: s.plans.map((p) => (p.platform === platform ? prev : p)) }));
      }
      toast.error(`平台目标保存失败：${(e as Error).message}`);
    });
  },

  addDraftItems: (drafts) => {
    const newItems = drafts.map((d) => ({ ...d, id: uid('sch') }));
    set((s) => ({
      items: [...s.items, ...newItems],
    }));
    // 批量写入 SQLite
    for (const item of newItems) {
      bridge.ops
        .scheduleAdd({
          id: item.id,
          date: item.date,
          platform: item.platform,
          title: item.title,
          type: item.type,
          status: item.status,
          time: item.time ?? null,
          content: item.content ?? null,
        })
        .catch((e) => {
          toast.error(`排期批量写入失败：${(e as Error).message}`);
        });
    }
    return newItems.map((i) => i.id);
  },

  setOpsPlan: (plan) => {
    set({ opsPlan: plan });
    if (plan) {
      bridge.ops.opsPlanSave(plan).catch((e) => {
        toast.error(`AI 计划保存失败：${(e as Error).message}`);
      });
    } else {
      // OP-03：清空时同步持久化清除，避免修复 OP-02 读回后旧计划复活
      bridge.ops.opsPlanClear().catch((e) => {
        toast.error(`AI 计划清除失败：${(e as Error).message}`);
      });
    }
  },

  setBusinessProfile: (profile) => {
    set({ businessProfile: profile });
    // businessProfile 暂存 JSON store（低频字段）
    bridge.store
      .set('dtc-dms:businessProfile', profile)
      .catch((e) => toast.error(`运营条件保存失败：${(e as Error).message}`));
  },

  clearAllItems: () => {
    set({ items: [] });
    bridge.ops.scheduleClear().catch((e) => {
      toast.error(`清空排期失败：${(e as Error).message}`);
    });
    // OP-03：连同已持久化的 AI 计划一并清除
    get().setOpsPlan(null);
  },
}));

/* ------------------------------ 派生选择器 ------------------------------ */

export function selectWeekItems(items: ScheduleItem[], today = new Date()): ScheduleItem[] {
  const start = weekStart(today);
  const end = addDays(start, 6);
  return items.filter((i) => i.date >= start && i.date <= end);
}

export function selectPlanProgress(
  items: ScheduleItem[],
  plans: ContentPlan[],
  today = new Date()
): (ContentPlan & { publishedCount: number })[] {
  const week = selectWeekItems(items, today);
  return plans.map((p) => ({
    ...p,
    publishedCount: week.filter(
      (i) => i.platform === p.platform && i.status === 'Published'
    ).length,
  }));
}

export function selectWeekMetrics(items: ScheduleItem[], today = new Date()) {
  const week = selectWeekItems(items, today).filter((i) => i.status === 'Published');
  return {
    published: week.length,
    planned: selectWeekItems(items, today).length,
    exposure: week.reduce((n, i) => n + (i.exposure ?? 0), 0),
    clicks: week.reduce((n, i) => n + (i.clicks ?? 0), 0),
    leads: week.reduce((n, i) => n + (i.leadsCaptured ?? 0), 0),
  };
}

/**
 * 按周偏移量取指标，用于环比对比。
 * weekOffset = 0 本周, -1 上周, -2 上上周
 */
export function selectWeekMetricsByOffset(
  items: ScheduleItem[],
  weekOffset: number,
  today = new Date()
) {
  const d = new Date(today);
  d.setDate(d.getDate() + weekOffset * 7);
  return selectWeekMetrics(items, d);
}

/**
 * 计算本周 vs 上周的环比 delta（百分比变化）
 * 返回正数表示上升，负数表示下降；上周为 0 且本周有值时返回 null（从无到有不折算百分比，
 * 展示层显示「—」，避免「1 次曝光与 1 万次曝光都是 +100%」的语义失真）
 */
export function calcWeekOverWeekDelta(items: ScheduleItem[]) {
  const thisWeek = selectWeekMetricsByOffset(items, 0);
  const lastWeek = selectWeekMetricsByOffset(items, -1);

  const pct = (cur: number, prev: number): number | null => {
    if (prev === 0 && cur === 0) return 0;
    if (prev === 0) return null;
    return Math.round(((cur - prev) / prev) * 100);
  };

  return {
    thisWeek,
    lastWeek,
    delta: {
      exposure: pct(thisWeek.exposure, lastWeek.exposure),
      clicks: pct(thisWeek.clicks, lastWeek.clicks),
      leads: pct(thisWeek.leads, lastWeek.leads),
      published: pct(thisWeek.published, lastWeek.published),
    },
  };
}

export function selectMonthMetrics(items: ScheduleItem[], today = new Date()) {
  const month = selectMonthItems(items, today).filter((i) => i.status === 'Published');
  return {
    published: month.length,
    planned: selectMonthItems(items, today).length,
    exposure: month.reduce((n, i) => n + (i.exposure ?? 0), 0),
    clicks: month.reduce((n, i) => n + (i.clicks ?? 0), 0),
    leads: month.reduce((n, i) => n + (i.leadsCaptured ?? 0), 0),
  };
}

export function selectOverdue(items: ScheduleItem[], today = new Date()): ScheduleItem[] {
  const t = todayStr();
  return items.filter((i) => i.status === 'Planned' && (i.date ?? '') < t);
}
