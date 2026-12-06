/**
 * 评论去重回归测试（v13.0-T1 门禁重建；v14.2.2 扩键 accountId）
 *
 * 被测：packages/comment-rpa/src/dedupe.ts（纯函数）
 * 目的：锁住去重键口径（platform|accountId|归一化作者|归一化文本前 120）与两层去重语义。
 *       去重键同时是 comment_capture.id 主键口径，破坏会导致重复入库/静默丢数据；
 *       v14.2 多账号并行后缺 accountId 段会导致跨账号误去重（同评论被第二个账号静默跳过）。
 */
import { describe, expect, it } from 'vitest';

import {
  dedupeRows,
  makeCommentId,
  normalizeContentKey,
  normalizeKeyPart,
} from '../../packages/comment-rpa/src/dedupe';

describe('normalizeKeyPart 归一化', () => {
  it('全角转半角 + 去空白 + 小写折叠', () => {
    expect(normalizeKeyPart('ＡＢＣ ｘｙｚ')).toBe('abcxyz');
    expect(normalizeKeyPart('Hello World')).toBe('helloworld');
    expect(normalizeKeyPart('装修 预算')).toBe('装修预算');
  });

  it('null/undefined 安全（空串回退）', () => {
    expect(normalizeKeyPart(undefined as never)).toBe('');
    expect(normalizeKeyPart('')).toBe('');
  });
});

describe('makeCommentId 去重键', () => {
  it('同作者同文本（不同空白/全半角）生成同一键', () => {
    const a = makeCommentId('PublicDouyin', 'acct1', '张三', '请问多少钱');
    const b = makeCommentId('PublicDouyin', 'acct1', '张　三', '请　问 多 少 钱');
    expect(a).toBe(b);
  });

  it('平台不同即不同键', () => {
    expect(makeCommentId('PublicDouyin', 'acct1', '张三', 'x')).not.toBe(makeCommentId('PublicXhs', 'acct1', '张三', 'x'));
  });

  it('账号不同即不同键（v14.2.2：多账号并行各自入库，不互相吞）', () => {
    expect(makeCommentId('PublicDouyin', 'acct1', '张三', 'x')).not.toBe(makeCommentId('PublicDouyin', 'acct2', '张三', 'x'));
  });

  it('账号缺省归一为 "-"（未挂账号的历史口径统一）', () => {
    expect(makeCommentId('p', undefined, 'a', 'x')).toBe(makeCommentId('p', '', 'a', 'x'));
    expect(makeCommentId('p', undefined, 'a', 'x')).toContain('p|-|');
  });

  it('文本截断到 120 字符（超长评论仍可去重）', () => {
    const long = '长'.repeat(300);
    const id = makeCommentId('p', 'acct1', 'a', long);
    expect(id.length).toBeLessThan(long.length);
    expect(id).toBe(makeCommentId('p', 'acct1', 'a', '长'.repeat(200)));
  });
});

describe('dedupeRows 行内去重', () => {
  const rows = [
    { authorName: '张三', commentText: '多少钱' },
    { authorName: '张三', commentText: '多少钱' }, // 行内重复
    { authorName: '李四', commentText: '多少钱' }, // 作者不同，保留
    { authorName: '', commentText: '无作者' }, // 缺作者，丢弃
    { authorName: '王五', commentText: '' }, // 缺文本，丢弃
  ];

  it('保留首次出现，丢弃重复与残缺行', () => {
    const out = dedupeRows(rows, 'PublicDouyin', 'acct1');
    expect(out).toHaveLength(2);
    expect(out.map((r) => r.authorName)).toEqual(['张三', '李四']);
  });

  it('跨轮 seen 集合：第二轮同键被过滤（详情页多轮滚动）', () => {
    const seen = new Set<string>();
    const first = dedupeRows(rows.slice(0, 1), 'PublicDouyin', 'acct1', seen);
    const second = dedupeRows(rows.slice(0, 1), 'PublicDouyin', 'acct1', seen);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
  });

  it('跨轮不同文本正常放行', () => {
    const seen = new Set<string>();
    dedupeRows([{ authorName: '张三', commentText: '多少钱' }], 'p', 'acct1', seen);
    const out = dedupeRows([{ authorName: '张三', commentText: '求推荐' }], 'p', 'acct1', seen);
    expect(out).toHaveLength(1);
  });

  it('不同账号互不影响去重窗口（并行采集各自独立）', () => {
    const seen = new Set<string>();
    dedupeRows([{ authorName: '张三', commentText: '多少钱' }], 'p', 'acct1', seen);
    const out = dedupeRows([{ authorName: '张三', commentText: '多少钱' }], 'p', 'acct2', seen);
    expect(out).toHaveLength(1); // 同评论对另一账号仍是新键，不误去重
  });
});

describe('normalizeContentKey 内容键', () => {
  it('origin + pathname，去 query/fragment', () => {
    expect(normalizeContentKey('https://a.com/x/1?utm=1#top')).toBe('https://a.com/x/1');
  });

  it('结尾斜杠归一（同一内容页两种写法同键）', () => {
    expect(normalizeContentKey('https://a.com/x/1/')).toBe('https://a.com/x/1');
  });

  it('非法 URL 回退为截断到 ?/# 前', () => {
    expect(normalizeContentKey('not-a-url?x=1')).toBe('not-a-url');
  });
});
