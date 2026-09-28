/**
 * ② 网站池卡（V3，直连 useB2bStore.sites slice）
 *
 * 自主浏览的目标站点集合：登录策略徽章 + 免登录公共页 + 启用开关。
 * 点击条目即选中并在右侧浏览器列打开主页；添加/编辑表单支持公共页编辑。
 */
import { useEffect, useState } from 'react';
import { Globe, Save, ShieldCheck, ShieldAlert, ShieldQuestion } from 'lucide-react';
import { B2B_SOURCE_TYPE_LABELS, useB2bStore } from '@/store/b2b';
import { useEmbedBrowser } from '@/store/embed-browser';
import { cn } from '@/lib/utils';
import type { B2bLoginPolicy, B2bSite } from '../../../electron/shared/contract';
import { CardHeader, CARD, EmptyState } from './shared';

const POLICY_META: Record<B2bLoginPolicy, { label: string; cls: string; icon: typeof ShieldCheck }> = {
  none: { label: '免登录', cls: 'bg-emerald-50 text-emerald-600 border-emerald-200', icon: ShieldCheck },
  optional: { label: '部分免登', cls: 'bg-amber-50 text-amber-600 border-amber-200', icon: ShieldQuestion },
  required: { label: '需登录', cls: 'bg-rose-50 text-rose-600 border-rose-200', icon: ShieldAlert },
};

export default function SitesCard() {
  const {
    sites, sitesLoadedV3, selectedSiteId, selectSite,
    saveSite, removeSite, toggleSite, loadSites,
    loginConfirmedIds, confirmSiteLogin,
  } = useB2bStore();
  const [editing, setEditing] = useState<B2bSite | null>(null);

  useEffect(() => {
    void loadSites();
    // 首次进入自动补默认站点（幂等，不复活已删）
    void import('@/lib/bridge').then(({ bridge }) => {
      void bridge.b2bSites.ensureDefaults().then(() => loadSites());
    });
  }, [loadSites]);

  const startAdd = () => {
    setEditing({
      id: '', name: '', homepage: 'https://', type: 'media',
      loginPolicy: 'optional', publicPaths: [], notes: '', enabled: true, createdAt: '',
    });
  };

  const enabledSites = sites.filter((s) => s.enabled);
  const allLoginConfirmed = enabledSites.length > 0 && enabledSites.every((s) => loginConfirmedIds.includes(s.id));

  return (
    <div className={CARD}>
      <CardHeader
        step="②"
        title="网站池"
        desc="逐站完成登录确认后，才能进入 ③ 自主浏览"
        accent="blue"
        actions={
          <button
            onClick={startAdd}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-blue-600 text-white hover:bg-blue-700 shrink-0"
          >
            <Globe size={11} /> 添加站点
          </button>
        }
      />

      {/* 登录统一管理：逐站登录确认（用户决策 2026-09-28——全部确认才解锁 ③） */}
      {sitesLoadedV3 && enabledSites.length > 0 && (
        <div className="flex flex-col gap-1.5 border border-blue-100 bg-blue-50/40 rounded-lg p-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold text-blue-700 shrink-0">登录状态管理</span>
            <span className="text-[10px] text-blue-400 truncate min-w-0">
              未登录的站也能看公开内容，但登录后可看的更全——逐站确认后进入 ③
            </span>
            <div className="flex-1" />
            <span className={cn(
              'text-[10px] px-1.5 py-0.5 rounded border shrink-0',
              allLoginConfirmed ? 'bg-emerald-50 text-emerald-600 border-emerald-200' : 'bg-amber-50 text-amber-600 border-amber-200',
            )}>
              {allLoginConfirmed ? '已全部确认，可进入 ③' : `已确认 ${enabledSites.filter((s) => loginConfirmedIds.includes(s.id)).length}/${enabledSites.length}`}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            {enabledSites.map((s) => {
              const confirmed = loginConfirmedIds.includes(s.id);
              return (
                <div key={s.id} className="flex items-center gap-2 text-[11px] min-w-0 bg-white rounded-lg px-2.5 py-1.5">
                  <span className={cn(
                    'w-1.5 h-1.5 rounded-full shrink-0',
                    confirmed ? 'bg-emerald-500' : 'bg-slate-300',
                  )} />
                  <span className="font-medium text-slate-700 truncate min-w-0" title={s.name}>{s.name}</span>
                  <div className="flex-1" />
                  {!confirmed && (
                    <button
                      onClick={() => useEmbedBrowser.getState().openUrl(s.homepage, s.name)}
                      className="text-[10px] px-2 py-0.5 rounded border border-blue-200 text-blue-600 hover:bg-blue-50 shrink-0"
                    >
                      去登录
                    </button>
                  )}
                  <button
                    onClick={() => confirmSiteLogin(s.id)}
                    disabled={confirmed}
                    className={cn(
                      'text-[10px] px-2 py-0.5 rounded border shrink-0',
                      confirmed
                        ? 'bg-emerald-50 text-emerald-600 border-emerald-200 cursor-default'
                        : 'text-slate-500 border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    {confirmed ? '已确认登录' : '我已登录，确认'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {sitesLoadedV3 && sites.length === 0 && (
        <EmptyState icon={Globe} title="网站池为空" desc="点「添加站点」或重启应用自动补默认站点池" />
      )}

      <div className="flex flex-col gap-2">
        {sites.map((s) => {
          const isSelected = s.id === selectedSiteId;
          const policy = POLICY_META[s.loginPolicy];
          const PolicyIcon = policy.icon;
          return (
            <div
              key={s.id}
              role="radio"
              aria-checked={isSelected}
              onClick={() => selectSite(s.id)}
              className={cn(
                'border rounded-lg p-3 flex flex-col gap-1 min-w-0 cursor-pointer transition-all',
                isSelected
                  ? 'border-blue-400 ring-1 ring-blue-200 bg-blue-50/40'
                  : 'border-slate-100 bg-white hover:border-slate-300',
                !s.enabled && 'opacity-55'
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-medium text-slate-700 truncate min-w-0" title={s.name}>{s.name}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 shrink-0">
                  {B2B_SOURCE_TYPE_LABELS[s.type] ?? s.type}
                </span>
                <span className={cn('flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded border shrink-0', policy.cls)}>
                  <PolicyIcon size={9} /> {policy.label}
                </span>
                {s.publicPaths.length > 0 && (
                  <span className="text-[10px] text-slate-400 shrink-0" title={s.publicPaths.map((p) => p.url).join('\n')}>
                    公共页 ×{s.publicPaths.length}
                  </span>
                )}
                <div className="flex-1" />
                <button
                  onClick={(e) => { e.stopPropagation(); void toggleSite(s.id); }}
                  className={cn(
                    'text-[11px] shrink-0 px-1.5 py-0.5 rounded border',
                    s.enabled ? 'text-emerald-600 border-emerald-200 bg-emerald-50' : 'text-slate-400 border-slate-200'
                  )}
                >
                  {s.enabled ? '已启用' : '已停用'}
                </button>
                <button onClick={(e) => { e.stopPropagation(); setEditing({ ...s }); }} className="text-[11px] text-blue-600 hover:underline shrink-0">配置</button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`确定删除站点「${s.name}」？默认站点删除后不再自动补回。`)) void removeSite(s.id);
                  }}
                  className="text-[11px] text-slate-400 hover:text-rose-500 shrink-0"
                >
                  删除
                </button>
              </div>
              <div className="text-[11px] text-slate-400 truncate pl-0" title={s.notes || s.homepage}>
                {s.notes || s.homepage}
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <SiteEditor
          key={editing.id}
          site={editing}
          onSave={async (s) => {
            await saveSite(s);
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** 站点编辑器：名称/主页/类型/登录策略/公共页（每行一条 url|说明）/备注 */
function SiteEditor({ site, onSave, onCancel }: { site: B2bSite; onSave: (s: B2bSite) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState<B2bSite>(site);
  const [pathsText, setPathsText] = useState(
    site.publicPaths.map((p) => (p.note ? `${p.url} | ${p.note}` : p.url)).join('\n')
  );
  const set = (patch: Partial<B2bSite>) => setDraft((d) => ({ ...d, ...patch }));

  const parsePaths = (): B2bSite['publicPaths'] =>
    pathsText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [url, ...rest] = line.split('|');
        return { url: url.trim(), note: rest.join('|').trim() || undefined };
      });

  const valid =
    draft.name.trim() !== '' &&
    /^https?:\/\/.+/.test(draft.homepage.trim());

  return (
    <div className="border border-blue-100 bg-blue-50/40 rounded-lg p-3 flex flex-col gap-2 min-w-0" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 flex-wrap min-w-0">
        <input
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="站点名称"
          className="flex-1 min-w-40 text-xs p-1.5 rounded border border-slate-200 focus:outline-none focus:border-blue-400"
        />
        <select
          value={draft.type}
          onChange={(e) => set({ type: e.target.value as B2bSite['type'] })}
          className="text-xs px-2 py-1.5 rounded border border-slate-200 shrink-0"
        >
          {Object.entries(B2B_SOURCE_TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <select
          value={draft.loginPolicy}
          onChange={(e) => set({ loginPolicy: e.target.value as B2bLoginPolicy })}
          className="text-xs px-2 py-1.5 rounded border border-slate-200 shrink-0"
          title="登录策略：引擎遇登录墙时按此路由"
        >
          <option value="none">免登录</option>
          <option value="optional">部分免登</option>
          <option value="required">需登录</option>
        </select>
      </div>
      <input
        value={draft.homepage}
        onChange={(e) => set({ homepage: e.target.value })}
        placeholder="https://站点主页地址"
        className="w-full text-xs p-1.5 rounded border border-slate-200 focus:outline-none focus:border-blue-400"
      />
      <label className="flex flex-col gap-1 text-[11px] text-slate-500">
        免登录公共页（每行一条：URL | 说明；登录墙命中后引擎按序尝试，≤10 条）
        <textarea
          value={pathsText}
          onChange={(e) => setPathsText(e.target.value)}
          rows={3}
          placeholder={'https://example.com/search?wd=关键词 | 搜索结果页\nhttps://example.com/hot | 热榜'}
          className="text-xs p-1.5 rounded border border-slate-200 font-mono focus:outline-none focus:border-blue-400"
        />
      </label>
      <input
        value={draft.notes ?? ''}
        onChange={(e) => set({ notes: e.target.value })}
        placeholder="备注：这个站怎么看（可选）"
        className="w-full text-xs p-1.5 rounded border border-slate-200 focus:outline-none focus:border-blue-400"
      />
      <div className="flex items-center gap-2">
        <button
          onClick={() => void onSave({ ...draft, publicPaths: parsePaths() })}
          disabled={!valid}
          className="flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-40"
        >
          <Save size={12} /> 保存
        </button>
        <button onClick={onCancel} className="px-3 py-1.5 rounded border border-slate-200 text-slate-500 text-xs">取消</button>
      </div>
    </div>
  );
}
