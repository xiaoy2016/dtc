/**
 * FR-E10 T-E10-004 单测：数据最小化与脱敏（FR-E10.2，设计 7-注入防护 §五）。
 * 覆盖：maskPII 身份证/银行卡遮蔽（企业联系方式保留）、redactLog 日志脱敏
 * （apiKey/token/Bearer/绝对路径）、三个 prompt 构造器最小化断言（无任务外拼接、PII 不泄漏）。
 */
import { describe, it, expect, vi } from 'vitest';
import '../b2b/helpers/mock-electron';

// lead-quality → frontend/services/llm → bridge（window 依赖），node 环境下 mock 掉
vi.mock('../../frontend/services/llm', () => ({ chatText: async () => '{}' }));

import { maskPII, redactLog, untrustedBlock } from '../../client/shared/untrusted';
import { buildSummaryPrompt } from '../../client/services/b2b/ai-summarizer';
import { buildLeadExtractPrompt } from '../../client/services/b2b/cruise';
import { buildAiUserContent } from '../../frontend/services/lead-quality';
import type { PageDigest } from '../../client/shared/contract';
import type { B2bIcpRow } from '../../client/services/sqlite';
import type { LeadCandidate } from '../../client/shared/contract';

const icp = {
  industry: '陶瓷', productLine: '瓷砖', keywords: ['采购'], regions: ['佛山'], sizeHint: '',
} as unknown as B2bIcpRow;

const candidate = (over: Partial<LeadCandidate> = {}): LeadCandidate => ({
  company: '佛山某某陶瓷有限公司',
  contacts: ['13800138000', 'sale@huaxin.com'],
  region: '佛山',
  signals: ['采购'],
  evidence: '',
  url: 'https://example.com/post/1',
  hits: 2,
  ...over,
});

describe('maskPII：身份证/银行卡遮蔽，企业联系方式保留', () => {
  it('18 位身份证（含 X 校验位）→ [已脱敏]', () => {
    expect(maskPII('联系人身份证 440882199001011234')).toBe('联系人身份证 [已脱敏]');
    expect(maskPII('证件号 44088219900101123X 请核对')).toBe('证件号 [已脱敏] 请核对');
  });

  it('16-19 位纯数字（银行卡）→ [已脱敏]', () => {
    expect(maskPII('对公账户 6222020200112233445')).toBe('对公账户 [已脱敏]');
    expect(maskPII('卡号 6222020200112233')).toBe('卡号 [已脱敏]');
  });

  it('11 位手机号与邮箱保留（B2B 业务数据）', () => {
    expect(maskPII('电话 13800138000，邮箱 sale@huaxin.com')).toBe('电话 13800138000，邮箱 sale@huaxin.com');
  });

  it('更长数字串与金额不受影响（前后有数字/非纯数字场景）', () => {
    expect(maskPII('编号 1234567890123456789012（22 位）')).toContain('1234567890123456789012');
    expect(maskPII('报价 160000 元')).toBe('报价 160000 元');
  });

  it('空文本安全', () => {
    expect(maskPII('')).toBe('');
  });
});

describe('redactLog：日志与错误回执脱敏', () => {
  it('OpenAI 风格 sk- key → [已脱敏]', () => {
    expect(redactLog('请求失败：sk-prod-abcd1234efgh5678 invalid')).toBe('请求失败：[已脱敏] invalid');
  });

  it('apiKey/token/password 赋值形态 → [已脱敏]', () => {
    expect(redactLog('apiKey=abcd1234efgh')).toBe('apiKey=[已脱敏]');
    expect(redactLog('token: eyJhbGciOiJIUzI1NiJ9.xxx')).toBe('token: [已脱敏]');
    expect(redactLog('password = "p@ssw0rd!"')).toBe('password = [已脱敏]');
  });

  it('Bearer token → [已脱敏]', () => {
    expect(redactLog('Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')).toBe('Authorization: Bearer [已脱敏]');
  });

  it('绝对路径 → [路径]', () => {
    expect(redactLog('读取 /Users/ttsaite/work/config.json 失败')).toBe('读取 [路径] 失败');
    expect(redactLog('数据库位于 /Volumes/macdata/工作/code/app.db')).toBe('数据库位于 [路径]');
    expect(redactLog('win: C:\\Users\\me\\secret.txt')).toBe('win: [路径]');
  });

  it('普通业务文本原样保留', () => {
    expect(redactLog('HTTP 429 rate limit，重试 3 次后放弃')).toBe('HTTP 429 rate limit，重试 3 次后放弃');
  });
});

describe('prompt 最小化断言（FR-E10.2）', () => {
  const digest = (over: Partial<PageDigest> = {}): PageDigest => ({
    digestId: 'dg1',
    url: 'https://a.com/page1',
    title: '精密加工供应商列表',
    headings: [],
    blocks: ['东莞市华信五金制品有限公司，电话 13800138000。'],
    entities: { companies: ['东莞市华信五金制品有限公司'], regions: [], dates: [], amounts: [] },
    keywordsHit: ['精密加工'],
    relevancePre: 75,
    createdAt: new Date().toISOString(),
    ...over,
  });

  it('summary 面：prompt 只含 digest 结构字段，无路径/key 泄漏，PII 已遮蔽', () => {
    const [, user] = buildSummaryPrompt([
      digest({ blocks: ['负责人身份证 440882199001011234，账户 6222020200112233445。'] }),
    ]).map((m) => m.content);
    expect(user).not.toMatch(/sk-[\w-]{8,}/);
    expect(user).not.toMatch(/\/Users\/|\/Volumes\//);
    expect(user).not.toContain('440882199001011234');
    expect(user).not.toContain('6222020200112233445');
    expect(user).toContain('[已脱敏]');
    expect(user).toContain('digestId: dg1'); // 仅任务内字段
  });

  it('cruise 提取面：摘要池 PII 遮蔽，ICP 字段为唯一任务外拼接且保留业务联系方式', () => {
    const [, user] = buildLeadExtractPrompt(icp, '1 | https://a.com | 联系人 13800138000，身份证 440882199001011234')
      .map((m) => m.content);
    expect(user).toContain('13800138000'); // 联系方式保留（获客必需）
    expect(user).toContain('[已脱敏]');
    expect(user).not.toContain('440882199001011234');
  });

  it('quality 面：证据原文遮蔽，联系方式字段保留', () => {
    const out = buildAiUserContent({
      candidate: candidate({ evidence: '签约人身份证 440882199001011234，电话 13900139000' }),
    });
    expect(out).toContain('[已脱敏]');
    expect(out).not.toContain('440882199001011234');
    expect(out).toContain('13900139000');
    expect(out).toContain('13800138000'); // contacts 字段业务保留
    expect(out).not.toMatch(/\/Users\/|\/Volumes\//);
  });

  it('包裹函数与遮蔽组合：untrustedBlock(maskPII(x)) 结构完好', () => {
    const out = untrustedBlock('网页正文', maskPII('身份证 440882199001011234'));
    expect(out).toContain('[已脱敏]');
    expect(out.startsWith('<untrusted source="网页正文">')).toBe(true);
    expect(out.endsWith('</untrusted>')).toBe(true);
  });
});
