/**
 * 执行台 · 使用说明弹窗（v22.1）
 *
 * 点击触发条打开居中弹窗：skill 说明（精简）+ 登录前置提示 + UML 时序图（SVG 细化版）。
 * 五参与者：用户 / WorkBuddy·skill / 智客 DTC 客户端 / Chrome 扩展 / 社媒平台。
 * 时序：登录(琥珀自环) → 提意图 → skill 拆解 → MCP 下发客户端落库 → 执行台展示 →
 * 下发采集 → 转发扩展 → 未登录提醒/已登录只读捉取 → 落库 → 判断写线索 → 结果可查。
 * 背景点击 / 右上角 × / Esc 关闭。
 */
import { useEffect, useState } from 'react';
import { BookOpen, X, LogIn } from 'lucide-react';

/* ------------------------------ 参与者 ------------------------------ */

const PARTICIPANTS = [
  { label: '用户', boxFill: '#f8fafc', boxStroke: '#cbd5e1', text: '#475569', lifeline: '#d8dee7' },
  { label: 'WorkBuddy · skill', boxFill: '#eff6ff', boxStroke: '#bfdbfe', text: '#2563eb', lifeline: '#b6d0fb' },
  { label: '智客 DTC 客户端', boxFill: '#f5f3ff', boxStroke: '#ddd6fe', text: '#7c3aed', lifeline: '#d4c5f7' },
  { label: 'Chrome 扩展', boxFill: '#eef2ff', boxStroke: '#c7d2fe', text: '#4f46e5', lifeline: '#c1cbfa' },
  { label: '社媒平台', boxFill: '#ecfdf5', boxStroke: '#a7f3d0', text: '#059669', lifeline: '#a7ecd0' },
];

const LANE_X = [85, 235, 385, 535, 685];
const BOX_W = 104;
const BOX_H = 30;
const TOP = 8;
const STEP = 40;

/* ------------------------------ 消息序列 ------------------------------ */

interface Msg {
  from: number;
  to: number;
  text: string;
  warn?: boolean;
  ret?: boolean;
  tag?: string;
  tagColor?: string;
  tagBg?: string;
}

const MESSAGES: Msg[] = [
  { from: 0, to: 0, text: '① 事先在专用浏览器登录各社媒平台', warn: true },
  { from: 0, to: 1, text: '② 提出获客意图' },
  { from: 1, to: 1, text: '③ skill拆解：区域→选平台→规划' },
  { from: 1, to: 2, text: '④ 经MCP下发意图与动作' },
  { from: 2, to: 0, text: '⑤ 执行台展示：规划指引+动作清单' },
  { from: 1, to: 2, text: '⑥ 下发采集任务' },
  { from: 2, to: 3, text: '⑦ 转发扩展执行' },
  { from: 3, to: 0, text: '⑧a 未登录：记录失败原因跳过，提醒先登录', warn: true,
    tag: '未登录', tagColor: '#b45309', tagBg: '#fef3c7' },
  { from: 3, to: 4, text: '⑧b 只读捉取公开内容',
    tag: '已登录', tagColor: '#047857', tagBg: '#d1fae5' },
  { from: 4, to: 3, text: '返回页面内容', ret: true },
  { from: 3, to: 2, text: '采集数据落库 dataset', ret: true },
  { from: 2, to: 1, text: '⑨判断转化→写线索→回写状态' },
  { from: 2, to: 0, text: '⑩ 执行台可查进度/结果/线索' },
  { from: 0, to: 2, text: '⑪ 登录后点「重试」→ 回到待执行重跑' },
];

/* 中文按字宽折行 */
function wrap(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    lines.push(rest.slice(0, maxChars));
    rest = rest.slice(maxChars);
  }
  if (rest) lines.push(rest);
  return lines;
}

/* ------------------------------ SVG 时序图（细化版） ------------------------------ */

const W = 760;
const MSG_TOP = TOP + BOX_H + 26;
const H = MSG_TOP + (MESSAGES.length - 1) * STEP + 34;
const FONT_MSG = 10.5;
const LINE_H = 12;

function SequenceDiagram() {
  const bottom = H - 10;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="获客执行时序图">
      <defs>
        <marker id="ug-slate" markerWidth="7" markerHeight="6" refX="6.2" refY="3" orient="auto">
          <path d="M0,0 L7,3 L0,6 Z" fill="#8b98a9" />
        </marker>
        <marker id="ug-amber" markerWidth="7" markerHeight="6" refX="6.2" refY="3" orient="auto">
          <path d="M0,0 L7,3 L0,6 Z" fill="#d97706" />
        </marker>
        <marker id="ug-light" markerWidth="7" markerHeight="6" refX="6.2" refY="3" orient="auto">
          <path d="M0,0 L7,3 L0,6 Z" fill="#c9d3df" />
        </marker>
      </defs>

      {/* 参与者框 + 生命线 */}
      {PARTICIPANTS.map((p, i) => (
        <g key={p.label}>
          <rect x={LANE_X[i] - BOX_W / 2} y={TOP} width={BOX_W} height={BOX_H} rx={7}
            fill={p.boxFill} stroke={p.boxStroke} strokeWidth={1} />
          <text x={LANE_X[i]} y={TOP + BOX_H / 2 + 3.5} textAnchor="middle"
            fontSize={11} fontWeight={600} fill={p.text}>{p.label}</text>
          <line x1={LANE_X[i]} y1={TOP + BOX_H} x2={LANE_X[i]} y2={bottom}
            stroke={p.lifeline} strokeWidth={1} strokeDasharray="3 3" />
        </g>
      ))}

      {/* 消息 */}
      {MESSAGES.map((m, idx) => {
        const y = MSG_TOP + idx * STEP;
        const x1 = LANE_X[m.from];
        const x2 = LANE_X[m.to];

        /* 自环消息 */
        if (m.from === m.to) {
          const color = m.warn ? '#d97706' : '#8b98a9';
          const textColor = m.warn ? '#b45309' : '#64748b';
          return (
            <g key={idx}>
              <path d={`M ${x1} ${y} h 22 v 11 h -16`}
                fill="none" stroke={color} strokeWidth={1.2}
                markerEnd={`url(#${m.warn ? 'ug-amber' : 'ug-slate'})`} />
              <text x={x1 + 29} y={y + 3.5} fontSize={FONT_MSG}
                fill={textColor} fontWeight={m.warn ? 600 : 400}>{m.text}</text>
            </g>
          );
        }

        /* 普通消息 */
        const color = m.warn ? '#d97706' : m.ret ? '#c9d3df' : '#8b98a9';
        const textColor = m.warn ? '#b45309' : m.ret ? '#94a3b8' : '#5b6776';
        const marker = m.warn ? 'ug-amber' : m.ret ? 'ug-light' : 'ug-slate';
        const lines = wrap(m.text, Math.max(10, Math.round(Math.abs(x2 - x1) / 10)));
        const labelX = (x1 + x2) / 2;
        const labelTop = y - (lines.length - 1) * LINE_H - 5;
        return (
          <g key={idx}>
            <line x1={x1} y1={y} x2={x2} y2={y} stroke={color} strokeWidth={1.2}
              strokeDasharray={m.ret ? '4 3' : undefined}
              markerEnd={`url(#${marker})`} />
            <circle cx={x1} cy={y} r={2} fill={color} />
            {m.tag && (() => {
              const tw = m.tag.length * 10 + 10;
              return (
                <g>
                  <rect x={labelX - tw / 2} y={labelTop - lines.length * LINE_H - 13}
                    width={tw} height={13} rx={6.5} fill={m.tagBg} />
                  <text x={labelX} y={labelTop - lines.length * LINE_H - 3} textAnchor="middle"
                    fontSize={9.5} fontWeight={700} fill={m.tagColor}>{m.tag}</text>
                </g>
              );
            })()}
            {lines.map((line, li) => (
              <text key={li} x={labelX} y={labelTop + li * LINE_H} textAnchor="middle"
                fontSize={FONT_MSG} fill={textColor} fontWeight={m.warn ? 600 : 400}
                stroke="#ffffff" strokeWidth={2.5} paintOrder="stroke" strokeLinejoin="round">{line}</text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

/* ------------------------------ 弹窗 ------------------------------ */

export default function UsageGuide() {
  const [open, setOpen] = useState(false);

  /* Esc 关闭 */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      {/* 触发条 */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-[14px] font-medium text-slate-600 shadow-sm hover:bg-slate-50"
      >
        <BookOpen size={15} className="text-blue-400" />
        使用说明 · skill 与执行时序
        <span className="ml-auto text-[12px] font-normal text-slate-400">
          先登录各社媒平台再执行 · 点击查看时序图
        </span>
      </button>

      {/* 弹窗 */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[86vh] overflow-y-auto rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 弹窗头 */}
            <div className="sticky top-0 flex items-center gap-2 border-b border-slate-100 bg-white/95 px-5 py-3 backdrop-blur">
              <BookOpen size={15} className="text-blue-400" />
              <h3 className="text-[14.5px] font-semibold text-slate-700">使用说明 · skill 与执行时序</h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="ml-auto rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                title="关闭（Esc）"
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-5 pb-5 pt-4">
              {/* skill 说明 */}
              <div className="mb-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2.5">
                <p className="text-[12.5px] font-medium text-slate-700 mb-1">
                  skill 说明 · zhike-leads（智客 DTC 社媒获客）
                </p>
                <p className="text-[12.5px] leading-relaxed text-slate-500">
                  按区域拆解获客意图为「平台 + 捉取什么」；采集只读，不代你互动。
                </p>
              </div>

              {/* 登录前置提示条 */}
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
                <LogIn size={14} className="text-amber-500 shrink-0 mt-0.5" />
                <p className="text-[12px] leading-relaxed text-amber-800">
                  <span className="font-medium">登录是执行的前提：</span>
                  未登录时本次采集不执行，失败原因会记录在动作上；在专用浏览器完成登录后，点该动作的「重试」即可重新执行。
                </p>
              </div>

              {/* UML 时序图 */}
              <div className="rounded-lg border border-slate-100 bg-white">
                <SequenceDiagram />
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
