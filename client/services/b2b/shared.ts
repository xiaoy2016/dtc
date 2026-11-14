/**
 * b2b/ 流水线各段共用的小工具与共享状态（纯机械拆分自原 services/b2b.ts，
 * 供 icp / sources / collect / cruise / crm-push 引用；不在 b2b.ts barrel 转出）。
 */

/** 生成 id 用（icp/src/co/b2b 各前缀共用） */
export const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** loadURL 超时包装：防止页面挂起导致批次无限阻塞；超时后中止底层加载 */
export function loadUrlWithTimeout(target: { loadURL: (u: string) => Promise<void> }, url: string, timeoutMs = 25_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`页面加载超时（${Math.round(timeoutMs / 1000)}s）`)), timeoutMs);
  });
  return Promise.race([target.loadURL(url), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** 企业主体特征：媒体/社媒来源的条目必须像一家企业才入库（过滤个人昵称/标题碎片） */
export const COMPANY_LIKE = /(公司|集团|厂|店铺|门市|中心|商行|工作室|企业|研究院|事务所|协会|银行|医院|学校|合作社)/;

/** 采集/巡航统一处理的原始条目（DOM 选择器提取与 AI 线索的公共形状） */
export interface RawEntry {
  title: string;
  url: string;
  company: string;
  region: string;
}

/**
 * 采集并发锁（原 b2b.ts 模块级状态，拆分后下沉到 shared）：
 * collect（b2bCollect）与 cruise（b2bCruiseHumanStep/b2bCruise）必须共用同一把锁，
 * 防止用户连续点击触发两次采集/巡航共享同一容器导致页面互相覆盖。
 */
let collecting = false;

export function isCollecting(): boolean {
  return collecting;
}

export function setCollecting(value: boolean): void {
  collecting = value;
}
