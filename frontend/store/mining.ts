/**
 * Mining Store —— 获客执行台状态
 *
 * 数据源：bridge.commentLead / bridge.mining（主进程 SQLite + 挖掘/建联服务）
 * 流水线编排（渲染层作为 AI 编排器）：
 *   mining.run（主进程前台采集）→ analyzeComments（AI 评分/话术）→ commentLead.upsert
 *   → mining.runEngagement（按等级分流互动）→ 刷新列表
 * 批次进行中不轮询：单次 invoke 阻塞至批次结束，过程经 progressText 反馈。
 */
import { create } from 'zustand';
import { bridge } from '@/lib/bridge';
import { uid } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { analyzeShotComments } from '@/services/comment-analysis';
import { suggestReplies, inferDemand, type ReplySuggestion } from '@/services/reply-suggest';
import type {
  CommentLeadRecord,
  CommentLeadQuery,
  CommentLeadStage,
  CommentLeadStats,
  CommentEvidence,
  FollowUpRecord,
  DemandCard,
  MiningAutomationConfig,
  MiningAutomationLevel,
  MiningCaptchaState,
  MiningRunSummary,
  MiningRunTarget,
  MiningPendingAction,
  LeadInsertInput,
} from '../../client/shared/contract';

export type {
  CommentLeadRecord,
  CommentLeadStage,
  CommentLeadStats,
  CommentEvidence,
  FollowUpRecord,
  DemandCard,
  MiningCaptchaState,
  MiningAutomationConfig,
  MiningAutomationLevel,
  MiningPendingAction,
};
export type { ReplySuggestion };

export type RunStatus = 'idle' | 'running' | 'analyzing' | 'engaging';

/** 活跃轮询 interval 引用（runPipeline / runSelfTest 创建，abort 清理） */
let activePoll: ReturnType<typeof setInterval> | null = null;

export interface MiningFilter {
  stage?: CommentLeadStage;
  sourceType?: 'owned' | 'public';
  keyword?: string;
}

interface MiningState {
  items: CommentLeadRecord[];
  loaded: boolean;
  config: MiningAutomationConfig | null;
  stats: CommentLeadStats | null;
  pending: MiningPendingAction[];
  runStatus: RunStatus;
  progressText: string;
  lastRun: MiningRunSummary | null;
  filter: MiningFilter;
  /** 验证码人工协助现场（巡航暂停等待人工处理时非空） */
  captcha: MiningCaptchaState | null;

  /** 截图证据（doc5 功能 2）：leadId → 证据列表（展开卡片时懒加载） */
  evidenceByLead: Record<string, CommentEvidence[]>;
  /** 跟进记录（doc5 功能 2）：leadId → 时间线；dueFollowups 全局到期清单 */
  followupsByLead: Record<string, FollowUpRecord[]>;
  dueFollowups: FollowUpRecord[];
  /** 需求推测卡缓存（doc5 功能 2）：leadId → 卡片 */
  demandByLead: Record<string, DemandCard>;
  demandLoading: string | null;
  /** 回复匹配（doc5 功能 1）：leadId → 话术建议；replyLoading 当前匹配中的 leadId */
  repliesByLead: Record<string, ReplySuggestion[]>;
  replyLoading: string | null;

  load: (filter?: MiningFilter) => Promise<void>;
  setFilter: (filter: MiningFilter) => Promise<void>;
  loadConfig: () => Promise<void>;
  saveConfig: (config: MiningAutomationConfig) => Promise<void>;

  /** 一键流水线：挖掘（OCR 盯盘） → 截图实时分析入库 → 互动分流 */
  runPipeline: (targets: MiningRunTarget[]) => Promise<void>;
  abort: () => Promise<void>;
  /** 人工已在执行窗完成验证码，请求恢复巡航 */
  resolveCaptcha: () => Promise<void>;
  /** 巡航自检：本地模拟搜索/详情/验证码页，跑通 下钻→截图→OCR→验证码恢复 全链路 */
  runSelfTest: () => Promise<void>;

  advance: (id: string, stage: CommentLeadStage, detail?: string) => Promise<void>;
  confirmSend: (id: string, kind: 'reply' | 'dm', text: string) => Promise<boolean>;
  dismissPending: (commentLeadId: string, kind: 'reply' | 'dm') => Promise<void>;
  markContacted: (id: string, contact: string) => Promise<void>;
  /** 转线索：写 leads（score→grade 映射）→ advance('Imported') → 回写 imported_lead_id（原子） */
  toLead: (id: string, overrides?: { name?: string; phone?: string }) => Promise<string>;
  discard: (id: string) => Promise<void>;

  /* ---- doc5 功能 1 · 回复匹配 ---- */
  suggestRepliesFor: (lead: CommentLeadRecord) => Promise<void>;
  /* ---- doc5 功能 2 · 需求推测 / 截图证据 / 跟进 ---- */
  inferDemandFor: (lead: CommentLeadRecord) => Promise<void>;
  loadEvidence: (leadId: string) => Promise<void>;
  manualCapture: (leadId: string) => Promise<void>;
  removeEvidence: (leadId: string, evidenceId: string) => Promise<void>;
  loadFollowups: (leadId: string) => Promise<void>;
  loadDueFollowups: () => Promise<void>;
  addFollowup: (leadId: string, note: string, nextAt?: string | null) => Promise<boolean>;
  completeFollowup: (id: string) => Promise<void>;
  removeFollowup: (leadId: string, followupId: string) => Promise<void>;
}

export const useMiningStore = create<MiningState>()((set, get) => {
  /**
   * 截图消费管线工厂（挖掘管线 / 巡航自检共用，消除双份重复实现）：
   * 拉取截图元数据 → 按需读原图 → 本地 OCR（低置信行过滤）→ AI 意向分析 → 线索入库 →
   * 截图证据自动关联 → reportShotAnalysis ack 回写（T-AC-002 闭环：verdict/confidence/摘要）。
   * analyzing 防重入：同一管线同一时刻只跑一轮。
   */
  const createShotDrainer = (progressPrefix: string) => {
    let analyzing = false;
    return async (): Promise<void> => {
      if (analyzing) return;
      analyzing = true;
      try {
        for (;;) {
          const shots = await bridge.mining.pullShots();
          if (shots.length === 0) break;
          for (const s of shots) {
            // ack 回写载荷：verdict 必回写（异常也计 failed），confidence/summary 仅合格时携带
            let verdict: 'qualified' | 'not_qualified' | 'failed' = 'not_qualified';
            let confidence: number | undefined;
            let summary: string | undefined;
            try {
              const base64 = await bridge.mining.getShotImage(s.id);
              if (!base64) throw new Error('截图文件已被清理（磁盘护栏淘汰或落盘缺失）');
              const ocr = await bridge.ocr.recognize(base64);
              // 低置信行过滤（<0.45 多为识别噪音），减少 AI 误提取
              const ocrText = ocr.lines
                .filter((l) => (typeof l.confidence === 'number' ? l.confidence >= 0.45 : true))
                .map((l) => l.text)
                .join('\n');
              const inputs = await analyzeShotComments(ocrText, s.platform, s.url);
              if (inputs.length) {
                verdict = 'qualified';
                const scores = inputs.map((i) => i.intentScore ?? 0).filter((n) => n > 0);
                if (scores.length) confidence = Math.max(...scores) / 100;
                summary = inputs
                  .slice(0, 3)
                  .map((i) => `${i.authorName}：${i.summary || i.commentText}`.slice(0, 60))
                  .join('；')
                  .slice(0, 200);
                // T-AC-006 线索质检入库闸门：qualified 证据唯一入库通道——
                // 标准化 / 去重（命中既有线索追加证据不新建）/ 质量标签 / 幂等跳过一次完成
                const intake = await bridge.mining.intake({
                  items: inputs,
                  evidence: { base64, ocrText: ocrText.slice(0, 500) },
                });
                // 闸门返回的本次涉及线索（含去重命中项）就地并入列表，落盘证据按线索关联
                set((st) => {
                  const byId = new Map(st.items.map((i) => [i.id, i]));
                  for (const r of intake.records) byId.set(r.id, r);
                  const items = [...byId.values()].sort(
                    (a, b) => b.intentScore - a.intentScore || b.lastSeenAt.localeCompare(a.lastSeenAt)
                  );
                  return { items };
                });
                for (const ev of intake.evidence) {
                  set((st) => ({
                    evidenceByLead: {
                      ...st.evidenceByLead,
                      [ev.leadId]: [ev, ...(st.evidenceByLead[ev.leadId] ?? [])],
                    },
                  }));
                }
              }
              set({
                progressText: `${progressPrefix}截图 OCR 分析（${s.platform}）：提取 ${inputs.length} 条意向评论`,
              });
            } catch (e) {
              verdict = 'failed';
              // 单张失败不阻塞批次，但 OCR 不可用要让用户知道（否则整批白巡）
              const msg = (e as Error).message || '';
              if (msg.includes('OCR')) {
                toast.error(msg);
                set({ progressText: `OCR 不可用：${msg}` });
              }
            } finally {
              // ack 协议（T-AC-002）：逐张回写分析结果，主进程计 run 指标并追加 jsonl 存证
              await bridge.mining
                .reportShotAnalysis({ shotId: s.id, verdict, ...(confidence !== undefined ? { confidence } : {}), ...(summary ? { summary } : {}) })
                .catch(() => {});
            }
          }
        }
      } catch {
        // 拉取失败下一轮重试（不向上抛，轮询调用方无兜底）
      } finally {
        analyzing = false;
      }
    };
  };

  return {
  items: [],
  loaded: false,
  config: null,
  stats: null,
  pending: [],
  runStatus: 'idle',
  progressText: '空闲',
  lastRun: null,
  filter: {},
  captcha: null,
  evidenceByLead: {},
  followupsByLead: {},
  dueFollowups: [],
  demandByLead: {},
  demandLoading: null,
  repliesByLead: {},
  replyLoading: null,

  load: async (filter) => {
    const f = filter ?? get().filter;
    try {
      const query: CommentLeadQuery = {
        stage: f.stage,
        sourceType: f.sourceType,
        keyword: f.keyword || undefined,
      };
      const [items, stats, pending] = await Promise.all([
        bridge.commentLead.list(query),
        bridge.commentLead.stats(),
        bridge.mining.pendingActions(),
      ]);
      set({ items, stats, pending, loaded: true });
    } catch (e) {
      toast.error((e as Error).message || '获客数据加载失败');
    }
  },

  setFilter: async (filter) => {
    set({ filter });
    await get().load(filter);
  },

  loadConfig: async () => {
    try {
      const config = await bridge.mining.getConfig();
      set({ config });
    } catch (e) {
      toast.error((e as Error).message || '自动化配置读取失败');
    }
  },

  saveConfig: async (config) => {
    await bridge.mining.saveConfig(config);
    set({ config });
  },

  runPipeline: async (targets) => {
    if (targets.length === 0) {
      toast.info('请先选择要挖掘的渠道或填写公域关键词');
      return;
    }
    set({ runStatus: 'running', progressText: `OCR 盯盘巡航中…（${targets.length} 个目标）`, captcha: null });
    // 巡航进行中轮询实时状态；截图（OCR 盯盘主通道）实时消费（共享管线）
    const drainShots = createShotDrainer('');
    const poll = setInterval(() => {
      void bridge.mining
        .cruiseStatus()
        .then((st) => {
          // 验证码人工协助：phase 进入 captcha 时拉取现场（截图 + OCR）
          if (st.phase === 'captcha') {
            if (!get().captcha) {
              void bridge.mining
                .captchaState()
                .then((c) => {
                  if (c) set({ captcha: c });
                })
                .catch(() => {});
            }
          } else if (get().captcha) {
            set({ captcha: null });
          }
          if (st.running) {
            set({ progressText: `${st.detail}（${st.targetsDone}/${st.targetsTotal} 页）` });
          }
          if (st.shotsPending > 0) void drainShots();
        })
        .catch(() => {});
    }, 900);
    activePoll = poll;
    try {
      let summary = await bridge.mining.run({ targets });
      clearInterval(poll);
      activePoll = null;
      await drainShots(); // 批次结束后拉完残留截图
      // ack 终值回填（T-AC-002）：summary.shots 是批次返回时刻快照，残留分析 ack 后取实时值
      try {
        const st = await bridge.mining.cruiseStatus();
        summary = { ...summary, shots: st.shots };
      } catch {
        // 状态读取失败保留快照值
      }
      set({ lastRun: summary, captcha: null });

      // v1.1 OCR 盯盘：评论由截图实时分析入库（drainShots），主进程不再返回 DOM 候选。
      // 批次结束直接进入互动分流（对 New 线索生成待确认互动/自动回复）。
      // 互动分流失败不覆盖巡航成果：单独捕获，进度文案标注原因而非误报「批次中断」。
      set({ runStatus: 'engaging', progressText: '巡航完成，互动分流中…' });
      const level = get().config?.level ?? 'L1';
      const engagement = { sent: 0, queued: 0, skipped: 0 };
      let engageFail = '';
      if (level !== 'L0') {
        try {
          const result = await bridge.mining.runEngagement();
          engagement.sent = result.sent;
          engagement.queued = result.queued;
          engagement.skipped = result.skipped;
        } catch (e) {
          engageFail = (e as Error).message || '互动分流失败';
          toast.error(`互动分流失败：${engageFail}`);
        }
      }

      set({
        runStatus: 'idle',
        progressText: engageFail
          ? `巡航完成（评论已入库），互动分流失败：${engageFail}`
          : `巡航完成（OCR 盯盘）｜已回 ${engagement.sent}｜待确认 ${engagement.queued}`,
      });
      if (!engageFail) {
        toast.success(`巡航完成：回复 ${engagement.sent}，待确认 ${engagement.queued}（评论已实时入库，见列表）`);
      }
      await get().load();
    } catch (e) {
      clearInterval(poll);
      activePoll = null;
      set({ captcha: null });
      // 批次异常中断也要拉完已产出截图，避免已采集内容丢失
      try {
        await drainShots();
      } catch {
        // 拉取失败放弃残留
      }
      const msg = (e as Error).message || '挖掘批次失败';
      set({ runStatus: 'idle', progressText: `批次中断：${msg}` });
      toast.error(msg);
      await get().load();
    }
  },

  resolveCaptcha: async () => {
    try {
      await bridge.mining.resolveCaptcha();
      // 不本地清空 captcha：等主进程复检通过（phase 离开 captcha）后由轮询清除，
      // 画面仍有验证码时主进程会更新提示文案
    } catch (e) {
      toast.error((e as Error).message || '请求恢复失败');
    }
  },

  runSelfTest: async () => {
    if (get().runStatus !== 'idle') {
      toast.info('有批次进行中，请先完成或暂停');
      return;
    }
    set({ runStatus: 'running', progressText: '巡航自检：启动本地模拟页…', captcha: null });
    // 与正式管线同款截图消费（共享管线，仅进度文案加自检前缀）
    const drain = createShotDrainer('[自检] ');
    const poll = setInterval(() => {
      void bridge.mining
        .cruiseStatus()
        .then((st) => {
          if (st.phase === 'captcha' && !get().captcha) {
            void bridge.mining
              .captchaState()
              .then((c) => {
                if (c) set({ captcha: c });
              })
              .catch(() => {});
          } else if (st.phase !== 'captcha' && get().captcha) {
            set({ captcha: null });
          }
          if (st.running) set({ progressText: `[自检] ${st.detail}` });
          if (st.shotsPending > 0) void drain();
        })
        .catch(() => {});
    }, 700);
    activePoll = poll;
    try {
      const result = await bridge.mining.runSelfTest();
      clearInterval(poll);
      activePoll = null;
      await drain();
      await get().load();
      set({
        runStatus: 'idle',
        captcha: null,
        progressText: result.ok ? '巡航自检：✅ 全链路通过' : '巡航自检：❌ 存在断点',
      });
      for (const line of result.report.slice(0, 4)) toast.info(line);
      if (result.ok) toast.success('巡航自检通过：下钻/截图/验证码恢复均正常');
      else toast.error('巡航自检未通过，按报告条目排查');
    } catch (e) {
      clearInterval(poll);
      activePoll = null;
      set({ runStatus: 'idle', captcha: null, progressText: '巡航自检失败' });
      toast.error((e as Error).message || '巡航自检失败');
    }
  },

  abort: async () => {
    if (activePoll) { clearInterval(activePoll); activePoll = null; }
    try {
      await bridge.mining.abort();
      set({ runStatus: 'idle', captcha: null });
      toast.info('已请求暂停，当前动作完成后停止');
    } catch (e) {
      toast.error((e as Error).message || '暂停失败');
    }
  },

  advance: async (id, stage, detail) => {
    try {
      const record = await bridge.commentLead.advance(
        id,
        stage,
        detail ? { at: new Date().toISOString(), action: 'advance', detail } : undefined
      );
      set((s) => ({ items: s.items.map((i) => (i.id === id ? record : i)) }));
      await get().load();
    } catch (e) {
      toast.error((e as Error).message || '阶段推进失败');
    }
  },

  confirmSend: async (id, kind, text) => {
    try {
      const record = await bridge.mining.confirmSend(id, kind, text);
      toast.success(kind === 'reply' ? '回复已发送' : '私信已发送');
      set((s) => ({
        pending: s.pending.filter((p) => !(p.commentLeadId === id && p.kind === kind)),
      }));
      set((s) => ({ items: s.items.map((i) => (i.id === id ? record : i)) }));
      await get().load();
      return true;
    } catch (e) {
      toast.error((e as Error).message || '发送失败');
      return false;
    }
  },

  dismissPending: async (commentLeadId, kind) => {
    try {
      await bridge.mining.dismissPending(commentLeadId, kind);
      set((s) => ({
        pending: s.pending.filter((p) => !(p.commentLeadId === commentLeadId && p.kind === kind)),
      }));
    } catch (e) {
      toast.error((e as Error).message || '忽略失败');
    }
  },

  markContacted: async (id, contact) => {
    // 失败抛错由调用方处理：保留输入，避免登记失败时联系方式丢失
    const record = await bridge.mining.markContacted(id, contact);
    toast.success('已标记建联');
    set((s) => ({ items: s.items.map((i) => (i.id === id ? record : i)) }));
    await get().load();
  },

  toLead: async (id, overrides) => {
    const lead = get().items.find((i) => i.id === id) ?? null;
    if (!lead) throw new Error('评论线索不存在');
    const leadId = uid('lead');
    // 原子链路（主进程同事务）：batchInsert → advance('Imported') → linkLead；
    // 任一步失败整体回滚，不会留下「已 Imported 但未回写」的中间态
    const input: LeadInsertInput = {
      id: leadId,
      name: overrides?.name?.trim() || lead.authorName,
      phone: overrides?.phone?.trim() ?? '',
      source: lead.sourceType === 'public' ? 'PublicForum' : 'CommentMining',
      grade: lead.intentScore >= 75 ? 'A' : lead.intentScore >= 55 ? 'B' : 'C',
      demand: lead.summary || lead.commentText,
      initialScore: lead.intentScore,
      suggestedReply: lead.suggestedReply,
    };
    await bridge.commentLead.importAsLead(id, input, {
      at: new Date().toISOString(),
      action: 'advance',
      detail: `转线索 ${leadId}`,
    });
    toast.success('已转入线索管理');
    await get().load();
    return leadId;
  },

  discard: async (id) => {
    await get().advance(id, 'Discarded', '手动弃用');
  },

  /* ---------------- doc5 功能 1 · 回复匹配 ---------------- */

  suggestRepliesFor: async (lead) => {
    if (get().replyLoading) return;
    set({ replyLoading: lead.id });
    try {
      const suggestions = await suggestReplies(lead);
      set((s) => ({
        repliesByLead: { ...s.repliesByLead, [lead.id]: suggestions },
        replyLoading: null,
      }));
    } catch (e) {
      set({ replyLoading: null });
      toast.error((e as Error).message || '回复匹配失败');
    }
  },

  /* ---------------- doc5 功能 2 · 需求推测 / 截图证据 / 跟进 ---------------- */

  inferDemandFor: async (lead) => {
    // 并发守卫：已有推测在跑则忽略本次（防连点重复计费）
    if (get().demandLoading) return;
    set({ demandLoading: lead.id });
    try {
      const card = await inferDemand(lead);
      set((s) => ({
        demandByLead: { ...s.demandByLead, [lead.id]: card },
        demandLoading: null,
      }));
    } catch (e) {
      set({ demandLoading: null });
      toast.error((e as Error).message || '需求推测失败');
    }
  },

  loadEvidence: async (leadId) => {
    try {
      const list = await bridge.commentEvidence.list(leadId);
      set((s) => ({ evidenceByLead: { ...s.evidenceByLead, [leadId]: list } }));
    } catch (e) {
      toast.error((e as Error).message || '证据加载失败');
    }
  },

  manualCapture: async (leadId) => {
    try {
      const ev = await bridge.mining.captureEvidence(leadId);
      set((s) => ({
        evidenceByLead: {
          ...s.evidenceByLead,
          [leadId]: [ev, ...(s.evidenceByLead[leadId] ?? [])],
        },
      }));
      toast.success('截图已留存');
    } catch (e) {
      toast.error((e as Error).message || '截图留存失败');
    }
  },

  removeEvidence: async (leadId, evidenceId) => {
    try {
      await bridge.commentEvidence.remove(evidenceId);
      set((s) => ({
        evidenceByLead: {
          ...s.evidenceByLead,
          [leadId]: (s.evidenceByLead[leadId] ?? []).filter((e) => e.id !== evidenceId),
        },
      }));
    } catch (e) {
      toast.error((e as Error).message || '证据删除失败');
    }
  },

  loadFollowups: async (leadId) => {
    try {
      const list = await bridge.followup.listByLead(leadId);
      set((s) => ({ followupsByLead: { ...s.followupsByLead, [leadId]: list } }));
    } catch (e) {
      toast.error((e as Error).message || '跟进记录加载失败');
    }
  },

  loadDueFollowups: async () => {
    try {
      const due = await bridge.followup.due();
      set({ dueFollowups: due });
    } catch (e) {
      toast.error((e as Error).message || '到期跟进加载失败');
    }
  },

  addFollowup: async (leadId, note, nextAt) => {
    if (!note.trim()) {
      toast.info('请填写跟进备注');
      return false;
    }
    try {
      const record = await bridge.followup.add({ leadId, note: note.trim(), nextAt: nextAt ?? null });
      set((s) => ({
        followupsByLead: {
          ...s.followupsByLead,
          [leadId]: [record, ...(s.followupsByLead[leadId] ?? [])],
        },
      }));
      await get().loadDueFollowups();
      toast.success('跟进已记录');
      return true;
    } catch (e) {
      toast.error((e as Error).message || '跟进记录失败');
      return false;
    }
  },

  completeFollowup: async (id) => {
    try {
      await bridge.followup.complete(id);
      set((s) => ({
        dueFollowups: s.dueFollowups.filter((f) => f.id !== id),
        // 已加载的线索跟进时间线同步标记完成，避免面板显示过期「未完成」状态
        followupsByLead: Object.fromEntries(
          Object.entries(s.followupsByLead).map(([leadId, list]) => [
            leadId,
            list.map((f) => (f.id === id ? { ...f, done: true } : f)),
          ])
        ),
      }));
      toast.success('跟进已完成');
    } catch (e) {
      toast.error((e as Error).message || '跟进完结失败');
    }
  },

  removeFollowup: async (leadId, followupId) => {
    try {
      await bridge.followup.remove(followupId);
      set((s) => ({
        followupsByLead: {
          ...s.followupsByLead,
          [leadId]: (s.followupsByLead[leadId] ?? []).filter((f) => f.id !== followupId),
        },
      }));
      await get().loadDueFollowups();
    } catch (e) {
      toast.error((e as Error).message || '跟进删除失败');
    }
  },
  };
});
