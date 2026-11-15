/**
 * T-AC-006 线索质检入库闸门单测（设计：docs/需求/11-获客采集重设计.html §十一）。
 * 覆盖：昵称/评论键标准化纯函数、新建默认 pending_review 且 raw 保留、去重命中追加证据
 * 不新建（dedupHits）、userId 优先命中、uid 认领 OCR 历史行、同标准化昵称不同 userId 记
 * duplicate、同证据重复提交幂等静默跳过（idempotentSkips）、quality 过滤查询与 byQuality 统计。
 * 设计决策 #8：cruise-recovery / 注入 / 既有迁移框架用例不受本文件影响（独立新增）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import '../b2b/helpers/mock-electron'; // 必须第一行：electron mock（userData 指向临时目录）
import {
  getDb,
  commentLeadGet,
  commentLeadList,
  commentLeadStats,
  evidenceListByLead,
  evidenceInsert,
  commentLeadGateIntake,
} from '../../client/services/sqlite';
import { normalizeNickname, normalizeCommentKey } from '../../client/shared/lead-normalize';
import type { CommentLeadUpsertInput } from '../../client/shared/contract';

beforeEach(() => {
  const d = getDb();
  d.exec('DELETE FROM comment_evidence');
  d.exec('DELETE FROM comment_leads');
});

/** 构造入库项（analyzeShotComments 产出形态：platform/sourceType/contentRef/昵称/评文/评分/信号） */
const item = (over: Partial<CommentLeadUpsertInput> = {}): CommentLeadUpsertInput => ({
  platform: 'douyin',
  sourceType: 'owned',
  contentRef: 'https://www.douyin.com/video/1',
  authorName: '小明',
  commentText: '多少钱',
  intentScore: 80,
  intentSignals: ['询价'],
  ...over,
});

describe('标准化纯函数（T-AC-006 决策 #2）', () => {
  it('昵称标准化：去首尾空格、全半角统一、控制字符与零宽字符清理', () => {
    expect(normalizeNickname('  Ａｌｉｃｅ12３  ')).toBe('Alice123');
    expect(normalizeNickname('\u200B\u200B隐藏\u200D昵称\uFEFF')).toBe('隐藏昵称');
    expect(normalizeNickname('行\u0000内\u0007制\u001F表符')).toBe('行内制表符');
    expect(normalizeNickname('A\u3000B\u3000\u3000C')).toBe('A B C');
    expect(normalizeNickname('　全角首尾　')).toBe('全角首尾');
    expect(normalizeNickname('')).toBe('');
    // 不改变原始字符串本身（纯函数）
    const raw = ' Ｘ\u200B ';
    normalizeNickname(raw);
    expect(raw).toBe(' Ｘ\u200B ');
  });

  it('评论键标准化：case fold + 全半角 + 去空白（同评论重识别归一同键）', () => {
    expect(normalizeCommentKey('How Much？')).toBe('howmuch?');
    expect(normalizeCommentKey('How Much？')).toBe(normalizeCommentKey('ｈｏｗ\u200B ｍｕｃｈ?'));
    expect(normalizeCommentKey('  多\u3000少\n钱 ')).toBe('多少钱');
  });
});

describe('闸门：新建与标准化落库（决策 #1/#2/#4）', () => {
  it('新建线索：author_name=标准化值、author_name_raw=raw 原值、quality 默认 pending_review', () => {
    const r = commentLeadGateIntake([
      item({ authorName: '  小\u200B明\u3000 ' }),
    ]);
    expect(r.created).toBe(1);
    expect(r.records).toHaveLength(1);
    const lead = commentLeadGet(r.records[0]!.id)!;
    expect(lead.authorName).toBe('小明');
    expect(lead.authorNameRaw).toBe('  小\u200B明\u3000 ');
    expect(lead.quality).toBe('pending_review');
    expect(lead.authorUserId).toBeNull();
    // 去重键缺 userId 时退化为标准化昵称聚合键（SQL 断言）
    const row = getDb().prepare('SELECT dedup_key, author_key FROM comment_leads WHERE id = ?').get(lead.id) as Record<string, string>;
    expect(row.dedup_key).toBe('douyin::小明');
    expect(row.author_key).toBe('douyin::小明');
  });

  it('带 platformUserId 的新线索：去重键为 uid 键', () => {
    const r = commentLeadGateIntake([item({ platformUserId: 'u-001' })]);
    const row = getDb().prepare('SELECT dedup_key FROM comment_leads WHERE id = ?').get(r.records[0]!.id) as Record<string, string>;
    expect(row.dedup_key).toBe('douyin::uid:u-001');
  });
});

describe('闸门：去重（决策 #3，重复不静默建第二条）', () => {
  it('同标准化昵称重复提交：不新建，追加到既有线索（comment_count+1、last_seen 更新、score 取 max）', () => {
    const first = commentLeadGateIntake([item({ intentScore: 80 })]);
    const leadId = first.records[0]!.id;
    const before = commentLeadGet(leadId)!;
    const second = commentLeadGateIntake([
      item({ authorName: ' 小\u200B明 ', commentText: '怎么合作', intentScore: 90 }), // 零宽/空格异形，标准化后同人
    ]);
    expect(second.created).toBe(0);
    expect(second.dedupHits).toBe(1);
    const after = commentLeadGet(leadId)!;
    expect(after.commentCount).toBe(before.commentCount + 1);
    expect(after.intentScore).toBe(90);
    expect(after.commentText).toBe('怎么合作');
    expect(after.updatedAt >= before.updatedAt).toBe(true);
    const total = (getDb().prepare('SELECT COUNT(*) AS c FROM comment_leads').get() as { c: number }).c;
    expect(total).toBe(1);
  });

  it('平台 userId 相同的证据重复追加：同一线索正常追加，不产生 duplicate 标签', () => {
    const first = commentLeadGateIntake([item({ platformUserId: 'u-001' })]);
    const leadId = first.records[0]!.id;
    // 同 uid 换了昵称（改名场景）→ 仍命中同一线索
    const second = commentLeadGateIntake([
      item({ authorName: '小明改名了', platformUserId: 'u-001' }),
    ]);
    expect(second.created).toBe(0);
    expect(second.dedupHits).toBe(1);
    expect(commentLeadGet(leadId)!.quality).toBe('pending_review');
    expect(commentLeadGet(leadId)!.commentCount).toBe(2);
  });

  it('uid 优先：同 uid 不同昵称命中既有 uid 线索；无 uid 历史行可被首个 uid 认领回填', () => {
    // OCR 历史行（无 uid）
    const legacy = commentLeadGateIntake([item({ authorName: '老王' })]);
    const legacyId = legacy.records[0]!.id;
    // 首个带 uid 的证据 → 认领既有行（不新建）
    const claimed = commentLeadGateIntake([item({ authorName: '老王', platformUserId: 'u-100' })]);
    expect(claimed.created).toBe(0);
    expect(claimed.dedupHits).toBe(1);
    const claimedRow = getDb()
      .prepare('SELECT author_user_id, dedup_key FROM comment_leads WHERE id = ?')
      .get(legacyId) as Record<string, string | null>;
    expect(claimedRow.author_user_id).toBe('u-100');
    expect(claimedRow.dedup_key).toBe('douyin::uid:u-100');
    // 后续同 uid（即使昵称不同）→ 继续命中同一线索
    const again = commentLeadGateIntake([item({ authorName: '老王V2', platformUserId: 'u-100' })]);
    expect(again.created).toBe(0);
    expect(again.records[0]!.id).toBe(legacyId);
  });

  it('同标准化昵称但不同 userId：新建第二条并记 duplicate 提示人工合并（不静默合并）', () => {
    const first = commentLeadGateIntake([item({ authorName: '小明', platformUserId: 'u-001' })]);
    const second = commentLeadGateIntake([
      item({ authorName: '小明', platformUserId: 'u-002', commentText: '也是多少钱' }),
    ]);
    expect(first.created).toBe(1);
    expect(second.created).toBe(1);
    expect(second.duplicateMarked).toBe(1);
    const secondLead = commentLeadGet(second.records[0]!.id)!;
    expect(secondLead.quality).toBe('duplicate');
    // 两条线索单独存在，不互相追加
    expect(commentLeadGet(first.records[0]!.id)!.commentCount).toBe(1);
  });
});

describe('闸门：证据幂等（决策 #5，同证据重复提交静默跳过）', () => {
  it('同内容键+同评论标识重复提交：idempotentSkips 计数，不重复追加证据、计数与 last_seen 不变', () => {
    const first = commentLeadGateIntake([item()], {
      contentKey: 'douyin.com/video/1', // normalizeContentKey 归一化后的内容键
    });
    expect(first.created).toBe(1);
    expect(first.evidenceTargets).toHaveLength(1);
    expect(first.dedupHits).toBe(0);
    const leadId = first.records[0]!.id;
    // 模拟编排层证据落盘（dedupe_key 与闸门判定同源）
    evidenceInsert({
      leadId,
      imagePath: '/tmp/e1.jpg',
      source: 'cruise',
      platform: 'douyin',
      dedupeKey: first.evidenceTargets[0]!.dedupeKey,
    });
    const before = commentLeadGet(leadId)!;
    const again = commentLeadGateIntake(
      [item({ commentText: '  多\u3000少钱 ' })], // OCR 噪音：空白差异归一同键
      { contentKey: 'douyin.com/video/1' }
    );
    expect(again.created).toBe(0);
    expect(again.dedupHits).toBe(0);
    expect(again.idempotentSkips).toBe(1);
    expect(again.evidenceTargets).toHaveLength(0);
    const after = commentLeadGet(leadId)!;
    expect(after.commentCount).toBe(before.commentCount);
    expect(after.lastSeenAt).toBe(before.lastSeenAt);
    expect(evidenceListByLead(leadId)).toHaveLength(1);
  });

  it('同线索同批次重复出现同证据：第二条按幂等跳过；不同评论内容正常追加', () => {
    const items = [item(), item()]; // 同昵称同评文重复输出
    const r = commentLeadGateIntake(items, { contentKey: 'douyin.com/video/1' });
    expect(r.created).toBe(1);
    expect(r.idempotentSkips).toBe(1);
    expect(r.evidenceTargets).toHaveLength(1);
    const other = commentLeadGateIntake(
      [item({ commentText: '价格多少' })],
      { contentKey: 'douyin.com/video/1' }
    );
    expect(other.idempotentSkips).toBe(0);
    expect(other.evidenceTargets).toHaveLength(1);
  });

  it('无证据上下文（纯聚合）：不做幂等判定，仍走去重追加', () => {
    const first = commentLeadGateIntake([item()]);
    const second = commentLeadGateIntake([item()]);
    expect(first.created).toBe(1);
    expect(second.created).toBe(0);
    expect(second.dedupHits).toBe(1);
    expect(second.idempotentSkips).toBe(0);
    expect(second.evidenceTargets).toHaveLength(0);
  });
});

describe('透出：quality 过滤与 byQuality 统计（决策 #6）', () => {
  it('commentLeadList({quality}) 过滤 + commentLeadStats().byQuality 分布', () => {
    const a = commentLeadGateIntake([item({ authorName: '甲' })]);
    const b = commentLeadGateIntake([item({ authorName: '小明', platformUserId: 'u-002' })]);
    commentLeadGateIntake([item({ authorName: '小明', platformUserId: 'u-003' })]); // duplicate
    // 人工复核（后续任务接口）：verified 直改
    getDb().prepare('UPDATE comment_leads SET quality = ? WHERE id = ?').run('verified', a.records[0]!.id);

    expect(commentLeadList({ quality: 'pending_review' }).map((l) => l.id)).toEqual([b.records[0]!.id]);
    expect(commentLeadList({ quality: 'duplicate' })).toHaveLength(1);
    expect(commentLeadList({ quality: 'verified' })[0]!.quality).toBe('verified');
    const stats = commentLeadStats();
    expect(stats.byQuality).toEqual({ pending_review: 1, verified: 1, invalid: 0, duplicate: 1 });
  });
});
