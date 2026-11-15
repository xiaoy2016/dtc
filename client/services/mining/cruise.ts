/**
 * 巡航挖掘引擎（v0.4.3 · doc4/A01 升级）
 *
 * 自动巡航：打开目标页 → 循环[滚动 → 停顿 → 解析] → 直到
 *   a) 「合适线索」凑满配额（本地启发式命中）自动停止；
 *   b) 页面到底 / 达到滚动上限；
 *   c) 人工点「暂停」（abort 即时生效）。
 * 搜索页可下钻视频/笔记详情页解析评论（每渠道 maxDrillTargets 上限）。
 * 前台可见铁律不变：执行窗隐藏/关闭 → 挂起等待，超时中止。
 */
import { getOrCreateContainer, listContainers, runJs, sleepWaitUrl } from '../publish/browser/container';
import { accountGet } from '../accounts/account-store';
import { getCollector } from './collectors';
import { buildDefaultScrollScript } from './collectors/types';
import { ocrRecognize } from '../ocr';
import path from 'node:path';
import { app, Notification } from 'electron';
import type {
  ExecutionLogEntry,
  MiningCandidate,
  MiningCaptchaState,
  MiningCruiseOptions,
  MiningRunInput,
  MiningRunSummary,
  MiningRunTarget,
} from '../../shared/contract';
import { DEBUG, buildSnapshotScript, getDebugDir, setDebugDir, writeSnapshot } from './debug';
import {
  finishRun,
  getCruiseStatus,
  requestAbort,
  resetAbort,
  setStatus,
  shouldAbort,
  startRun,
} from './run-state';
import { captureShot, clearShots, shotsMetrics, skippedShotsByFingerprint } from './shot-queue';
import { cursorHas, cursorMarkCaptured } from './content-cursor';
import { clearIntakeStats, intakeStatsSnapshot } from './intake';
import {
  buildRhythmStatus,
  createRhythm,
  endRhythmSession,
  planRhythmSession,
  sessionExpired,
} from './rhythm';

// 兼容 re-export：mining/index.ts、self-test 仍从 cruise 入口取这些接口
export {
  requestAbort,
  finishRun,
  getCruiseStatus,
  isRunning,
  shouldAbort,
  startRun,
} from './run-state';
export { pullShots } from './shot-queue';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const DEFAULT_CRUISE: Required<MiningCruiseOptions> = {
  maxScrollsPerTarget: 40,
  candidateQuota: 20,
  drillPerTarget: 6,
};

/** 同一 URL 验证码出现次数上限（超过即拉黑本批次该 URL） */
const CAPTCHA_PER_URL_LIMIT = 3;
/** 单批次验证码总次数上限（频次过高 = 风控信号，提前收工） */
const CAPTCHA_BATCH_LIMIT = 5;

/**
 * 巡航外部限制（由 mining/index.ts 注入：自动化配置 + 每日量保护 + 节奏可观测桥接） */
export interface CruiseLimits {
  /** 工作时段白名单 [起始小时, 结束小时)（自动化配置 activeHours） */
  activeHours?: [number, number];
  /** 每日浏览详情页上限（拟人保护，超限直接拒绝批次） */
  dailyDetailCap?: number;
  /** 每访问一个详情页回调（主进程累计每日计数） */
  onDetailVisited?: () => void;
  /** 当前每日已浏览详情页数（节奏状态可观测桥接，mining/index.ts 注入） */
  getDetailsToday?: () => number;
}

/**
 * 搜索/列表页滚动上限：评论在视频/笔记详情页里，搜索页只需要滚出足够多的卡片
 * 供抽取详情链接，不长时间停留（doc5 反馈：抖音搜索页干滚、进不了评论区）。
 */
const SEARCH_PAGE_MAX_SCROLLS = 6;

/**
 * v1.1 架构铁律（用户定调）：不做爬虫。
 * - 内容采集唯一通道 = 执行窗拟人浏览 + 截图 + OCR 盯盘；
 * - DOM 只用于"找视频/笔记链接"这一导航动作（等价人工点进详情页）；
 * - 合格与否由渲染层 AI（analyzeShotComments）判定，主进程不再做关键词配额。
 */

/** 「合适线索」判定已移交渲染层 AI（OCR 盯盘管线），主进程不再做关键词配额 */

// ---------- 验证码/登录墙人工协助（v1.1：检测 → 暂停 → 截图+OCR → 人工操作 → 复检恢复） ----------

let captchaState: MiningCaptchaState | null = null;
let captchaUserConfirmed = false;
let captchaSeq = 0;

/** 当前验证码协助现场（main IPC: mining:captchaState） */
export function getCaptchaState(): MiningCaptchaState | null {
  return captchaState;
}

/** 人工确认已在执行窗完成验证（main IPC: mining:resolveCaptcha；主进程复检通过才恢复） */
export function resolveCaptcha(): void {
  captchaUserConfirmed = true;
}

function clearCaptcha(): void {
  captchaState = null;
  captchaUserConfirmed = false;
}

/**
 * 验证码/登录墙检测脚本（v1.1.1 可见性修复）：
 * 已登录页面也常驻隐藏的登录面板/验证码组件（display:none 或零尺寸），
 * 只查"存在"会大面积误报 → 必须是**可见**拦截层才算命中：
 * - 登录墙：可见登录面板 DOM + 登录文案（双确认）
 * - 验证码：可见 captcha 容器，或强验证文案（拖动滑块/完成拼图等）
 */
function buildCaptchaDetectScript(): string {
  return `(() => {
    const vis = (el) => {
      if (!el) return false;
      try {
        const r = el.getBoundingClientRect();
        if (r.width < 80 || r.height < 60) return false;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
        return true;
      } catch (e) { return false; }
    };
    const text = (document.body.innerText || '').slice(0, 4000);

    // 登录墙（优先判定）：可见面板 + 文案双确认
    let loginEl = null;
    try {
      loginEl = document.querySelector('[class*="login-guide"], [id*="login-pannel"], [class*="LoginPanel"], [class*="login-panel"], [class*="web-login"], iframe[src*="passport"]');
    } catch (e) {}
    const loginWords = ['扫码登录', '登录抖音', '二维码登录', '请登录'];
    const loginHits = loginWords.filter((w) => text.includes(w));
    if (loginEl && vis(loginEl) && loginHits.length > 0) {
      return { hit: true, kind: 'login', detail: '登录墙:' + loginHits.join('/') };
    }

    // 人机验证：可见 captcha 容器 或 强验证文案
    let capEl = null;
    try {
      capEl = document.querySelector('[class*="captcha" i],[id*="captcha" i],iframe[src*="captcha"],iframe[src*="verify"],[class*="captcha_verify"],[class*="CaptchaVerify"],[class*="verify-wrap"],[class*="slider_verify"],[class*="secsdk"]');
    } catch (e) {}
    const strongWords = ['拖动下方滑块', '拖动滑块', '滑动滑块', '完成拼图', '按下拼图', '安全验证', '人机验证', '滑块填充'];
    const capHits = strongWords.filter((w) => text.includes(w));
    const capDom = capEl ? vis(capEl) : false;
    if (capDom || capHits.length > 0) {
      return { hit: true, kind: 'captcha', detail: capHits.join('/') + (capDom ? '/DOM' : '') };
    }
    return { hit: false, kind: '', detail: '' };
  })()`;
}

interface CaptchaDetectResult {
  hit: boolean;
  kind: 'captcha' | 'login' | '';
  detail: string;
}

async function detectCaptcha(
  container: ReturnType<typeof getOrCreateContainer>
): Promise<CaptchaDetectResult | null> {
  try {
    const raw: unknown = await runJs(container, buildCaptchaDetectScript());
    const r = raw as { hit?: unknown; kind?: unknown; detail?: unknown } | null;
    if (!r) return null;
    return {
      hit: r.hit === true,
      kind: r.kind === 'login' || r.kind === 'captcha' ? r.kind : '',
      detail: typeof r.detail === 'string' ? r.detail : '',
    };
  } catch {
    return null; // 检测异常不阻塞巡航
  }
}

/** 执行窗不可见 → 挂起等待（每 500ms 复查，最多 30s）；恢复 true / 中止 false */
export async function waitVisible(accountId: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (shouldAbort()) return false;
    const c = listContainers().find((x) => x.accountId === accountId);
    if (!c || c.win.isDestroyed()) return false;
    if (c.win.isVisible()) return true;
    await sleep(500);
  }
  return false;
}

// ---------- 巡航主流程 ----------

export async function miningRun(
  input: MiningRunInput,
  limits: CruiseLimits = {}
): Promise<MiningRunSummary> {
  // 单批次互斥检查必须先于任何 await
  const runId = startRun();
  clearShots(runId); // 新批次清空上批残留截图并重置管线指标（runId 关联落盘目录与 jsonl 存证）
  clearIntakeStats(); // T-AC-006 质检闸门统计随批次归零（owner 在 mining/intake.ts）
  if (DEBUG) {
    setDebugDir(path.join(app.getPath('userData'), 'mining-debug', runId));
  }
  const cruise: Required<MiningCruiseOptions> = {
    maxScrollsPerTarget: input.cruise?.maxScrollsPerTarget ?? DEFAULT_CRUISE.maxScrollsPerTarget,
    candidateQuota: input.cruise?.candidateQuota ?? DEFAULT_CRUISE.candidateQuota,
    drillPerTarget: input.cruise?.drillPerTarget ?? DEFAULT_CRUISE.drillPerTarget,
  };

  // T-AC-003 拟人节奏：本 run 随机决策组 + 会话计划（启动时取定，整批恒定）
  const rhythm = createRhythm();
  const rhythmPlan = planRhythmSession(Date.now());
  /** 本批次涉及的采集账号（会话冷却登记对象；公域巡逻无账号不登记） */
  const targetAccountIds = [
    ...new Set(input.targets.map((t) => t.accountId).filter((v): v is string => Boolean(v))),
  ];
  /** 本批次实际进入浏览阶段的页数（≥1 才登记会话冷却） */
  let pagesBrowsed = 0;

  const logs: ExecutionLogEntry[] = [];
  const failures: { platform: string; reason: string }[] = [];
  // v1.1 OCR 盯盘：主进程不做内容抓取，candidates 恒为空；评论来自截图 OCR（渲染层分析）
  const candidates: MiningCandidate[] = [];
  // 合格判定在渲染层 AI；此值仅保留契约兼容，恒为 0
  const qualified = 0;
  let failed = 0;
  let finalStatus: 'Done' | 'Aborted' = 'Done';
  /** 本批次已入队截图数（OCR 盯盘产出度量） */
  let enqueuedShots = 0;
  /** 本批次 cursor 命中跳过的已浏览详情页数（T-AC-004 断点记忆可观测） */
  let skippedByCursor = 0;
  /** 本批次验证码出现次数 */
  let captchaCount = 0;
  /** 验证码/登录墙等待超时 → 中止批次 */
  let captchaTimedOut = false;
  /** 单批验证码频次过高 → 提前收工（风控信号） */
  let captchaFreqStop = false;
  /** 同一 URL 验证码出现计数（≥3 拉黑本批次该页） */
  const captchaByUrl = new Map<string, number>();
  /** 处理完成后的检测冷却（同页面 2 分钟内不再打断，容忍画面残留误报） */
  const captchaCooldown = new Map<string, number>();

  const pushLog = (action: ExecutionLogEntry['action'], detail: string, result?: string) => {
    logs.push({ at: new Date().toISOString(), action, detail, ...(result ? { result } : {}) });
  };

  // 节奏状态透出（参照 T-AC-002 shots 指标模式：随既有轮询进进度面板）
  const syncRhythm = () => {
    setStatus({
      rhythm: buildRhythmStatus({
        plan: rhythmPlan,
        accountIds: targetAccountIds,
        detailsToday: limits.getDetailsToday?.() ?? 0,
        dailyDetailCap: limits.dailyDetailCap ?? 0,
      }),
    });
  };

  // 组装首级目标队列
  const queue: { target: MiningRunTarget; url: string; drill: boolean }[] = [];
  for (const t of input.targets) {
    const collector = getCollector(t.platform);
    if (!collector) {
      failed += 1;
      failures.push({ platform: t.platform, reason: '无对应采集器文件' });
      continue;
    }
    for (const url of collector.buildTargetUrls(t)) {
      // 手动两步模式（t.drill=true）：URL 是用户在浏览器列手动打开的详情/评论页，直接采集
      queue.push({ target: t, url, drill: t.drill ?? false });
    }
  }
  const visited = new Set<string>();

  setStatus({
    running: true,
    phase: 'loading',
    detail: `准备巡航（${queue.length} 个目标，OCR 盯盘模式）`,
    targetsDone: 0,
    targetsTotal: queue.length,
    collected: 0,
    qualified: 0,
    failed,
    skippedByCursor: 0,
    skippedByFingerprint: 0,
    intake: intakeStatsSnapshot(),
  });
  pushLog(
    'collect',
    `巡航开始：${queue.length} 个目标｜滚动上限 ${cruise.maxScrollsPerTarget} 轮/页｜OCR 盯盘模式｜拟人节奏：会话上限 ${Math.round(rhythmPlan.sessionMs / 60000)} 分钟（25~40 随机取定）· 结束冷却 ${Math.round(rhythmPlan.cooldownMs / 60000)} 分钟（10~20 随机取定）`
  );
  syncRhythm();

  /**
   * 验证码/登录墙人工协助：命中 → 暂停 → 现场截图 + OCR → 等待人工在执行窗操作。
   * 返回：
   * - clear    未检测到
   * - resumed  人工处理完成，画面已清除（调用方可放慢恢复节奏）
   * - stopped  人工停止 / 等待超时 / 批次验证码频次过高
   * - blacklist 同一 URL 反复出验证码，本批次跳过该页面
   * - 现场每 5s 刷新截图与 OCR；人工确认后主进程复检（防误点）；上限 30min；系统通知
   */
  const handleCaptcha = async (
    container: ReturnType<typeof getOrCreateContainer>,
    label: string,
    url: string
  ): Promise<'clear' | 'resumed' | 'stopped' | 'blacklist'> => {
    const det = await detectCaptcha(container);
    if (!det?.hit) return 'clear';
    // 冷却期内同页面不再打断（刚处理完，画面残留/误报容忍，直接继续）
    if (Date.now() < (captchaCooldown.get(url) ?? 0)) return 'clear';
    captchaCount += 1;

    // 频次风控：单批验证码过多 → 提前收工（继续轰炸账号风险大）
    if (captchaCount >= CAPTCHA_BATCH_LIMIT) {
      captchaFreqStop = true;
      pushLog('error', `验证码频次过高（本批第 ${captchaCount} 次）——风控信号，提前结束批次`);
      return 'stopped';
    }
    // 同一 URL 反复出验证码 → 本批次拉黑该页面
    const urlHits = (captchaByUrl.get(url) ?? 0) + 1;
    captchaByUrl.set(url, urlHits);
    if (urlHits >= CAPTCHA_PER_URL_LIMIT) {
      pushLog('error', `${label} 同一页面连续 ${urlHits} 次出现验证码，本批次跳过该页面`, url.slice(0, 70));
      return 'blacklist';
    }

    const kind = det.kind === 'login' ? 'login' : 'captcha';
    const kindLabel = kind === 'login' ? '登录墙' : '验证码';

    // 现场截图 + OCR（辅助人工判断；失败不影响流程）
    const captureAssist = async (): Promise<void> => {
      let base64 = '';
      let ocrText = '';
      try {
        const image = await container.win.webContents.capturePage();
        const resized = image.getSize().width > 1280 ? image.resize({ width: 1280 }) : image;
        base64 = resized.toJPEG(80).toString('base64');
      } catch {
        // 截图失败继续（执行窗本身前台可见，人工可直接看）
      }
      if (base64) {
        try {
          const ocr = await ocrRecognize(base64);
          ocrText = ocr.lines.map((l) => l.text).join('\n').slice(0, 600);
        } catch {
          // OCR 不可用时界面仅展示截图
        }
      }
      captchaState = {
        kind,
        detail: det.detail,
        count: captchaCount,
        base64,
        ocrText,
        at: new Date().toISOString(),
      };
    };
    await captureAssist();

    const guide =
      kind === 'login'
        ? `${label} 检测到登录墙——请在执行窗内登录（或先到「渠道配置」登录后再挖掘）`
        : `${label} 检测到验证码——请在执行窗手动完成验证`;
    setStatus({ phase: 'captcha', detail: guide });
    pushLog('pause', `${label} 检测到${kindLabel}（第 ${captchaCount} 次），暂停等待人工处理`, det.detail);
    try {
      new Notification({
        title: '智客 DTC · 获客执行台',
        body: kind === 'login' ? `检测到${label}登录墙，需要人工登录后继续` : `检测到${label}验证码，需要人工验证后继续`,
      }).show();
    } catch {
      // 通知失败不影响流程
    }
    // 主动把执行现场带到前台（内嵌模式聚焦主窗，窗口模式聚焦执行窗）——
    // 用户在别的页面/应用时只靠系统通知容易错过，聚焦后现场直接可见
    try { container.win.focus(); } catch {}

    const deadline = Date.now() + 30 * 60 * 1000; // 30min 超时
    let lastRefresh = 0;
    for (;;) {
      if (shouldAbort()) {
        clearCaptcha();
        return 'stopped';
      }
      // 执行现场被用户关闭（内嵌视图摘除/窗口销毁）→ 立即退出等待，
      // 避免检测脚本持续失败返回 null 造成最长 30 分钟的空转挂起
      if (container.win.isDestroyed() || !container.win.isVisible()) {
        clearCaptcha();
        pushLog('pause', '执行现场被关闭，巡航中止');
        return 'stopped';
      }
      if (Date.now() > deadline) {
        clearCaptcha();
        captchaTimedOut = true;
        pushLog('error', `${kindLabel}等待超时（30 分钟无人工处理），巡航中止`);
        return 'stopped';
      }
      await sleep(1000);
      // 每 5s 刷新协助现场（界面实时看到验证进度）
      if (Date.now() - lastRefresh > 5000) {
        lastRefresh = Date.now();
        const re0 = await detectCaptcha(container);
        if (!re0?.hit) break;
        await captureAssist();
        if (captchaUserConfirmed) {
          setStatus({
            phase: 'captcha',
            detail: `${label} 画面仍检测到${kindLabel}——请继续在执行窗完成操作`,
          });
        }
        continue;
      }
      const re = await detectCaptcha(container);
      if (re === null) {
        // 检测脚本异常：人工确认即放行
        if (captchaUserConfirmed) break;
        continue;
      }
      if (!re.hit) break; // 画面已清除（人工完成）
      if (captchaUserConfirmed) {
        setStatus({
          phase: 'captcha',
          detail: `${label} 画面仍检测到${kindLabel}——请继续在执行窗完成操作`,
        });
      }
    }
    clearCaptcha();
    captchaCooldown.set(url, Date.now() + 120 * 1000);
    setStatus({ phase: 'cruising', detail: `${label} 人工处理完成，恢复巡航` });
    pushLog('collect', `${label} 人工处理完成，巡航恢复`);
    return 'resumed';
  };

  /**
   * 搜索页下钻：抽取当前列表页的详情链接插到队首（评论只在视频/笔记详情页）。
   * budget 限制单个搜索页总下钻数；滚动过程中可反复调用补充新卡片链接。
   */
  const extractAndQueueDrills = async (
    container: ReturnType<typeof getOrCreateContainer>,
    item: { target: MiningRunTarget; url: string; drill: boolean },
    collector: NonNullable<ReturnType<typeof getCollector>>,
    budget: number
  ): Promise<number> => {
    if (!collector.extractLinksScript || budget <= 0) return 0;
    try {
      const rawLinks: unknown = await runJs(container, collector.extractLinksScript(item.url));
      if (!Array.isArray(rawLinks)) return 0;
      const drillItems: { target: MiningRunTarget; url: string; drill: boolean }[] = [];
      for (const u of rawLinks) {
        if (typeof u !== 'string' || drillItems.length >= budget) break;
        if (visited.has(u) || queue.some((q) => q.url === u) || drillItems.some((d) => d.url === u)) continue;
        // T-AC-004 断点记忆：跨批次/次日重跑已浏览的内容单元不再入队（省浏览动作，
        // 不重复打开详情页也就没有滚动与截图）；首级目标不滤（用户任务显式入口）
        if (cursorHas(item.target.platform, item.target.accountId, u)) {
          skippedByCursor += 1;
          setStatus({ skippedByCursor });
          pushLog('collect', `${collector.label} cursor 命中：已浏览内容跳过（断点记忆）`, u.slice(0, 70));
          continue;
        }
        drillItems.push({ target: item.target, url: u, drill: true });
      }
      if (drillItems.length > 0) {
        // 插到队首：先看评论区再回来继续滚搜索页
        queue.unshift(...drillItems);
        setStatus({ targetsTotal: getCruiseStatus().targetsTotal + drillItems.length });
        pushLog('collect', `${collector.label} 优先下钻 ${drillItems.length} 个视频/笔记详情页（评论区）`);
      }
      return drillItems.length;
    } catch {
      // 下钻失败不阻塞主流程
      return 0;
    }
  };

  // 拟人保护：工作时段白名单（会话时长上限与随机分布由 rhythm 模块承担）
  const withinActiveHours = (): boolean => {
    if (!limits.activeHours) return true;
    const [start, end] = limits.activeHours;
    const h = new Date().getHours();
    return start <= h && h < end;
  };

  try {
    while (queue.length > 0) {
      if (shouldAbort()) {
        finalStatus = 'Aborted';
        pushLog('pause', '人工停止，巡航中止');
        break;
      }
      if (captchaTimedOut) {
        finalStatus = 'Aborted';
        pushLog('error', '验证码/登录墙等待超时，批次中止');
        break;
      }
      if (captchaFreqStop) {
        pushLog('pause', '验证码频次过高，提前结束批次（保护账号）');
        break;
      }
      if (sessionExpired(rhythmPlan, Date.now())) {
        pushLog(
          'pause',
          `拟人节奏：单会话时长上限已到（本 run 取定 ${Math.round(rhythmPlan.sessionMs / 60000)} 分钟），巡航自动收尾`
        );
        break;
      }
      if (!withinActiveHours()) {
        const [s, e] = limits.activeHours ?? [0, 24];
        pushLog('pause', `当前不在工作时段白名单（${s}:00-${e}:00），巡航结束`);
        break;
      }

      const item = queue.shift()!;
      if (visited.has(item.url)) continue;
      visited.add(item.url);

      const collector = getCollector(item.target.platform);
      if (!collector) continue;

      const account = item.target.accountId ? accountGet(item.target.accountId) : null;
      if (item.target.accountId && !account) {
        failed += 1;
        failures.push({ platform: item.target.platform, reason: `账号 ${item.target.accountId} 不存在` });
        continue;
      }

      const container = getOrCreateContainer(
        account?.id ?? 'mining-public',
        account?.name ?? '公域巡逻',
        account?.platform ?? item.target.platform,
        // 与浏览器列共享会话：用户在浏览器列登录后，挖掘执行直接复用该登录态
        { embedded: true, partition: 'persist:embed-browser' }
      );
      container.win.show();
      container.win.focus();
      if (!(await waitVisible(container.accountId))) {
        finalStatus = 'Aborted';
        failed += 1;
        failures.push({ platform: item.target.platform, reason: '执行窗被关闭/隐藏，巡航中止（前台可见铁律）' });
        pushLog('pause', '执行窗不可见，巡航中止');
        break;
      }

      // 拟人节奏：页面之间歇口气再点开下一个（均匀 2~8s；批次首页不插入）
      if (pagesBrowsed > 0) {
        await sleep(rhythm.navigateGapMs());
      }

      setStatus({
        phase: item.drill ? 'drilling' : 'loading',
        detail: `${collector.label}：打开 ${item.url.slice(0, 60)}…`,
      });

      try {
        container.state = 'navigating';
        await container.win.loadURL(item.url);
        // 详情页评论区加载明显慢于搜索列表页，加长等待
        await sleepWaitUrl(container, item.drill ? 8000 : 4500);
        // 拟人节奏：页面加载后先停留观看（人在读页面，不是脚本一落地就滚）——
        // 详情页对数正态偏态停留 8~45s（中位 ~15s），搜索/列表页短停留 2~4s
        await sleep(item.drill ? rhythm.detailStayMs() : rhythm.listStayMs());
      } catch (e) {
        failed += 1;
        const reason = e instanceof Error ? e.message : String(e);
        failures.push({ platform: item.target.platform, reason });
        pushLog('error', `${collector.label} 页面加载失败`, reason);
        continue;
      }

      // 验证码检测（页面加载后第一时机）
      const cap0 = await handleCaptcha(container, collector.label, item.url);
      if (cap0 === 'stopped') break;
      // 详情页计数（每日拟人浏览量保护）+ 节奏状态实时刷新（今日已浏览数透出）
      if (item.drill) {
        limits.onDetailVisited?.();
        syncRhythm();
      }

      // 搜索页下钻：抽取详情页链接插到队首，优先进入视频/笔记评论区（仅首级页面下钻）
      const skipPage = cap0 === 'blacklist';
      /** 本页任一时机被验证码拉黑（拉黑页未正常浏览，不写 cursor——下次重试） */
      let blacklisted = skipPage;
      let drillBudget = Math.min(cruise.drillPerTarget, collector.maxDrillTargets ?? 6);
      let clickTried = false;
      let pageDrilled = 0;
      if (!skipPage && !item.drill && drillBudget > 0) {
        // 诊断：搜索页视频链接可见性（执行日志直接显示"进不去评论区"的原因）
        if (collector.drillDiagnosticScript) {
          try {
            const d: unknown = await runJs(container, collector.drillDiagnosticScript());
            const dd = d as {
              anchors?: unknown;
              videoAnchors?: unknown;
              cards?: unknown;
              looksLikeLoginWall?: unknown;
            } | null;
            if (dd) {
              pushLog(
                'collect',
                `${collector.label} 搜索页诊断：卡片 ${Number(dd.cards) || 0}｜视频链接 ${Number(dd.videoAnchors) || 0}｜锚点 ${Number(dd.anchors) || 0}${dd.looksLikeLoginWall ? '｜疑似登录墙' : ''}`
              );
            }
          } catch {
            // 诊断失败不影响巡航
          }
        }
        if (collector.extractLinksScript) {
          const drilled = await extractAndQueueDrills(container, item, collector, drillBudget);
          drillBudget -= drilled;
          pageDrilled += drilled;
        }
      }

      // 巡航滚动循环：滚动 → 停顿 → 截图，直到到底/达上限/人工停止（OCR 盯盘：无 DOM 解析）
      // 详情页（评论区）全量滚动；搜索/列表页只快滚抽链接，评论不在这里
      const pageMaxScrolls = item.drill
        ? cruise.maxScrollsPerTarget
        : Math.min(cruise.maxScrollsPerTarget, SEARCH_PAGE_MAX_SCROLLS);
      pagesBrowsed += 1; // 进入浏览阶段（会话冷却登记的依据）
      let stable = 0;
      let lastHeight = 0;
      for (let round = 1; round <= pageMaxScrolls; round++) {
        if (shouldAbort()) {
          finalStatus = 'Aborted';
          pushLog('pause', '人工停止，巡航中止');
          break;
        }
        if (skipPage) break;

        // 拟人节奏：偶尔往回滚一点再看（~10% 概率，像人回看上面评论）
        if (item.drill) {
          const back = rhythm.scrollBack();
          if (back.back) {
            try {
              await runJs(container, `(() => { window.scrollBy(0, -${back.px}); return true; })()`);
              await sleep(back.pauseMs);
            } catch {
              // 回滚失败忽略
            }
          }
        }

        // 拟人节奏：本轮滚动步长与停顿由节奏控制器逐轮取定（300~900px + 0.5~2.5s）
        const step = rhythm.scrollStep();
        const scrollJs = collector.scrollScript?.(item.url, step.stepPx) ?? buildDefaultScrollScript([], step.stepPx);

        let height = 0;
        let scrollY = 0;
        try {
          const r: unknown = await runJs(container, scrollJs);
          const rr = r as { h?: unknown; y?: unknown } | null;
          height = Number(rr?.h) || 0;
          scrollY = Number(rr?.y) || 0;
        } catch {
          break;
        }

        setStatus({
          phase: item.drill ? 'drilling' : 'cruising',
          detail: item.drill
            ? `${collector.label} 评论区巡航：第 ${round}/${pageMaxScrolls} 轮｜截图累计 ${enqueuedShots}`
            : `${collector.label} 搜索页快滚抽链接：第 ${round}/${pageMaxScrolls} 轮`,
        });

        // 随机停顿，模拟人工浏览节奏（0.5~2.5s）
        await sleep(step.pauseMs);

        // 验证码检测（每轮滚动后；命中即暂停等人工）
        const cap = await handleCaptcha(container, collector.label, item.url);
        if (cap === 'stopped' || cap === 'blacklist') {
          if (cap === 'blacklist') blacklisted = true;
          break;
        }
        if (cap === 'resumed') {
          // 刚过验证处于风控敏感期：放慢恢复节奏
          await sleep(rhythm.resumeCalmMs());
        }

        // 截图采集（OCR 盯盘主通道）：仅在详情页截——搜索页没有评论区，截了也是浪费 OCR/AI
        // T-AC-002：captureShot 落盘存证并携带证据元数据入队（base64 不进内存队列）
        if (item.drill) {
          const shot = await captureShot({
            container,
            platform: item.target.platform,
            url: item.url,
            ...(item.target.accountId ? { accountId: item.target.accountId } : {}),
            sourceKind: 'comment',
          });
          if (shot) enqueuedShots += 1;
        }

        // 搜索页滚动中持续补充详情链接（卡片随滚动加载，评论页插队优先）
        if (!skipPage && !item.drill && drillBudget > 0) {
          const drilled = await extractAndQueueDrills(container, item, collector, drillBudget);
          drillBudget -= drilled;
          pageDrilled += drilled;
          // 链接抽取失败 → 拟人兜底：真实点击视频卡片，由页面路由进详情（弹层/详情 URL 入队）
          if (drilled === 0 && !clickTried && collector.clickDrillScript) {
            clickTried = true;
            try {
              const clicked: unknown = await runJs(container, collector.clickDrillScript());
              if (clicked) {
                await sleep(2500); // 等路由跳转/弹层打开
                const urlNow: unknown = await runJs(container, '(() => location.href)()');
                const href = typeof urlNow === 'string' ? urlNow.split('#')[0] : '';
                if (
                  href &&
                  (href.includes('/video/') || href.includes('/note/') || href.includes('modal_id=')) &&
                  !visited.has(href)
                ) {
                  // T-AC-004 断点记忆：点击已发生但目标已浏览过 → 不入队不重看
                  //（浏览器随队列下一目标自然跳走，不重复打开与截图）
                  if (cursorHas(item.target.platform, item.target.accountId, href)) {
                    skippedByCursor += 1;
                    setStatus({ skippedByCursor });
                    pushLog('collect', `${collector.label} cursor 命中：已浏览内容跳过（断点记忆）`, href.slice(0, 70));
                    break;
                  }
                  queue.unshift({ target: item.target, url: href, drill: true });
                  setStatus({ targetsTotal: getCruiseStatus().targetsTotal + 1 });
                  pageDrilled += 1;
                  drillBudget -= 1;
                  pushLog('collect', `${collector.label} 拟人点击进入视频页：${href.slice(0, 70)}`);
                  break; // 本搜索页到此为止，先处理已点开的视频页
                }
              }
            } catch {
              // 点击兜底失败不阻塞巡航
            }
          }
        }

        // 诊断模式：每轮落盘页面快照（标题/可见文本/comment class 统计）
        if (DEBUG && getDebugDir()) {
          try {
            const snap: unknown = await runJs(container, buildSnapshotScript());
            writeSnapshot(item.url, round, snap);
          } catch {
            // 诊断失败不影响巡航
          }
        }

        // 到底判定：连续 3 轮页面高度不变 → 结束本页（OCR 盯盘：无候选增量信号）
        if (height === 0 || height === lastHeight) {
          stable += 1;
          if (stable >= 3) {
            pushLog('collect', `${collector.label} 已浏览到页面底部`);
            break;
          }
        } else {
          stable = 0;
        }
        lastHeight = height;
      }

      // 搜索页全程未能进入任何视频详情页 → 明确报错留痕（这是"看不到评论"的根因定位）
      if (!item.drill && pageDrilled === 0 && collector.extractLinksScript) {
        pushLog(
          'error',
          `${collector.label} 本搜索页未能进入任何视频详情页（评论区看不了的原因）——请查看上方诊断日志；若疑似登录墙请先到「渠道配置」登录`
        );
      }

      // T-AC-004 断点记忆：详情页完整处理完即记录（写入时机 = 每个详情页处理完，
      // 优雅收尾与崩溃都最多丢一条在途记录）；验证码拉黑页未正常浏览不记——下次重试。
      // 人工停止/超时中断时页面已浏览过一部分（截图已发生），照记——重跑不再重截。
      if (item.drill && !blacklisted) {
        cursorMarkCaptured({
          platform: item.target.platform,
          ...(item.target.accountId ? { accountId: item.target.accountId } : {}),
          url: item.url,
          runId,
        });
      }

      setStatus({ targetsDone: getCruiseStatus().targetsDone + 1 });
      pushLog('collect', `${collector.label} 本页巡航完成：本批截图累计 ${enqueuedShots} 张`);
    }

    // 批次指标快照（ack 回写仍在渲染层异步进行：终值经 cruiseStatus / Agent stats 查询）
    const shots = shotsMetrics();
    pushLog(
      'collect',
      `巡航结束：截图 ${shots.enqueued} 张（护栏淘汰 ${shots.dropped}，拉取 ${shots.pulled}）｜验证码 ${captchaCount} 次｜页面失败 ${failed}｜cursor 跳过已浏览详情页 ${skippedByCursor} 个｜指纹跳过重复截图 ${skippedShotsByFingerprint()} 张`
    );
  } finally {
    finishRun();
    clearCaptcha();
    // T-AC-003 会话收尾：本批实际浏览 ≥1 页时登记同账号会话冷却（随机取定 10~20min；
    // 零浏览退出/纯公域无账号批次不登记）
    if (pagesBrowsed > 0 && targetAccountIds.length > 0) {
      const until = endRhythmSession(rhythmPlan, targetAccountIds, Date.now());
      pushLog(
        'pause',
        `拟人节奏：会话结束，同账号冷却至 ${new Date(until).toLocaleTimeString('zh-CN')}（本 run 取定 ${Math.round(rhythmPlan.cooldownMs / 60000)} 分钟）`
      );
    }
    // 执行完毕：收起执行现场（内嵌视图摘除），把浏览器列还给用户继续手动浏览
    listContainers()
      .filter((c) => c.embedded && c.attached)
      .forEach((c) => {
        try { c.win.hide(); } catch {}
      });
    syncRhythm(); // 冷却登记后刷新节奏状态（cooldownUntil 反映本批登记结果）
    setStatus({
      running: false,
      phase: finalStatus === 'Aborted' || shouldAbort() ? 'aborted' : 'done',
      detail: finalStatus === 'Aborted' ? '巡航已中止' : '巡航完成',
      collected: 0,
      qualified: 0,
      failed,
    });
    resetAbort();
  }

  return {
    runId,
    status: finalStatus,
    collected: candidates.length,
    valid: qualified,
    discarded: candidates.length - qualified,
    failed,
    failures,
    logs,
    candidates,
    shots: shotsMetrics(),
    // T-AC-006 质检闸门统计（返回时刻快照；ack 终值口径同 shots，实时值经 cruiseStatus.intake）
    intake: intakeStatsSnapshot(),
    rhythm: buildRhythmStatus({
      plan: rhythmPlan,
      accountIds: targetAccountIds,
      detailsToday: limits.getDetailsToday?.() ?? 0,
      dailyDetailCap: limits.dailyDetailCap ?? 0,
    }),
    skippedByCursor,
    skippedByFingerprint: skippedShotsByFingerprint(),
  };
}

