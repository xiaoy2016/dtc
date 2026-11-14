/**
 * B端获客 Store（智能获客页签 · 六步流水线）
 * 状态与动作按流水线阶段组织：画像 → 数据源 → 采集 → 线索池 → 入表 / 跟进
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import { useEmbedBrowser } from './embed-browser';
import { useSettingsStore } from './settings';
import { extractJson } from '@/lib/utils';
import { chatText } from '@/services/llm';
import { toast } from '@/components/ui/Toast';
import type {
  AiPageSummary,
  B2bBrowseAction,
  B2bBrowseLog,
  B2bBrowseLogQuery,
  B2bCollectSummary,
  B2bCompany,
  B2bCruiseConfig,
  B2bCruiseEvent,
  B2bCruiseSession,
  B2bIcpProfile,
  B2bLoginPolicy,
  B2bLoginState,
  B2bPublicPath,
  B2bRecoveryMode,
  B2bRelevance,
  B2bSessionStats,
  B2bSessionStatus,
  B2bSite,
  B2bSource,
  PageDigest,
} from '../../client/shared/contract';

export type {
  AiPageSummary,
  B2bBrowseAction,
  B2bBrowseLog,
  B2bBrowseLogQuery,
  B2bCompany,
  B2bCruiseConfig,
  B2bCruiseSession,
  B2bIcpProfile,
  B2bLoginPolicy,
  B2bLoginState,
  B2bPublicPath,
  B2bRecoveryMode,
  B2bRelevance,
  B2bSessionStats,
  B2bSessionStatus,
  B2bSite,
  B2bSource,
  B2bCollectSummary,
  PageDigest,
};

/* ---------- 流水线步骤（步骤条 / 页面切换 / 卡片徽章的唯一来源） ---------- */

export type B2bStepKey = 'icp' | 'sites' | 'cruise' | 'logs' | 'companies' | 'sources' | 'manual';

export interface B2bStep {
  key: B2bStepKey;
  badge: string;
  label: string;
  desc: string;
}

/** V3 步骤条（T-12-001/002）：①画像 ②网站池 ③巡航 ④浏览日志 ⑤线索池；
 *  sources/manual 为 V2 兼容键（步骤条不再展示，组件保留） */
export const B2B_STEPS: B2bStep[] = [
  { key: 'icp', badge: '①', label: '画像', desc: 'AI 生成理想客户画像（ICP）' },
  { key: 'sites', badge: '②', label: '网站池', desc: '管理自主浏览的目标站点（登录策略与免登录页面）' },
  { key: 'cruise', badge: '③', label: '巡航', desc: '自主浏览引擎：代替你在网站池里慢慢看，登录墙自动换站' },
  { key: 'logs', badge: '④', label: '浏览日志', desc: '引擎看了什么全程留痕：摘要/相关性/反馈，可回看导出' },
  { key: 'companies', badge: '⑤', label: '线索池', desc: '相关性过滤 → 评分排序 → 入表 CRM → 跟进' },
];

/** V2 兼容步骤 → V3 归一（旧调用点 setStep('manual'/'sources') 统一落位，防步骤数组越界） */
export function normalizeStepKey(step: B2bStepKey): B2bStepKey {
  if (step === 'sources') return 'sites';
  if (step === 'manual') return 'cruise';
  return step;
}

/** 流水线各步完成态（V3：引擎自带柔性路由，不再强制人工确认） */
export function computeB2bStepFlags(
  b2b: {
    icp: B2bIcpProfile | null;
    selectedSourceId: string | null;
    manualConfirmed: boolean;
    lastSummary: B2bCollectSummary | null;
    companies: B2bCompany[];
    sitesLoadedV3: boolean;
    enabledSitesAllLoginConfirmed: boolean;
  },
  pageUrl: string | null
): Record<B2bStepKey, boolean> {
  return {
    icp: Boolean(b2b.icp),
    sites: Boolean(b2b.sitesLoadedV3),
    // ③ 门禁（用户决策 2026-09-28）：站点池全部启用站点完成登录确认才可进入自主浏览
    cruise: Boolean(b2b.sitesLoadedV3) && b2b.enabledSitesAllLoginConfirmed,
    logs: true,
    companies: b2b.companies.length > 0,
    // V2 兼容键（步骤条不展示）
    sources: Boolean(b2b.selectedSourceId),
    manual: Boolean(b2b.manualConfirmed && pageUrl && (pageUrl.startsWith('https://') || pageUrl.startsWith('http://'))),
  };
}

/** 步骤是否解锁：前面所有步骤完成才可进入（严格顺序执行） */
export function isB2bStepUnlocked(key: B2bStepKey, flags: Record<B2bStepKey, boolean>): boolean {
  const idx = B2B_STEPS.findIndex((s) => s.key === key);
  return B2B_STEPS.slice(0, idx).every((s) => flags[s.key]);
}

/** 线索池最低分防抖定时器（setMinScore 用） */
let minScoreTimer: ReturnType<typeof setTimeout> | null = null;

/** ① ICP 生成提示词（AI 编排在渲染层，与 C 端分析服务同架构） */
const ICP_SYSTEM_PROMPT = `你是 B2B 获客专家。根据用户提供的公司官网介绍/产品线描述，推断"谁最可能购买我们的产品"，
产出结构化 ICP（理想客户画像）：

- industry：目标客户所属行业（1-3 个，顿号分隔）
- productLine：我们卖什么（一句话概括产品线与价值点）
- keywords：目标客户公司名/经营范围/项目中常出现的关键词（8-15 个，如"机械制造、精密加工、电子元件"）
- regions：重点目标区域（1-5 个，如"广东、长三角"）
- sizeHint：目标客户规模画像（如"50-500 人中型制造企业"）

只输出一个 JSON 对象，不要任何其他文字或代码块标记。
格式：{ "industry": "...", "productLine": "...", "keywords": ["..."], "regions": ["..."], "sizeHint": "..." }`;

export const B2B_SOURCE_TYPE_LABELS: Record<string, string> = {
  bid: '招投标',
  recruit: '招聘',
  gongshang: '工商',
  b2b: 'B2B',
  media: '社媒/搜索',
};

export const B2B_SIGNAL_LABELS: Record<string, string> = {
  bid: '发标',
  recruit: '招聘扩张',
  finance: '融资',
  new: '新设立',
};

/** 采集实时进度（b2b:progress 事件快照，驱动进度条） */
export interface B2bProgress {
  current: number;
  total: number;
  sourceName: string;
  phase: string;
  detail?: string;
}

interface B2bState {
  /** 流水线当前步（步骤条/页面切换唯一状态） */
  step: B2bStepKey;
  setStep: (key: B2bStepKey) => void;
  /** ① ICP 画像（null = 未生成） */
  icp: B2bIcpProfile | null;
  icpLoading: boolean;
  /** ② 数据源列表 */
  sources: B2bSource[];
  sourcesLoaded: boolean;
  /** ② 当前选中的数据源（单选；null = 未选择） */
  selectedSourceId: string | null;
  /** V3 网站池（WP-02）：站点列表 / 加载态 / 当前选中站点 */
  sites: B2bSite[];
  sitesLoadedV3: boolean;
  selectedSiteId: string | null;
  loadSites: () => Promise<void>;
  saveSite: (site: B2bSite) => Promise<void>;
  removeSite: (id: string) => Promise<void>;
  toggleSite: (id: string) => Promise<void>;
  selectSite: (id: string) => void;
  /** V3 浏览日志（WP-03）：分页列表 / 筛选 / 选中详情 */
  browseLogs: { items: B2bBrowseLog[]; total: number };
  logFilters: B2bBrowseLogQuery;
  selectedLogDetail: { log: B2bBrowseLog; digest: PageDigest | null; summary: AiPageSummary | null } | null;
  loadLogs: (filters?: B2bBrowseLogQuery) => Promise<void>;
  setLogFilters: (filters: B2bBrowseLogQuery) => void;
  loadLogDetail: (id: string) => Promise<void>;
  clearSelectedLog: () => void;
  setLogFeedback: (id: string, feedback: 'up' | 'down') => Promise<void>;
  purgeLogs: (days: number) => Promise<void>;
  /** ③ 人工调整已显式确认（点过「确认页面」按钮；重选数据源后复位） */
  manualConfirmed: boolean;
  /** ③ 显式确认当前页面（解锁 ④ 自动巡航的唯一途径） */
  confirmManual: () => void;
  /** 选择数据源：记录选中 + 右侧浏览器列打开该网址 + 跳到人工调整步 */
  selectSource: (id: string) => void;
  /** ④ 自动巡航进行中 + 最近批次汇总 */
  cruising: boolean;
  lastSummary: B2bCollectSummary | null;
  progressText: string;
  /** 巡航实时进度（null = 非巡航态） */
  progress: B2bProgress | null;
  /** P1-1 巡航模式：humanWatch 人盯盘（默认）/ auto 半自动整站巡航 */
  cruiseMode: 'humanWatch' | 'auto';
  setCruiseMode: (mode: 'humanWatch' | 'auto') => void;
  /** ⑤ 线索池（评分倒序） */
  companies: B2bCompany[];
  companiesLoaded: boolean;
  minScore: number;
  /** ⑥ 入表进行中 */
  pushing: boolean;

  loadIcp: () => Promise<void>;
  generateIcp: (rawInput: string) => Promise<void>;
  saveIcp: (icp: B2bIcpProfile) => Promise<void>;
  loadSources: (ensureDefaults?: boolean) => Promise<void>;
  saveSource: (source: B2bSource) => Promise<void>;
  removeSource: (id: string) => Promise<void>;
  toggleSource: (id: string) => Promise<void>;
  /** ④ 自动巡航：humanWatch=单页分析；auto=整站循环（rounds 每页轮数，maxPages 站内页数上限） */
  cruise: (rounds?: number, maxPages?: number) => Promise<void>;
  /** ④ 人盯盘单步：分析当前页一次（用户翻页后可再点） */
  cruiseHumanStep: () => Promise<void>;
  /** 请求中止当前巡航批次 */
  stopCruise: () => void;
  loadCompanies: () => Promise<void>;
  setMinScore: (score: number) => Promise<void>;
  ignoreCompany: (id: string) => Promise<void>;
  /** ⑥ 单条入表 */
  pushOne: (company: B2bCompany) => Promise<void>;
  pushAll: () => Promise<void>;
  /** V3 弱关联（T-07-030）：partial 低置信线索显示开关 */
  includePartial: boolean;
  setIncludePartial: (v: boolean) => void;
  /** 重置工作流：清空全部工作流数据并重建干净站点池（用户决策 2026-09-28） */
  resetWorkflow: () => Promise<void>;
  /** 登录统一管理（用户决策 2026-09-28）：已确认登录的站点 id（会话内） */
  loginConfirmedIds: string[];
  /** 确认某站已完成登录（② 步逐站登录，全部确认才解锁 ③） */
  confirmSiteLogin: (id: string) => void;
  /** V3 巡航会话（WP-12 T-12-044）：引擎控制台状态与事件流 */
  sessionInfo: B2bCruiseSession | null;
  cruiseEvents: B2bCruiseEvent[];
  sessionBusy: boolean;
  startSession: (config?: Partial<B2bCruiseConfig>) => Promise<void>;
  pauseSession: () => Promise<void>;
  resumeSession: () => Promise<void>;
  stopSession: () => Promise<void>;
  /** 恢复决策卡（T-F4-005，ADR-0014）：三选项显式决策，跨重启后引擎原地驱动浏览器列 */
  recoverSession: (mode: B2bRecoveryMode) => Promise<void>;
  pushCruiseEvent: (ev: B2bCruiseEvent) => void;
}

export const useB2bStore = create<B2bState>()((set, get) => ({
  step: 'icp',
  // setStep 归一：V2 调用点（gotoManual/gotoIcp 等）统一落到 V3 步骤，防 B2B_STEPS 越界
  setStep: (key) => set({ step: normalizeStepKey(key) }),
  icp: null,
  icpLoading: false,
  sources: [],
  sourcesLoaded: false,
  selectedSourceId: null,
  sites: [],
  sitesLoadedV3: false,
  selectedSiteId: null,
  browseLogs: { items: [], total: 0 },
  logFilters: {},
  selectedLogDetail: null,
  manualConfirmed: false,
  cruising: false,
  lastSummary: null,
  progressText: '空闲',
  progress: null,
  // P1-1：默认人盯盘——AI 只提炼"人看到的页面"，符合"人盯盘而非爬虫"主线
  cruiseMode: 'humanWatch',
  setCruiseMode: (mode) => set({ cruiseMode: mode }),
  companies: [],
  companiesLoaded: false,
  // 3 分起显：社媒/搜索来源的 AI 线索普遍 2-5 分（无招标/融资强信号），6 分门槛会过滤光
  minScore: 3,
  pushing: false,
  includePartial: false,
  loginConfirmedIds: [],
  sessionInfo: null,
  cruiseEvents: [],
  sessionBusy: false,

  loadIcp: async () => {
    try {
      set({ icp: await bridge.b2b.icpGet() });
    } catch (e) {
      toast.error((e as Error).message || '画像加载失败');
    }
  },

  generateIcp: async (rawInput) => {
    if (get().icpLoading) return;
    const input = rawInput.trim();
    if (input.length < 10) {
      toast.info('请先粘贴官网介绍/产品线描述（至少 10 字）');
      return;
    }
    set({ icpLoading: true });
    try {
      const raw = await chatText(
        [
          { role: 'system', content: ICP_SYSTEM_PROMPT },
          { role: 'user', content: `我们的官网/产品线描述：\n\n${input.slice(0, 4000)}` },
        ],
        { temperature: 0.3 }
      );
      const parsed = extractJson<Record<string, unknown>>(raw);
      if (!parsed) throw new Error('AI 返回格式异常，请重试或手动填写画像');
      const str = (k: string): string =>
        typeof parsed[k] === 'string' ? (parsed[k] as string).trim().slice(0, 200) : '';
      const arr = (v: unknown, max: number): string[] =>
        Array.isArray(v)
          ? v
              .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
              .map((x) => x.trim().slice(0, 30))
              .slice(0, max)
          : [];
      const keywords = arr(parsed.keywords, 15);
      if (keywords.length === 0) throw new Error('AI 未产出有效关键词，请补充更详细的描述后重试');
      const icp: B2bIcpProfile = {
        id: `icp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        industry: str('industry'),
        productLine: str('productLine'),
        keywords,
        regions: arr(parsed.regions, 5),
        sizeHint: str('sizeHint'),
        rawInput: input.slice(0, 4000),
        createdAt: new Date().toISOString(),
      };
      set({ icp: await bridge.b2b.icpSave(icp) });
      toast.success('ICP 画像已生成，可微调后保存');
    } catch (e) {
      toast.error((e as Error).message || '画像生成失败');
    } finally {
      set({ icpLoading: false });
    }
  },

  saveIcp: async (icp) => {
    try {
      set({ icp: await bridge.b2b.icpSave(icp) });
      toast.success('画像已保存');
    } catch (e) {
      toast.error((e as Error).message || '画像保存失败');
    }
  },

  loadSources: async (ensureDefaults) => {
    try {
      const sources = ensureDefaults ? await bridge.b2b.sourceEnsureDefaults() : await bridge.b2b.sourceList();
      set({ sources, sourcesLoaded: true });
    } catch (e) {
      toast.error((e as Error).message || '数据源加载失败');
    }
  },

  saveSource: async (source) => {
    try {
      const saved = await bridge.b2b.sourceSave(source);
      set((s) => ({
        sources: s.sources.some((x) => x.id === saved.id)
          ? s.sources.map((x) => (x.id === saved.id ? saved : x))
          : [...s.sources, saved],
      }));
      toast.success('数据源已保存');
    } catch (e) {
      toast.error((e as Error).message || '数据源保存失败');
    }
  },

  removeSource: async (id) => {
    try {
      await bridge.b2b.sourceRemove(id);
      set((s) => ({ sources: s.sources.filter((x) => x.id !== id) }));
    } catch (e) {
      toast.error((e as Error).message || '删除失败');
    }
  },

  toggleSource: async (id) => {
    const target = get().sources.find((s) => s.id === id);
    if (!target) return;
    const newEnabled = !target.enabled;
    // 乐观更新：先改本地状态，避免快速切换读到旧值
    set((s) => ({ sources: s.sources.map((x) => (x.id === id ? { ...x, enabled: newEnabled } : x)) }));
    try {
      const saved = await bridge.b2b.sourceSave({ ...target, enabled: newEnabled });
      set((s) => ({ sources: s.sources.map((x) => (x.id === id ? saved : x)) }));
    } catch (e) {
      // 回滚
      set((s) => ({ sources: s.sources.map((x) => (x.id === id ? { ...x, enabled: target.enabled } : x)) }));
      toast.error((e as Error).message || '更新失败');
    }
  },

  confirmManual: () => set({ manualConfirmed: true }),

  /* ---------- V3 网站池（WP-02）：数据动作，站点 UI 在 WP-12 接入 ---------- */

  loadSites: async () => {
    try {
      const sites = await bridge.b2bSites.list();
      set({ sites, sitesLoadedV3: true });
    } catch (e) {
      toast.error((e as Error).message || '网站池加载失败');
    }
  },

  saveSite: async (site) => {
    try {
      const saved = await bridge.b2bSites.upsert(site);
      set((s) => ({
        sites: s.sites.some((x) => x.id === saved.id)
          ? s.sites.map((x) => (x.id === saved.id ? saved : x))
          : [...s.sites, saved],
      }));
      toast.success('站点已保存');
    } catch (e) {
      toast.error((e as Error).message || '站点保存失败');
    }
  },

  removeSite: async (id) => {
    try {
      await bridge.b2bSites.remove(id);
      set((s) => ({
        sites: s.sites.filter((x) => x.id !== id),
        ...(s.selectedSiteId === id ? { selectedSiteId: null } : {}),
      }));
    } catch (e) {
      toast.error((e as Error).message || '删除失败');
    }
  },

  toggleSite: async (id) => {
    const target = get().sites.find((s) => s.id === id);
    if (!target) return;
    const next = !target.enabled;
    // 乐观更新（与 toggleSource 同模式）
    set((s) => ({ sites: s.sites.map((x) => (x.id === id ? { ...x, enabled: next } : x)) }));
    try {
      const saved = await bridge.b2bSites.toggle(id, next);
      set((s) => ({ sites: s.sites.map((x) => (x.id === id ? saved : x)) }));
    } catch (e) {
      set((s) => ({ sites: s.sites.map((x) => (x.id === id ? { ...x, enabled: target.enabled } : x)) }));
      toast.error((e as Error).message || '更新失败');
    }
  },

  selectSite: (id) => {
    // 流程顺序铁律沿用：必须先有 ICP 画像
    if (!get().icp) {
      toast.info('请先生成 ICP 画像（第 ① 步）');
      set({ step: 'icp' });
      return;
    }
    if (get().selectedSiteId === id) {
      set({ step: 'manual' });
      return;
    }
    const site = get().sites.find((s) => s.id === id);
    if (!site) return;
    set({ selectedSiteId: id, manualConfirmed: false, step: 'manual' });
    // 选中即在浏览器列打开站点主页（与 V2 selectSource 同语义，数据源不同）
    useEmbedBrowser.getState().openUrl(site.homepage, site.name);
  },

  /* ---------- V3 浏览日志（WP-03）：数据动作，日志面板 UI 在 WP-12 接入 ---------- */

  loadLogs: async (filters) => {
    const merged = { ...get().logFilters, ...filters };
    set({ logFilters: merged });
    try {
      const res = await bridge.b2bBlog.list({ limit: 50, ...merged });
      set({ browseLogs: res });
    } catch (e) {
      toast.error((e as Error).message || '浏览日志加载失败');
    }
  },

  setLogFilters: (filters) => {
    set({ logFilters: filters });
    void get().loadLogs(filters);
  },

  loadLogDetail: async (id) => {
    try {
      const detail = await bridge.b2bBlog.detail(id);
      set({ selectedLogDetail: detail });
    } catch (e) {
      toast.error((e as Error).message || '日志详情加载失败');
    }
  },

  clearSelectedLog: () => set({ selectedLogDetail: null }),

  setLogFeedback: async (id, feedback) => {
    // 本地乐观更新 + 主进程持久化（T-07-009/010）
    set((s) => ({
      browseLogs: {
        ...s.browseLogs,
        items: s.browseLogs.items.map((l) => (l.id === id ? { ...l, feedback } : l)),
      },
    }));
    try {
      await bridge.b2bBlog.feedback(id, feedback);
    } catch (e) {
      toast.error((e as Error).message || '反馈保存失败');
    }
  },

  purgeLogs: async (days) => {
    try {
      const { removed } = await bridge.b2bBlog.purge(days);
      toast.success(`已清理 ${removed} 条过期日志`);
      await get().loadLogs();
    } catch (e) {
      toast.error((e as Error).message || '清理失败');
    }
  },

  /* ---------- V3 巡航会话（WP-12）：控制台动作 + 事件流 ---------- */

  startSession: async (config) => {
    if (get().sessionBusy) return;
    const embed = useEmbedBrowser.getState();
    // 引擎驱动的是右侧可见页面（红线：全程前台可见）——启动前把浏览器列就绪：
    // 托管占位中先解除；列未开先打开；总是导航到网站池第一个启用站点
    // （既保证"左侧指令→右侧渲染"一致，又触发新 dom-ready 刷新 guest id，防引擎持旧 webContents）
    if (embed.hosted) embed.endHosted();
    if (!embed.open) embed.toggleBrowser();
    const firstSite = get().sites.find((s) => s.enabled);
    if (firstSite && embed.url !== firstSite.homepage) {
      embed.openUrl(firstSite.homepage, firstSite.name);
    }
    // 导航权移交引擎：onReady 补导航跳过（防与 loadURL 竞争）；会话结束/暂停时交还
    embed.setEngineDriven(true);
    let wcId = embed.webContentsId;
    if (!wcId) {
      // 等 webview dom-ready 注册 webContentsId（最多 ~7.5s）
      for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const id = useEmbedBrowser.getState().webContentsId;
        if (id) { wcId = id; break; }
      }
    }
    if (!wcId) {
      toast.error('浏览器列未就绪：请确认右侧浏览器列已打开并加载出页面后再开始');
      return;
    }
    const st = useSettingsStore.getState().settings;
    set({ sessionBusy: true, cruiseEvents: [] });
    try {
      const full: B2bCruiseConfig = {
        perSitePages: 5,
        perSiteMinutes: 8,
        globalMinutes: 30,
        allowSearchFill: true,
        aiSummaryMode: st.apiKeyConfigured ? 'ai' : 'local',
        searchKeywordsPerSite: 3,
        ...config,
      };
      const info = await bridge.b2bSession.start({
        config: full,
        webContentsId: wcId,
        ...(st.apiKeyConfigured && st.model
          ? { ai: { provider: st.provider, model: st.model, baseUrl: st.baseUrl || undefined } }
          : {}),
      });
      set({ sessionInfo: info });
    } catch (e) {
      toast.error((e as Error).message || '巡航启动失败');
    } finally {
      set({ sessionBusy: false });
    }
  },

  pauseSession: async () => {
    try {
      const info = await bridge.b2bSession.pause();
      set({ sessionInfo: info });
    } catch (e) {
      toast.error((e as Error).message || '暂停失败');
    }
  },

  resumeSession: async () => {
    try {
      const info = await bridge.b2bSession.resume();
      set({ sessionInfo: info });
    } catch (e) {
      toast.error((e as Error).message || '恢复失败');
    }
  },

  stopSession: async () => {
    try {
      const info = await bridge.b2bSession.stop();
      set({ sessionInfo: info });
      await get().loadCompanies();
      await get().loadLogs();
    } catch (e) {
      toast.error((e as Error).message || '停止失败');
    }
  },

  // 恢复决策卡（T-F4-005，ADR-0014）：continue/restart-incomplete/terminate 显式决策。
  // 跨重启后引擎需要浏览器列 webview 的 webContentsId 才能原地驱动（与 startSession 同款就绪等待）。
  recoverSession: async (mode) => {
    const embed = useEmbedBrowser.getState();
    let wcId: number | undefined;
    if (mode !== 'terminate') {
      if (embed.hosted) embed.endHosted();
      if (!embed.open) embed.toggleBrowser();
      embed.setEngineDriven(true);
      wcId = embed.webContentsId ?? undefined;
      if (!wcId) {
        for (let i = 0; i < 50; i++) {
          await new Promise((r) => setTimeout(r, 150));
          const id = useEmbedBrowser.getState().webContentsId;
          if (id) { wcId = id; break; }
        }
      }
      if (!wcId) {
        toast.error('浏览器列未就绪：请确认右侧浏览器列已打开并加载出页面后再恢复');
        return;
      }
    }
    set({ sessionBusy: true });
    try {
      const info = await bridge.b2bCruiseRecovery.decide(mode, wcId);
      set({ sessionInfo: info });
      if (mode === 'terminate') {
        toast.success('已终止会话：检查点与已产出数据保留');
      } else {
        toast.success(mode === 'continue' ? '已从检查点继续：只续未完成节点' : '已置回未完成节点：从最近安全检查点重新进入');
      }
    } catch (e) {
      toast.error((e as Error).message || '恢复决策失败');
    } finally {
      set({ sessionBusy: false });
    }
  },

  pushCruiseEvent: (ev) => {
    // 事件流保留最近 100 条；done 事件触发数据刷新（线索池/日志）
    set((s) => ({ cruiseEvents: [ev, ...s.cruiseEvents].slice(0, 100) }));
    if (ev.phase === 'done') {
      void get().loadCompanies();
      void get().loadLogs();
    }
    if (ev.phase === 'done' && typeof ev.message === 'string' && (ev.message.includes('巡航开始') || ev.message.includes('巡航结束'))) {
      // 开始/结束事件：刷新会话快照（自然结束时同步最终状态+结论统计，防 UI 冻结在"浏览中"）
      void bridge.b2bSession.status().then((info) => {
        if (!info) return;
        set({ sessionInfo: info });
        // 浏览完成 → 直接进入下一步看成果（用户决策 2026-09-28）：有线索跳 ⑤ 线索池，无线索跳 ④ 浏览日志
        if (info.status === 'finished' || info.status === 'stopped') {
          useEmbedBrowser.getState().setEngineDriven(false); // 导航权交还用户
          void get().loadCompanies().then(() => {
            const hasLeads = get().companies.length > 0;
            set({ step: hasLeads ? 'companies' : 'logs' });
          });
        }
      }).catch((e) => {
        toast.error(`会话状态刷新失败：${(e as Error).message || '未知错误'}`);
      });
    }
    // 暂停 → 直接进入下一步看成果（用户决策 2026-09-28）
    if (ev.phase === 'done' && typeof ev.message === 'string' && ev.message.includes('巡航已暂停')) {
      useEmbedBrowser.getState().setEngineDriven(false); // 导航权交还用户
      set({ step: 'logs' });
    }
  },

  selectSource: (id) => {
    // 流程顺序铁律：必须先有 ICP 画像才能选数据源
    if (!get().icp) {
      toast.info('请先生成 ICP 画像（第 ① 步）');
      set({ step: 'icp' });
      return;
    }
    // 重复点击已选中的源：不重开首页（否则人工调整到一半的页面会被弹回去），只切到调整步
    if (get().selectedSourceId === id) {
      set({ step: 'manual' });
      return;
    }
    const src = get().sources.find((s) => s.id === id);
    if (!src) return;
    set({ selectedSourceId: id, manualConfirmed: false, step: 'manual' });
    // 选中即在右侧浏览器列打开该数据源网址（单选语义 + 流程直接进入人工调整步）
    useEmbedBrowser.getState().openUrl(src.url, src.name);
  },

  stopCruise: async () => {
    try {
      await bridge.b2b.cruiseStop();
      set({ cruising: false, progress: null, progressText: '巡航已停止' });
    } catch (e) {
      toast.error((e as Error).message || '停止失败');
      set({ cruising: false });
    }
  },

  cruise: async (rounds, maxPages) => {
    if (get().cruising) return;
    if (!get().icp) {
      toast.info('请先生成 ICP 画像（第 ① 步）');
      return;
    }
    // 巡航目标 = 人工确认的浏览器当前页（原地巡航，不重载）
    if (!get().manualConfirmed) {
      toast.info('请先在「人工调整」步确认页面');
      set({ step: 'manual' });
      return;
    }
    const embed = useEmbedBrowser.getState();
    const pageUrl = embed.pageUrl;
    if (!pageUrl || !(pageUrl.startsWith('https://') || pageUrl.startsWith('http://'))) {
      toast.info('请先在「人工调整」步确认浏览器页面');
      return;
    }
    set({ cruising: true, progressText: '自动巡航中…', progress: null });
    const offProgress = bridge.on('b2b:progress', (p) => {
      const prog = p as { current: number; total: number; sourceName: string; phase: string; detail?: string };
      const phaseText: Record<string, string> = {
        loading: '准备',
        extracting: '滚动提取',
        analyzing: 'AI 分析',
        navigating: '跳转页面',
        done: '完成',
        error: '失败',
      };
      set({
        progress: prog,
        progressText: `巡航 (${prog.current}/${prog.total})：${prog.sourceName} — ${phaseText[prog.phase] ?? prog.phase}${prog.detail ? ' · ' + prog.detail : ''}`,
      });
    });
    try {
      // AI 配置：模型选择取自渲染层设置；Key 不出渲染层，由主进程从加密区注入
      const st = useSettingsStore.getState().settings;
      const mode = get().cruiseMode;
      const summary = await bridge.b2b.cruise({
        url: pageUrl,
        ...(embed.webContentsId ? { webContentsId: embed.webContentsId } : {}),
        ...(get().selectedSourceId ? { sourceId: get().selectedSourceId as string } : {}),
        ...(rounds ? { rounds } : {}),
        ...(maxPages ? { maxPages } : {}),
        mode,
        ...(st.apiKeyConfigured && st.model
          ? { ai: { provider: st.provider, model: st.model, baseUrl: st.baseUrl || undefined } }
          : {}),
      });
      set({ lastSummary: summary, progressText: `巡航完成：新建 ${summary.created} ｜ 去重 ${summary.deduped}` });
      // P0-2 联动：summary.logs 含【登录态】前缀 = 未登录早退，按失败提示并回 ③ 步
      const loginBlock = summary.logs.find((l) => l.startsWith('【登录态】'));
      if (loginBlock) {
        toast.error(loginBlock);
        set({ step: 'manual' });
      } else if (mode === 'humanWatch') {
        // P1-1：人盯盘单页分析——留在 ④ 步让用户继续翻页；toast 按产出分级
        await get().loadCompanies();
        if (summary.created > 0) {
          toast.success(`本页分析完成：新建 ${summary.created} 条线索（翻页后可继续分析）`);
        } else {
          toast.info('本页未发现可用线索（翻页后可继续分析，或回 ③ 调整页面）');
        }
      } else {
        toast.success(
          `自动巡航完成：提取 ${summary.collected} 条，新建企业线索 ${summary.created} 条（去重 ${summary.deduped}）`
        );
        await get().loadCompanies();
        // 巡航完成自动进入线索池（⑤）
        set({ step: 'companies' });
      }
      setTimeout(() => set((s) => (s.cruising ? s : { progressText: '' })), 10_000);
    } catch (e) {
      set({ progressText: `巡航失败：${(e as Error).message}` });
      toast.error((e as Error).message || '自动巡航失败');
      setTimeout(() => set((s) => (s.cruising ? s : { progressText: '' })), 10_000);
    } finally {
      offProgress();
      set({ cruising: false, progress: null });
    }
  },

  /** P1-1 人盯盘单步：分析当前页一次（不滚动不翻页），用户翻页后可再点 */
  cruiseHumanStep: async () => {
    if (get().cruising) return;
    if (!get().icp) {
      toast.info('请先生成 ICP 画像（第 ① 步）');
      return;
    }
    if (!get().manualConfirmed) {
      toast.info('请先在「人工调整」步确认页面');
      set({ step: 'manual' });
      return;
    }
    const embed = useEmbedBrowser.getState();
    const pageUrl = embed.pageUrl;
    if (!pageUrl || !(pageUrl.startsWith('https://') || pageUrl.startsWith('http://'))) {
      toast.info('请先在「人工调整」步确认浏览器页面');
      return;
    }
    set({ cruising: true, progressText: '分析本页中…', progress: null });
    try {
      const st = useSettingsStore.getState().settings;
      const summary = await bridge.b2b.cruiseHumanStep({
        url: pageUrl,
        ...(embed.webContentsId ? { webContentsId: embed.webContentsId } : {}),
        ...(get().selectedSourceId ? { sourceId: get().selectedSourceId as string } : {}),
        ...(st.apiKeyConfigured && st.model
          ? { ai: { provider: st.provider, model: st.model, baseUrl: st.baseUrl || undefined } }
          : {}),
      });
      set({ lastSummary: summary, progressText: `本页分析完成：新建 ${summary.created}` });
      const loginEvent = summary.events?.find((ev) => ev.phase === 'login' && ev.level === 'error');
      if (loginEvent) {
        toast.error(loginEvent.message);
        set({ step: 'manual' });
      } else if (summary.created > 0) {
        toast.success(`本页分析完成：新建 ${summary.created} 条线索（去重 ${summary.deduped}）`);
        await get().loadCompanies();
      } else {
        toast.info('本页未发现可用线索（翻页后可继续分析，或回 ③ 调整页面）');
        await get().loadCompanies();
      }
      setTimeout(() => set((s) => (s.cruising ? s : { progressText: '' })), 10_000);
    } catch (e) {
      set({ progressText: `本页分析失败：${(e as Error).message}` });
      toast.error((e as Error).message || '本页分析失败');
      setTimeout(() => set((s) => (s.cruising ? s : { progressText: '' })), 10_000);
    } finally {
      set({ cruising: false, progress: null });
    }
  },

  loadCompanies: async () => {
    try {
      const companies = await bridge.b2b.companyList({
        minScore: get().minScore,
        includePartial: get().includePartial,
      });
      set({ companies, companiesLoaded: true });
    } catch (e) {
      toast.error((e as Error).message || '线索池加载失败');
    }
  },

  /** T-07-030/031：partial 低置信线索显示开关 */
  setIncludePartial: (v) => {
    set({ includePartial: v });
    void get().loadCompanies();
  },

  /** 登录统一管理：逐站确认（② 全部确认 → ③ 解锁） */
  confirmSiteLogin: (id) => {
    if (!id) return;
    set((s) => ({ loginConfirmedIds: s.loginConfirmedIds.includes(id) ? s.loginConfirmedIds : [...s.loginConfirmedIds, id] }));
  },

  /** 重置工作流：清库 + 渲染层状态复位 + 重建干净默认站点池 */
  resetWorkflow: async () => {
    if (minScoreTimer) { clearTimeout(minScoreTimer); minScoreTimer = null; }
    try {
      await bridge.b2b.resetWorkflow();
      set({
        step: 'icp',
        icp: null,
        sources: [],
        selectedSourceId: null,
        companies: [],
        companiesLoaded: false,
        lastSummary: null,
        progress: null,
        progressText: '',
        logFilters: {},
        selectedLogDetail: null,
        sessionInfo: null,
        cruiseEvents: [],
        selectedSiteId: null,
        sites: [],
        sitesLoadedV3: false,
        loginConfirmedIds: [],
        manualConfirmed: false,
        cruising: false,
      });
      await bridge.b2bSites.ensureDefaults();
      await get().loadSites();
      toast.success('工作流已重置：画像/网站池/浏览日志/线索池已清空，站点池已重建');
    } catch (e) {
      toast.error((e as Error).message || '重置失败');
    }
  },

  setMinScore: async (score) => {
    set({ minScore: score });
    // 防抖：避免快速切换产生竞态
    if (minScoreTimer) clearTimeout(minScoreTimer);
    minScoreTimer = setTimeout(() => void get().loadCompanies(), 300);
  },

  ignoreCompany: async (id) => {
    try {
      await bridge.b2b.companyIgnore(id);
      set((s) => ({ companies: s.companies.filter((c) => c.id !== id) }));
    } catch (e) {
      toast.error((e as Error).message || '忽略失败');
    }
  },

  pushOne: async (company) => {
    try {
      const { pushed } = await bridge.b2b.pushOne(company.id);
      if (pushed > 0) {
        set((s) => ({ companies: s.companies.filter((c) => c.id !== company.id) }));
        toast.success(`「${company.name}」已写入 CRM${company.score >= 8 ? '，3 天内跟进任务已生成' : ''}`);
      } else {
        toast.info('该线索不在待处理状态');
        await get().loadCompanies();
      }
    } catch (e) {
      toast.error((e as Error).message || '入表失败');
    }
  },

  pushAll: async () => {
    if (get().pushing) return;
    const minScore = get().minScore;
    set({ pushing: true });
    try {
      const { pushed } = await bridge.b2b.pushToCrm(minScore);
      if (pushed === 0) {
        toast.info('没有达到阈值的新线索');
      } else {
        toast.success(`已写入 CRM ${pushed} 条企业线索（≥${minScore} 分，跟进任务已生成）`);
        set((s) => ({
          companies: s.companies.filter((c) => !(c.status === 'New' && c.score >= minScore)),
        }));
      }
    } catch (e) {
      toast.error((e as Error).message || '入表失败');
    } finally {
      set({ pushing: false });
    }
  },
}));
