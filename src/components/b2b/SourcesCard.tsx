/**
 * ② 采集数据源卡（单选模式，直连 useB2bStore）
 *
 * 每次选择一个数据源：点击条目即选中，并自动在右侧浏览器列打开该网址，
 * 流程跳到 ③ 人工调整步。支持自定义新增/配置/删除。
 * 预置：抖音 / 快手 / 百度 / 中国政府采购网 / 招标投标平台 / BOSS直聘 / 企查查 / 1688。
 */
import { useState } from 'react';
import { Globe, Save } from 'lucide-react';
import { B2B_SOURCE_TYPE_LABELS, useB2bStore } from '@/store/b2b';
import { cn } from '@/lib/utils';
import type { B2bSource } from '../../../electron/shared/contract';
import { CardHeader, CARD, EmptyState } from './shared';

export default function SourcesCard() {
  const {
    sources, sourcesLoaded, selectedSourceId, selectSource,
    saveSource, removeSource,
  } = useB2bStore();
  const [editing, setEditing] = useState<B2bSource | null>(null);

  const startAdd = () => {
    setEditing({
      id: '', name: '', type: 'media', url: 'https://',
      listSelector: '', titleSelector: '', companySelector: '', regionSelector: '',
      enabled: true, createdAt: '',
    });
  };

  const selected = sources.find((s) => s.id === selectedSourceId) ?? null;

  return (
    <div className={CARD}>
      <CardHeader
        step="②"
        title="采集数据源"
        desc="每次选一个：点击即选中并在右侧浏览器列打开，再到③人工调整到目标页面"
        accent="blue"
        actions={
          <>
            {selected && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-200 truncate max-w-44" title={selected.name}>
                已选：{selected.name}
              </span>
            )}
            <button
              onClick={startAdd}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-blue-600 text-white hover:bg-blue-700 shrink-0"
            >
              <Globe size={11} /> 自定义数据源
            </button>
          </>
        }
      />

      {sourcesLoaded && sources.length === 0 && (
        <EmptyState
          icon={Globe}
          title="暂无数据源"
          desc="点「自定义数据源」添加抖音 / 快手 / 百度 / 招投标等站点"
        />
      )}

      <div className="flex flex-col gap-2">
        {sources.map((s) => {
          const isSelected = s.id === selectedSourceId;
          return (
            <div
              key={s.id}
              role="radio"
              aria-checked={isSelected}
              onClick={() => selectSource(s.id)}
              className={cn(
                'border rounded-lg p-3 flex flex-col gap-1 min-w-0 cursor-pointer transition-all',
                isSelected
                  ? 'border-blue-400 ring-1 ring-blue-200 bg-blue-50/40'
                  : 'border-slate-100 bg-white hover:border-slate-300'
              )}
            >
              {/* 首行：单选圆点 + 名称 + 类型 + 操作 */}
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={cn(
                    'w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors',
                    isSelected ? 'border-blue-500' : 'border-slate-300'
                  )}
                >
                  {isSelected && <span className="w-2 h-2 rounded-full bg-blue-500" />}
                </span>
                <span className="text-xs font-medium text-slate-700 truncate min-w-0" title={s.name}>
                  {s.name}
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 shrink-0">
                  {B2B_SOURCE_TYPE_LABELS[s.type] ?? s.type}
                </span>
                {isSelected && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500 text-white shrink-0">
                    已选择
                  </span>
                )}
                <div className="flex-1" />
                <button
                  onClick={(e) => { e.stopPropagation(); setEditing({ ...s }); }}
                  className="text-[11px] text-blue-600 hover:underline shrink-0"
                >
                  配置
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`确定删除数据源「${s.name}」？`)) void removeSource(s.id);
                  }}
                  className="text-[11px] text-slate-400 hover:text-rose-500 shrink-0"
                >
                  删除
                </button>
              </div>
              {/* 次行：URL 独占一行，超长截断 */}
              <div className="text-[11px] text-slate-400 truncate pl-6" title={s.url}>
                {s.url}
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <SourceEditor
          key={editing.id}
          source={editing}
          onSave={async (s) => {
            try {
              await saveSource(s);
              setEditing(null);
            } catch { /* store 已 toast 报错，保持编辑器打开 */ }
          }}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** 单个数据源编辑器（名称/类型/URL + 高级选择器配置） */
function SourceEditor({
  source, onSave, onCancel,
}: {
  source: B2bSource;
  onSave: (s: B2bSource) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<B2bSource>(source);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const set = (patch: Partial<B2bSource>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <div
      className="border border-blue-100 bg-blue-50/40 rounded-lg p-3 flex flex-col gap-2 min-w-0"
      onClick={(e) => e.stopPropagation()}
    >
      {/* 首行：名称 + 类型（窄屏自动换行） */}
      <div className="flex items-center gap-2 flex-wrap min-w-0">
        <input
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="数据源名称"
          className="flex-1 min-w-40 text-xs p-1.5 rounded border border-slate-200 focus:outline-none focus:border-blue-400"
        />
        <select
          value={draft.type}
          onChange={(e) => set({ type: e.target.value as B2bSource['type'] })}
          className="text-xs px-2 py-1.5 rounded border border-slate-200 focus:outline-none focus:border-blue-400 shrink-0"
        >
          {Object.entries(B2B_SOURCE_TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>
      {/* 次行：URL 独占整行 */}
      <input
        value={draft.url}
        onChange={(e) => set({ url: e.target.value })}
        placeholder="https://数据源地址（首页或列表页 URL）"
        className="w-full text-xs p-1.5 rounded border border-slate-200 focus:outline-none focus:border-blue-400"
      />
      <button
        onClick={() => setShowAdvanced((v) => !v)}
        className="self-start text-[11px] text-slate-400 hover:text-slate-600"
      >
        {showAdvanced ? '收起选择器配置 ▲' : '选择器配置（按站点校准，可选） ▼'}
      </button>
      {showAdvanced && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
          {(
            [
              ['listSelector', '列表项选择器（每行一个条目）'],
              ['titleSelector', '标题选择器（缺省取整行文本）'],
              ['companySelector', '公司名选择器（可选）'],
              ['regionSelector', '区域选择器（可选）'],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="flex flex-col gap-1 text-[11px] text-slate-500 min-w-0">
              {label}
              <input
                value={draft[field] ?? ''}
                onChange={(e) => set({ [field]: e.target.value } as Partial<B2bSource>)}
                placeholder=".list-item"
                className="text-xs p-1.5 rounded border border-slate-200 focus:outline-none focus:border-blue-400 w-full"
              />
            </label>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button
          onClick={() => void onSave(draft)}
          disabled={!draft.name.trim() || !/^https?:\/\/.+/.test(draft.url.trim())}
          className="flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-40"
        >
          <Save size={12} /> 保存
        </button>
        <button
          onClick={onCancel}
          className="px-3 py-1.5 rounded border border-slate-200 text-slate-500 text-xs"
        >
          取消
        </button>
      </div>
    </div>
  );
}
