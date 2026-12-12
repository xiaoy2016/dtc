/**
 * 采集历史（tab，与执行台同一级）—— 采集引擎明细的独立页面
 *
 * 职责：采集任务表格（可展开查看入库记录、行内追踪/溯源打开执行链抽屉）。
 * 主线获客意图在执行台；本页是采集引擎的技术视图（溯源 / 暂停 / 重试）。
 * 任务 5s 轮询、数据 8s 轮询（只读 IPC）。
 */
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { Database } from 'lucide-react';
import { bridge, isElectron } from '@/lib/bridge';
import type { CollectDatasetRecord, CollectRuleSummary, CollectTask } from '../../../client/shared/contract/collect';
import TaskList from '../ops-console/parts/TaskList';
import TraceDrawer from '../ops-console/parts/TraceDrawer';

export default function CollectHistory() {
  const [tasks, setTasks] = useState<CollectTask[]>([]);
  const [rules, setRules] = useState<CollectRuleSummary[]>([]);
  const [records, setRecords] = useState<CollectDatasetRecord[]>([]);
  const [selected, setSelected] = useState<{ taskId?: string; datasetId?: string } | null>(null);
  const [loaded, setLoaded] = useState(false);

  const loadTasks = useCallback(async () => {
    try {
      const [t, r] = await Promise.all([bridge.collect.tasks(50), bridge.collect.rules()]);
      setTasks(t);
      setRules(r);
      setLoaded(true);
    } catch { /* 轮询失败静默（下个周期重试） */ }
  }, []);

  const loadRecords = useCallback(async () => {
    try {
      setRecords((await bridge.collect.dataset({ limit: 200 })).records);
    } catch { /* 轮询失败静默 */ }
  }, []);

  useEffect(() => {
    void loadTasks();
    void loadRecords();
    const t1 = window.setInterval(loadTasks, 5000);
    const t2 = window.setInterval(loadRecords, isElectron ? 8000 : 60000);
    return () => { window.clearInterval(t1); window.clearInterval(t2); };
  }, [loadTasks, loadRecords]);

  const ruleById = new Map(rules.map((r) => [r.id, r]));

  return (
    <div className="w-full">
      <header className="flex items-center gap-2.5 px-1 pb-4 -mt-1">
        <Database size={15} className="text-slate-400 shrink-0" />
        <p className="text-[13px] text-slate-500 truncate">
          采集任务与入库记录（技术视图）· 获客主线在执行台，这里管溯源、暂停与重试
        </p>
      </header>

      {!loaded ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center">
          <p className="text-[13px] text-slate-400">正在加载采集记录…</p>
        </div>
      ) : (
        <TaskList
          tasks={tasks} records={records} ruleById={ruleById}
          onTrace={(taskId) => setSelected({ taskId })}
          onTraceDataset={(datasetId) => setSelected({ datasetId })}
        />
      )}

      {/* 执行链抽屉（任务链 → 规则版本 → 条目 → 采集记录 → 审计事件）；记录行可切换到单条记录视角 */}
      <AnimatePresence>
        {selected && (
          <TraceDrawer
            input={selected}
            onClose={() => setSelected(null)}
            onTraceDataset={(datasetId) => setSelected({ datasetId })}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
