/**
 * T-00-034 基线单测：collectSnippets 当前行为
 * 记录 N11（行长下限 8 丢短公司名）与 N12（60 字前缀 key 碰撞）的缺陷复现。
 * V3 WP-05 改造后由对应任务更新本文件（预期 added 翻转）。
 */
import { describe, it, expect } from 'vitest';
import './helpers/mock-electron';
import { collectSnippets } from '../../electron/services/b2b';

const keywords = ['精密加工', '机械'];

describe('collectSnippets 当前行为基线（V3 将改为全量摘要，无前置过滤）', () => {
  it('命中关键词的句子正常入池', () => {
    const pool = new Map();
    const added = collectSnippets(
      '东莞市信达精密制品有限公司承接精密加工订单。',
      'https://x/page',
      keywords,
      pool
    );
    expect(added).toBe(1);
    expect(pool.size).toBe(1);
  });

  it('N11 基线：5 字公司名整行被丢（V3 改造后应入池）', () => {
    const pool = new Map();
    const added = collectSnippets('XX机械厂', 'https://x/page', keywords, pool);
    expect(added).toBe(0);
  });

  it('N11 边界：COMPANY_LIKE 且 8 字以上可入池（无需关键词命中）', () => {
    const pool = new Map();
    const added = collectSnippets(
      '深圳市鑫达科技有限公司成立',
      'https://x/page',
      ['完全无关词'],
      pool
    );
    expect(added).toBe(1);
  });

  it('N12 基线：前 60 字相同的两条不同内容只入池 1 条（V3 改造后应 2 条）', () => {
    const prefix = '东莞市华信五金制品有限公司经营范围变更公告详情说明内容第一部分';
    // prefix 取 60 字（重复拼接确保超 60）
    const head = (prefix + prefix).slice(0, 60);
    const text = `${head}甲段补充说明。${head}乙段补充说明。`;
    const pool = new Map();
    const added = collectSnippets(text, 'https://x/page', ['甲段'], pool);
    expect(added).toBe(1); // N12 缺陷：两条同 key，第二条被丢
  });

  it('纯 UI 噪音不入池', () => {
    const pool = new Map();
    const added = collectSnippets('首页 上一页 下一页 返回顶部', 'https://x/page', keywords, pool);
    expect(added).toBe(0);
  });
});
