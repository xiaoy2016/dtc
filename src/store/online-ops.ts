import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import { uid } from '@/lib/utils';
import type { ContentPlatform, ContentPlan, ScheduleItem, OpsPlan, CalendarViewMode } from '@/types';

/* ------------------------------ 周工具 ------------------------------ */

export function weekStart(today = new Date()): string {
  const d = new Date(today);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + n);
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayStr(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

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
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export function currentWeek(today = new Date()): { date: string; day: string }[] {
  const start = weekStart(today);
  return Array.from({ length: 7 }, (_, i) => ({
    date: addDays(start, i),
    day: WEEKDAYS[i],
  }));
}

/* ------------------------------ 月工具 ------------------------------ */

/** 月视图起始日（含上个月尾部补齐到周一） */
export function monthGridStart(today = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth(), 1);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 月视图 42 格（6 行 × 7 列） */
export function currentMonthGrid(today = new Date()): { date: string; day: string; inCurrentMonth: boolean }[] {
  const start = monthGridStart(today);
  const curMonth = today.getMonth();
  return Array.from({ length: 42 }, (_, i) => {
    const date = addDays(start, i);
    const d = new Date(`${date}T00:00:00`);
    return { date, day: WEEKDAYS[i % 7], inCurrentMonth: d.getMonth() === curMonth };
  });
}

export function selectMonthItems(items: ScheduleItem[], today = new Date()): ScheduleItem[] {
  const start = monthGridStart(today);
  const end = addDays(start, 41);
  return items.filter((i) => i.date >= start && i.date <= end);
}

/* ------------------------------ Store ------------------------------ */

interface TicketLogEntry {
  id: string;
  title: string;
  platform: ContentPlatform;
  at: string;
}

interface OnlineOpsState {
  items: ScheduleItem[];
  plans: ContentPlan[];
  opsPlan: OpsPlan | null;
  businessProfile: string;
  ticketLogs: TicketLogEntry[];
  /** SQLite 是否已加载（仅首次） */
  loaded: boolean;

  /** 从 SQLite 全量加载 */
  loadFromDb: () => Promise<void>;

  addItem: (item: Omit<ScheduleItem, 'id'>) => string;
  updateItem: (id: string, patch: Partial<ScheduleItem>) => void;
  removeItem: (id: string) => void;
  togglePublished: (id: string, metrics?: { exposure?: number; clicks?: number; leadsCaptured?: number }) => void;
  updatePlan: (platform: ContentPlatform, patch: Partial<ContentPlan>) => void;
  logTicket: (title: string, platform: ContentPlatform) => void;
  addDraftItems: (drafts: Omit<ScheduleItem, 'id'>[]) => void;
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
];

export const useOnlineOpsStore = create<OnlineOpsState>((set, get) => ({
  items: [],
  plans: DEFAULT_PLANS,
  opsPlan: null,
  businessProfile: '',
  ticketLogs: [],
  loaded: false,

  /** 从 SQLite 全量加载所有数据 */
  loadFromDb: async () => {
    try {
      const [dbItems, dbPlans, dbTickets] = await Promise.all([
        bridge.ops.scheduleList(),
        bridge.ops.planList(),
        bridge.ops.ticketLogList(50),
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

      const ticketLogs: TicketLogEntry[] = dbTickets.map((r) => ({
        id: r.id,
        title: r.title,
        platform: r.platform,
        at: r.at,
      }));

      set({ items, plans, ticketLogs, loaded: true });
    } catch (err) {
      console.error('[online-ops] loadFromDb failed:', err);
      set({ loaded: true });
    }
  },

  addItem: (item) => {
    const id = uid('sch');
    const scheduleItem: ScheduleItem = { ...item, id };
    set((s) => ({ items: [...s.items, scheduleItem] }));

    // 异步写入 SQLite（不阻塞 UI）
    void bridge.ops.scheduleAdd({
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
    });
    return id;
  },

  updateItem: (id, patch) => {
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    }));
    void bridge.ops.scheduleUpdate(id, patch);
  },

  removeItem: (id) => {
    set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    void bridge.ops.scheduleRemove(id);
  },

  togglePublished: (id, metrics) => {
    const current = get().items.find((i) => i.id === id);
    if (!current) return;

    let patch: Partial<ScheduleItem>;
    if (current.status === 'Published') {
      patch = { status: 'Planned' as const };
    } else {
      patch = {
        status: 'Published' as const,
        publishedAt: new Date().toISOString(),
        ...(metrics?.exposure != null ? { exposure: metrics.exposure } : {}),
        ...(metrics?.clicks != null ? { clicks: metrics.clicks } : {}),
        ...(metrics?.leadsCaptured != null ? { leadsCaptured: metrics.leadsCaptured } : {}),
      };
    }
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    }));
    void bridge.ops.scheduleUpdate(id, patch);
  },

  updatePlan: (platform, patch) => {
    set((s) => ({
      plans: s.plans.map((p) => (p.platform === platform ? { ...p, ...patch } : p)),
    }));
    void bridge.ops.planUpdate(platform, patch);
  },

  logTicket: (title, platform) => {
    const entry: TicketLogEntry = {
      id: uid('tkt'),
      title,
      platform,
      at: new Date().toISOString(),
    };
    set((s) => ({
      ticketLogs: [entry, ...s.ticketLogs].slice(0, 50),
    }));
    void bridge.ops.ticketLogAdd(title, platform);
  },

  addDraftItems: (drafts) => {
    const newItems = drafts.map((d) => ({ ...d, id: uid('sch') }));
    set((s) => ({
      items: [...s.items, ...newItems],
    }));
    // 批量写入 SQLite
    for (const item of newItems) {
      void bridge.ops.scheduleAdd({
        id: item.id,
        date: item.date,
        platform: item.platform,
        title: item.title,
        type: item.type,
        status: item.status,
        time: item.time ?? null,
        content: item.content ?? null,
      });
    }
  },

  setOpsPlan: (plan) => {
    set({ opsPlan: plan });
    if (plan) {
      void bridge.ops.opsPlanSave(plan);
    }
  },

  setBusinessProfile: (profile) => {
    set({ businessProfile: profile });
    // businessProfile 暂存 JSON store（低频字段）
    void bridge.store.set('dtc-dms:businessProfile', profile);
  },

  clearAllItems: () => {
    set({ items: [], ticketLogs: [], opsPlan: null });
    void bridge.ops.scheduleClear();
    void bridge.ops.ticketLogClear();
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
 * 返回正数表示上升，负数表示下降
 */
export function calcWeekOverWeekDelta(items: ScheduleItem[]) {
  const thisWeek = selectWeekMetricsByOffset(items, 0);
  const lastWeek = selectWeekMetricsByOffset(items, -1);

  const pct = (cur: number, prev: number): number => {
    if (prev === 0 && cur === 0) return 0;
    if (prev === 0) return 100; // 从无到有，显示 +100%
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
