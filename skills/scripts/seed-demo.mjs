#!/usr/bin/env node
/**
 * seed-demo.mjs — 智客 DTC 演示数据种子（v4 W4-T1，D14）
 *
 * 用途：ops.db 为空库时注入一组「演示·」前缀的社媒评论线索/CRM 线索/跟进记录，
 *      让获客闭环（查询→筛选→跟进→导入）有数据可跑。
 * v20 清理：已删除 b2b_companies 写入分支（该表已 DROP，原脚本执行到该段必报「表不存在」）。
 * 幂等：comment_leads 按 dedup_key 唯一键 ON CONFLICT DO NOTHING；leads 按 phone 软去重键先查后插。
 * 安全：默认 dry-run 只打印计划；--apply 才落库。所有写入行均带「演示·」标记可识别可清理。
 * 用法：node seed-demo.mjs [--apply]
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const APPLY = process.argv.includes('--apply');

function resolveDb() {
  const cands = [];
  if (process.env.ZHIKE_DB_PATH) cands.push(process.env.ZHIKE_DB_PATH);
  for (const app of ['智客 DTC', 'Electron']) {
    cands.push(join(homedir(), 'Library', 'Application Support', app, 'ops.db'));
    cands.push(join(homedir(), '.config', app, 'ops.db'));
  }
  return cands.find((p) => existsSync(p));
}

const dbPath = resolveDb();
if (!dbPath) { console.error('未找到 ops.db（可设 ZHIKE_DB_PATH）'); process.exit(2); }
const db = new DatabaseSync(dbPath);

const now = new Date().toISOString();
const iso = (offsetMin) => new Date(Date.now() + offsetMin * 60000).toISOString();

const comments = [
  ['演示·林晓萌', '小红书', 'owned',  '做装修的小姐妹有没有，刚交房想看看全屋定制的报价，预算20w左右', 88, '["明确预算","主动询问报价","工期明确"]', '想看全屋定制报价，预算约20w', '可以先发你们最近3套同户型案例+报价区间给我看看吗？', '亲！20w预算做全屋定制完全够啦～我发你3套同户型案例参考下，顺带帮你估个价？'],
  ['演示·阿凯Kai', '抖音',   'public', '求一个靠谱的摄影工作室，下个月求婚要用，预算1w内能拍出来氛围感的', 92, '["时间紧迫","明确预算","直接求推荐"]', '下月求婚跟拍需求，预算1w内', '下月求婚跟拍需求，预算1w内', '看到你下月求婚～我们刚好有「求婚跟拍套餐」，出片快氛围感拉满，要不要看下往期成片？'],
  ['演示·Momo酱', '小红书', 'owned',  '问一下大家公司团建去哪里比较好？30人预算人均500，最好能一日往返', 74, '["人数明确","人均预算"]', '30人团建，人均500一日往返', '30人团建人均500其实可选很多哦，我发你3个方案对比下？'],
  ['演示·大鹏看世界', '抖音', 'public', '最近想给爸妈换个按摩椅，有推荐的牌子吗，预算七八千，最好能上门体验', 81, '["明确预算","关心售后上门"]', '给父母买按摩椅，预算7-8k要能上门体验', '给爸妈买的话重点看机芯和售后～我们有免费上门体验服务，约个时间？'],
  ['演示·桃子妈妈', '小红书', 'owned', '有没有做少儿编程的好机构推荐，娃8岁想试试，最好是线下小班', 55, '["年龄明确","线下偏好"]', '8岁娃少儿编程线下小班求推荐', '8岁正是启蒙黄金期～我们有线下小班体验课，要不要约一节？'],
  ['演示·Kevin谈车', '抖音', 'public', '问下4S店的朋友，Model Y现在贷款方案怎么算的，想对比下全款', 45, '["泛咨询"]', 'Model Y贷款方案咨询', '贷款还是全款要看你的现金流安排，我帮你算一版对比表？'],
];

const leads = [
  ['mcp-demo-lead-1', '演示·林晓萌（全屋定制）', '13800000001', '评论-小红书', 'A', '全屋定制，预算约20w，刚交房', 200000, 'Following', iso(60 * 26)],
  ['mcp-demo-lead-2', '演示·阿凯Kai（求婚跟拍）', '13800000002', '评论-抖音', 'B', '下月求婚跟拍，预算1w内', 10000, 'Valid', iso(60 * 24 * 7)],
];

const followups = [
  ['demo-fu-1', 'mcp-demo-lead-1', '演示跟进：已发3套同户型案例，约周末量房', iso(60 * 26)],
];

if (!APPLY) {
  console.log('[dry-run] 目标库：%s', dbPath);
  console.log('[dry-run] 将写入：comment_leads %d 条 / leads %d 条 / lead_followups %d 条',
    comments.length, leads.length, followups.length);
  console.log('[dry-run] 加 --apply 落库；幂等：重复执行不会产生重复数据');
  process.exit(0);
}

let ins = { cl: 0, ld: 0, fu: 0 }, skip = { cl: 0, ld: 0 };
const tx = db; // node:sqlite 自动事务单语句执行

for (const [name, platform, owned, text, score, signals, summary, dm, hook = dm] of comments) {
  const dedup = 'demo-' + name;
  const cid = 'demo-cl-' + (comments.indexOf(comments.find(c => c[0] === name)) + 1);
  const r = db.prepare(`INSERT INTO comment_leads
    (id, platform, source_type, author_name, author_key, comment_text, intent_score, intent_signals,
     summary, suggested_dm, hook, stage, quality, dedup_key, first_seen_at, last_seen_at,
     created_at, updated_at, comment_count, execution_log)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 1, ?)
    ON CONFLICT(dedup_key) DO NOTHING`)
    .run(cid, platform, owned, name, dedup, text, score, signals, summary, dm, hook,
         'New', 'pending_review', dedup, now, now, now, now,
         JSON.stringify([{ at: now, actor: 'seed-demo', action: '演示数据注入' }]));
  ins.cl += r.changes;
}

for (const [id, name, phone, source, grade, demand, budget, status, nextFu] of leads) {
  const dup = db.prepare('SELECT id FROM leads WHERE phone = ? AND merged_into IS NULL').get(phone);
  if (dup) { skip.ld++; continue; }
  db.prepare(`INSERT INTO leads
    (id, name, phone, source, grade, demand, budget, status, next_follow_up,
     follow_up_count, follow_up_history, quality, initial_score, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,0,'[]','{"label":"pending"}',?,?,?)`)
    .run(id, name, phone, source, grade, demand, budget, status, nextFu, 60, now, now);
  ins.ld++;
}

for (const [id, leadId, note, nextAt] of followups) {
  const fu = db.prepare('SELECT id FROM lead_followups WHERE id = ?').get(id);
  if (fu) { skip.fu = (skip.fu || 0) + 1; continue; }
  db.prepare('INSERT INTO lead_followups (id, lead_id, note, next_at, done, created_at) VALUES (?,?,?,?,0,?)')
    .run(id, leadId, note, nextAt, now);
  db.prepare(`UPDATE leads SET follow_up_count = follow_up_count + 1,
    follow_up_history = json_insert(COALESCE(follow_up_history,'[]'), '$[#]',
      json_object('date', ?, 'content', ?, 'user', 'seed-demo', 'nextFollowUp', ?)),
    next_follow_up = ? WHERE id = ?`).run(now, note, nextAt, nextAt, leadId);
  ins.fu++;
}

db.prepare(`UPDATE comment_leads SET id = 'demo-cl-' || rowid WHERE id IS NULL AND dedup_key LIKE 'demo-%'`).run();

const stats = db.prepare(`SELECT
  (SELECT COUNT(*) FROM leads) leads,
  (SELECT COUNT(*) FROM comment_leads) comment_leads`).get();
console.log('[apply] 新增 comment_leads=%d leads=%d followups=%d（跳过重复 %j）', ins.cl, ins.ld, ins.fu, skip);
console.log('[apply] 当前全库计数：%j', stats);
db.close();
