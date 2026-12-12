/**
 * 执行台（模块入口，默认落地页）—— v22 意图主线重构
 *
 * 主线：一条获客意图 = 一个任务。WorkBuddy 下发「意图是什么 + 怎么做」，
 * 客户端记录执行。界面只回答四个问题：意图是什么 / 做得怎么样 / 有哪些动作 / 历史意图。
 * 采集引擎明细已独立为「采集历史」tab（同级）。
 */
import { useState } from 'react';
import IntentBoard from './parts/IntentBoard';
import UsageGuide from './parts/UsageGuide';

export default function OpsConsole({ onNavigate }: { onNavigate?: (tab: string) => void }) {
  const [actionError, setActionError] = useState('');

  return (
    <div className="w-full">
      {/* 使用说明：先登录各社媒平台再执行（默认收起） */}
      <div className="mb-3">
        <UsageGuide />
      </div>
      {/* 主线：获客意图（WorkBuddy 下发 → 客户端记录执行） */}
      {actionError && (
        <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-600">
          {actionError}
          <button onClick={() => setActionError('')} className="ml-2 underline">关闭</button>
        </div>
      )}
      <IntentBoard onError={setActionError} />
    </div>
  );
}
