import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, Notification } from 'electron';
import fsp from 'node:fs/promises';
import type {
  LLMRequest,
  OpenFileOptions,
  SaveFileOptions,
  CommentLeadStage,
} from './shared/contract';
import { store } from './services/store';
import {
  secureGet,
  secureSet,
  secureRemove,
  secureRead,
} from './services/secure-store';
import { SECURE_KEY } from './shared/secure-keys';
import { chat } from './services/llm';
import { ocrIsAvailable, ocrRecognize } from './services/ocr';
import {
  scheduleList,
  scheduleGet,
  scheduleAdd,
  scheduleUpdate,
  scheduleRemove,
  scheduleClear,
  planList,
  planUpdate,
  opsPlanGet,
  opsPlanSave,
  opsPlanClear,
  ticketLogList,
  ticketLogAdd,
  ticketLogClear,
  getDb,
  getDbPath,
  leadList,
  leadGet,
  leadUpsert,
  leadBatchInsert,
  leadUpdate,
  leadReviewQuality,
  leadRemove,
  leadDupeList,
  leadDupeResolve,
  mergeLeadPair,
  undoMerge,
  leadDedupGate,
  candidateFromLeadInsert,
  leadClear,
  leadCount,
  leadConvertToContract,
  ticketList,
  ticketGet,
  ticketInsert,
  ticketUpdate,
  ticketRemove,
  ticketClear,
  ticketCount,
  ticketAdvance,
  publishRecordList,
  publishRecordStart,
  publishRecordAdvance,
  publishRecordRemoveByItem,
  publishRecordClear,
  contractList,
  contractGet,
  contractInsert,
  contractUpdate,
  contractAdvance,
  contractRemove,
  contractClear,
  contractCount,
  commentLeadList,
  commentLeadGet,
  commentLeadUpsertBatch,
  commentLeadAdvance,
  commentLeadLinkLead,
  commentLeadImportAtomic,
  commentLeadRemove,
  commentLeadStats,
  followupInsert,
  followupListByLead,
  followupListDue,
  followupComplete,
  followupRemove,
  b2bResetWorkflow,
  maybeRunScheduledBackups,
} from './services/sqlite';
import { evidenceAttach, evidenceList, evidenceRemove } from './services/mining/evidence';
import * as miningService from './services/mining';
import * as channelService from './services/publish';
import { generateCoverImage } from './services/cover-image';
import { openInAppBrowser, setBrowserParent } from './services/inapp-browser';
import { setContainerHost, setEmbeddedBounds } from './services/publish/browser/container';
import { registerBrowserControlIpc } from './services/browser-control';
import * as b2bService from './services/b2b';
import * as b2bV3 from './services/b2b-v3';
import { lifecyclePreview, purgeExpired, type LifecyclePreview } from './services/db/lifecycle';
import { auditQuery } from './services/db/audit';
import { listBackups } from './services/db/backup';
import { restoreBackupFile } from './services/db/restore';
import { setCruiseEventSender } from './services/b2b/cruise-engine';

// ── 证书容错：仅放行已知平台域名，不全局放行 ──
const CERT_ALLOW_DOMAINS = [
  'mp.weixin.qq.com',
  'channels.weixin.qq.com',
  'creator.douyin.com',
  'creator.kuaishou.com',
  'cp.kuaishou.com',
  'creator.xiaohongshu.com',
];
app.on('certificate-error', (_e: any, _webContents: any, url: string, _error: any, _certificate: any, callback: any) => {
  try {
    const host = new URL(url).hostname;
    if (CERT_ALLOW_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
      callback(true);
      return;
    }
  } catch { /* invalid url, fall through */ }
  callback(false);
});

const isDev = process.env.NODE_ENV === 'development';
const DEV_URL = 'http://127.0.0.1:5199';

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  const win = new BrowserWindow({
    title: '智客 DTC',
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#F8FAFC',
    show: false,
    titleBarStyle: 'hiddenInset',
    titleBarOverlay: false,
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 获客执行台内嵌浏览器：<webview> 加载第三方页（无 preload / 无 Node 桥接）
      webviewTag: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  if (isDev) {
    void win.loadURL(DEV_URL);
    win.webContents.openDevTools({ mode: 'detach' });
    win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain) console.error('[electron] 加载失败:', code, desc, url);
    });
  } else {
    void win.loadFile(path.join(__dirname, '../../frontend-dist/index.html'));
  }

  // 外链统一交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow = win;
  // 内置浏览器窗口以主窗为父窗口
  setBrowserParent(() => mainWindow);
  // 内嵌执行现场（挖掘/互动自动化）挂载到主窗口
  setContainerHost(() => mainWindow);
  return win;
}

/**
 * 生命周期到期提示（T-07-005，ADR-0016）：启动后若有到期数据 → 原生对话框列明细，
 * 用户确认「立即清理」才执行 purgeExpired；「暂不清理」跳过本轮，下次启动再提示。
 */
async function promptLifecyclePurge(win: BrowserWindow | null): Promise<void> {
  try {
    const preview: LifecyclePreview = lifecyclePreview();
    if (preview.totalRows === 0 && preview.totalFiles === 0) return;

    const c = preview.counts;
    const lines = [
      c.rawLogs ? `· 原始浏览日志 ${c.rawLogs} 条（>180 天）` : '',
      c.digests ? `· Digest 派生摘要 ${c.digests} 条（>90 天，可重算）` : '',
      c.sessions ? `· 浏览会话 ${c.sessions} 条 + 检查点 ${c.checkpoints} 条（>30 天）` : '',
      c.evidenceRows ? `· 评论证据记录 ${c.evidenceRows} 条（>180 天）` : '',
      c.evidenceFiles ? `· 证据/截图文件 ${c.evidenceFiles} 个（>180 天）` : '',
      c.audit ? `· 审计日志 ${c.audit} 条（>180 天）` : '',
    ].filter(Boolean);

    const { response } = await dialog.showMessageBox(win!, {
      type: 'question',
      title: '数据生命周期清理',
      message: `有 ${preview.totalRows} 条记录与 ${preview.totalFiles} 个文件已过保留期，是否立即清理？`,
      detail:
        (lines.length ? `${lines.join('\n')}\n\n` : '') +
        '清理后 Digest 等派生数据可在原始数据保留期内重新生成；线索及业务证据引用不受影响。',
      buttons: ['立即清理', '暂不清理'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      const result = purgeExpired();
      try { win?.webContents.send('lifecycle:purged', result); } catch { /* 主窗销毁中 */ }
    }
  } catch {
    /* 提示/清理失败不阻塞启动，下轮再提示 */
  }
}

app.whenReady().then(() => {
  // 迁移 fail-closed（T-07-004，ADR-0015）：结构迁移失败 → 弹窗报错 + 退出，
  // 禁止半迁移状态继续写库；备份文件位于 userData/backups/（pre-migrate 档可恢复）
  try {
    getDb();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    try {
      dialog.showMessageBoxSync({
        type: 'error',
        title: '数据库迁移失败',
        message: '本地数据库结构升级失败，应用无法安全启动。',
        detail: `${msg}\n\n恢复方法：用 userData/backups/ 下最新的 pre-migrate 备份通过「恢复备份」入口还原，或联系支持。`,
        buttons: ['退出'],
      });
    } catch { /* 无头环境下忽略弹窗 */
    }
    app.exit(1);
    return;
  }

  // 代理容错：系统代理配置了但代理软件未运行 → 浏览相关会话降级直连（防 ERR_PROXY_CONNECTION_FAILED 白屏）
  void (async () => {
    const { applyProxyFallback } = await import('./services/proxy-fallback');
    for (const p of [session.defaultSession, session.fromPartition('persist:embed-browser')]) {
      const r = await applyProxyFallback(p);
      if (r === 'direct') console.log('[proxy] 系统代理不可达，已降级直连');
    }
  })();

  // OP-26 账号登录态定时巡检：Cookie 消失自动降级 expired + 系统通知
  channelService.onSessionAlert((title, body) => {
    try {
      new Notification({ title, body }).show();
    } catch {}
  });
  channelService.startSessionMonitor();

  // macOS 保留原生最小化/最大化快捷键，去掉冗余菜单项
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ])
  );

  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void store.flush();
  // 清理所有 BrowserView 登录窗口（session 仍保留在磁盘）
  channelService.listOpenLoginWindows().forEach((w: { accountId: string }) => {
    try { channelService.closeLoginWindow(w.accountId); } catch {}
  });
});

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

const controllers = new Map<string, AbortController>();

function registerIpc() {
  /* 系统级消息通知（工单提醒等） */
  ipcMain.handle('notify:push', (_e, options: { title: string; body: string }) => {
    if (!Notification.isSupported()) return false;
    new Notification({ title: options?.title ?? '智客 DTC', body: options?.body ?? '' }).show();
    return true;
  });

  ipcMain.handle('app:info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    userDataPath: app.getPath('userData'),
    isPackaged: app.isPackaged,
  }));

  ipcMain.handle('store:get', (_e, key: string) => store.get(key));
  ipcMain.handle('store:set', (_e, key: string, value: unknown) =>
    store.set(key, value)
  );
  ipcMain.handle('store:remove', (_e, key: string) => store.remove(key));
  ipcMain.handle('store:keys', () => store.keys());
  ipcMain.handle('store:clear', () => store.clear());

  /* ---------- 敏感配置（safeStorage 加密，明文不回传渲染层） ---------- */

  ipcMain.handle('secure:get', (_e, key: string) => secureGet(key));
  ipcMain.handle('secure:set', (_e, key: string, value: string) => secureSet(key, value ?? ''));
  ipcMain.handle('secure:remove', (_e, key: string) => secureRemove(key));

  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false);

  ipcMain.handle('dialog:openFile', async (_e, options: OpenFileOptions = {}) => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (!win) return [];
    const res = await dialog.showOpenDialog(win, {
      title: options.title,
      filters: options.filters,
      properties: options.properties ?? ['openFile'],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('dialog:saveFile', async (_e, options: SaveFileOptions = {}) => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (!win) return null;
    const res = await dialog.showSaveDialog(win, {
      title: options.title,
      defaultPath: options.defaultPath,
      filters: options.filters,
    });
    return res.canceled ? null : res.filePath;
  });

  ipcMain.handle('fs:readText', async (_e, p: string) => fsp.readFile(p, 'utf-8'));
  ipcMain.handle('fs:writeText', async (_e, p: string, content: string) =>
    fsp.writeFile(p, content, 'utf-8')
  );
  // 保存裁剪后的封面图到 userData/cover 目录，返回本地路径
  ipcMain.handle('fs:saveCoverImage', async (_e, base64: string) => {
    const dir = path.join(app.getPath('userData'), 'cover');
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, `cover-${Date.now()}.jpg`);
    await fsp.writeFile(file, Buffer.from(base64, 'base64'));
    return file;
  });
  // 读取本地图片转 base64（渲染进程加载本地图片用，绕过 file:// 安全限制）
  ipcMain.handle('fs:readImageBase64', async (_e, imagePath: string) => {
    const buf = await fsp.readFile(imagePath);
    return buf.toString('base64');
  });

  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (url.startsWith('http')) await shell.openExternal(url);
  });
  ipcMain.handle('shell:showItemInFolder', (_e, p: string) => shell.showItemInFolder(p));

  ipcMain.handle('llm:chat', async (_e, request: LLMRequest) => {
    const signalId = request.signalId ?? `req_${Date.now()}`;
    const controller = new AbortController();
    controllers.set(signalId, controller);
    try {
      // API Key 只存在主进程加密区；request.apiKey 为遗留字段，一律忽略
      const apiKey = await secureRead(SECURE_KEY.aiApiKey);
      return await chat({ ...request, apiKey }, controller.signal);
    } finally {
      controllers.delete(signalId);
    }
  });

  ipcMain.handle('llm:abort', (_e, signalId: string) => {
    controllers.get(signalId)?.abort();
    controllers.delete(signalId);
  });

  ipcMain.handle('ocr:isAvailable', () => ocrIsAvailable());
  ipcMain.handle('ocr:recognize', (_e, base64: string) => ocrRecognize(base64));

  /* ---------- Ops 线上运营 ---------- */

  ipcMain.handle('ops:scheduleList', (_e, query) => scheduleList(query ?? {}));
  ipcMain.handle('ops:scheduleGet', (_e, id: string) => scheduleGet(id));
  ipcMain.handle('ops:scheduleAdd', (_e, item) => {
    const id = scheduleAdd(item as Parameters<typeof scheduleAdd>[0]);
    return { id };
  });
  ipcMain.handle('ops:scheduleUpdate', (_e, id: string, patch) => {
    scheduleUpdate(id, patch);
  });
  ipcMain.handle('ops:scheduleRemove', (_e, id: string) => scheduleRemove(id));
  ipcMain.handle('ops:scheduleClear', () => scheduleClear());

  ipcMain.handle('ops:planList', () => planList());
  ipcMain.handle('ops:planUpdate', (_e, platform: string, patch) => {
    const row = planList().find((r) => r.platform === platform);
    const current = row ?? { weeklyTarget: 2, directions: [] as string[] };
    const weeklyTarget = (patch as Record<string, unknown>)?.weeklyTarget as number ?? current.weeklyTarget;
    const directions = (patch as Record<string, unknown>)?.directions as string[] ?? current.directions;
    planUpdate(platform, weeklyTarget, directions);
  });

  ipcMain.handle('ops:opsPlanGet', (_e, weekStart: string) => {
    const row = opsPlanGet(weekStart);
    if (!row) return null;
    return {
      weekStart: row.weekStart,
      theme: row.theme,
      themeDescription: row.themeDescription,
      platformPlans: JSON.parse(row.platformPlans),
      generatedAt: row.generatedAt,
      basedOnReview: !!row.basedOnReview,
    };
  });
  ipcMain.handle('ops:opsPlanSave', (_e, plan) => {
    opsPlanSave({
      weekStart: plan.weekStart,
      theme: plan.theme,
      themeDescription: plan.themeDescription ?? '',
      platformPlans: JSON.stringify(plan.platformPlans),
      generatedAt: plan.generatedAt,
      basedOnReview: plan.basedOnReview ? 1 : 0,
    });
  });
  ipcMain.handle('ops:opsPlanClear', () => {
    opsPlanClear();
  });

  ipcMain.handle('ops:ticketLogList', (_e, limit?: number) => ticketLogList(limit));
  ipcMain.handle('ops:ticketLogAdd', (_e, title: string, platform: string) => {
    const at = new Date().toISOString();
    const id = `tkt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    ticketLogAdd(id, title, platform, at);
  });
  ipcMain.handle('ops:ticketLogClear', () => ticketLogClear());

  ipcMain.handle('ops:dbPath', () => getDbPath());

  /* ---------- Leads 线索 ---------- */

  ipcMain.handle('lead:list', (_e, query) => leadList(query ?? {}));
  ipcMain.handle('lead:get', (_e, id: string) => leadGet(id));
  ipcMain.handle('lead:upsert', (_e, item) => {
    const row = item as Parameters<typeof leadUpsert>[0];
    // 已存在的 id = 更新路径，不走去重网关；新建先过 FR-E9 网关
    if (leadGet(row.id)) return { id: leadUpsert(row) };
    const gate = leadDedupGate({ row, candidate: candidateFromLeadInsert(row) });
    if (gate.action === 'insert') return { id: gate.leadId! };
    if (gate.action === 'queued') {
      return { id: '', queued: true, dupeId: gate.dupeId, masterId: gate.masterId, match: gate.match };
    }
    return { id: gate.masterId!, autoMerged: true, masterId: gate.masterId, dupeId: gate.dupeId, match: gate.match };
  });
  ipcMain.handle('lead:batchInsert', (_e, items) =>
    leadBatchInsert(items as Parameters<typeof leadBatchInsert>[0])
  );
  ipcMain.handle('lead:dupeList', (_e, query) => leadDupeList(query ?? {}));
  ipcMain.handle('lead:dupeResolve', (_e, id: string, action: 'merge' | 'dismiss') => leadDupeResolve(id, action));
  ipcMain.handle('lead:merge', (_e, masterId: string, slaveId: string, opts) =>
    mergeLeadPair(masterId, slaveId, opts ?? {})
  );
  ipcMain.handle('lead:undoMerge', (_e, mergeId: string) => undoMerge(mergeId));
  ipcMain.handle('lead:update', (_e, id: string, patch) => leadUpdate(id, patch));
  ipcMain.handle('lead:reviewQuality', (_e, id: string, review) => leadReviewQuality(id, review));
  ipcMain.handle('lead:remove', (_e, id: string) => leadRemove(id));
  ipcMain.handle('lead:convertToContract',
    (_e, leadId: string, opts?: { amount?: number; items?: string[] }) =>
      leadConvertToContract({ leadId, ...opts }));
  ipcMain.handle('lead:clear', () => leadClear());
  ipcMain.handle('lead:count', () => leadCount());

  /* ---------- Tickets 工单 ---------- */

  ipcMain.handle('ticket:list', (_e, query) => ticketList(query ?? {}));
  ipcMain.handle('ticket:get', (_e, id: string) => ticketGet(id));
  ipcMain.handle('ticket:insert', (_e, item) => ({
    id: ticketInsert(item as Parameters<typeof ticketInsert>[0]),
  }));
  ipcMain.handle('ticket:update', (_e, id: string, patch) =>
    ticketUpdate(id, patch as Parameters<typeof ticketUpdate>[1])
  );
  ipcMain.handle('ticket:remove', (_e, id: string) => ticketRemove(id));
  ipcMain.handle(
    'ticket:advance',
    (_e, id: string, newStatus: Parameters<typeof ticketAdvance>[1], operator?: string, notes?: string, extraPatch?: Parameters<typeof ticketAdvance>[4]) =>
      ticketAdvance(id, newStatus, operator, notes, extraPatch)
  );
  ipcMain.handle('ticket:clear', () => ticketClear());
  ipcMain.handle('ticket:count', () => ticketCount());

  /* ---------- Contracts 合同 ---------- */

  ipcMain.handle('contract:list', (_e, query) => contractList(query ?? {}));
  ipcMain.handle('contract:get', (_e, id: string) => contractGet(id));
  ipcMain.handle('contract:insert', (_e, item) => ({
    id: contractInsert(item as Parameters<typeof contractInsert>[0]),
  }));
  ipcMain.handle('contract:update', (_e, id: string, patch) =>
    contractUpdate(id, patch as Parameters<typeof contractUpdate>[1])
  );
  ipcMain.handle('contract:advance',
    (_e, id: string, toStatus?: Parameters<typeof contractAdvance>[1], operator?: string) =>
      contractAdvance(id, toStatus, operator)
  );
  ipcMain.handle('contract:remove', (_e, id: string) => contractRemove(id));
  ipcMain.handle('contract:clear', () => contractClear());
  ipcMain.handle('contract:count', () => contractCount());

  /* ---------- Browser 内置浏览器 ---------- */

  ipcMain.handle('browser:open', (_e, url: string, title?: string) => {
    openInAppBrowser(url, title);
  });

  /* ---------- EmbedHost 内嵌执行现场（获客挖掘/互动，不弹窗） ---------- */

  // 渲染层上报执行现场面板区域；宽/高为 0 = 面板被关闭（解除挂载并中止等待）
  ipcMain.handle('embed-host:bounds', (_e, rect: { x: number; y: number; width: number; height: number }) => {
    setEmbeddedBounds(rect);
  });

  /* ---------- BrowserCtl 浏览器控制标准接口（内容获取 / 操作 / 巡视） ---------- */

  registerBrowserControlIpc();

  /* ---------- IPC 错误处理助手（数据型/结果型通道统一收口） ---------- */

  /** 日志脱敏：平台错误里可能带 URL 与 query，避免 secret / token 落进主进程日志 */
  const redact = (text: string): string =>
    text.replace(/([^&=?\s]*(?:secret|token|key|password|pwd)[^&=?\s]*=)([^&\s]+)/gi, '$1***');

  /** 统一错误文本提取：unknown 收窄，不用 as any */
  const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

  /**
   * 结果型通道（契约返回体本身带 ok / message）：异常兜底为 { ok:false, message }。
   */
  const safe = (fn: (...args: any[]) => any) => async (...args: any[]) => {
    try { return await fn(...args); }
    catch (e) {
      console.error('[IPC channel]', redact(errMsg(e)));
      return { ok: false, message: errMsg(e) };
    }
  };

  /**
   * 数据型通道（契约返回数组 / 实体，没有 ok 字段）：异常必须抛出由渲染层 catch。
   * 若在此兜底成 { ok:false }，渲染层会把错误对象当实体塞进 store，
   * 后续 accounts.filter(...) 会直接崩溃（契约被破坏）。
   */
  const guard = (fn: (...args: any[]) => any) => async (...args: any[]) => {
    try { return await fn(...args); }
    catch (e) {
      console.error('[IPC channel]', redact(errMsg(e)));
      throw e;
    }
  };

  /* ---------- B端企业获客流水线（智能获客 3.0：画像→采集→清洗→信号→评分→入表） ---------- */

  ipcMain.handle('b2b:icpGet', guard(() => b2bService.b2bIcpGetProfile()));
  ipcMain.handle('b2b:icpSave', guard((_e: any, profile: any) => b2bService.b2bIcpSave(profile)));
  ipcMain.handle('b2b:sourceList', guard(() => b2bService.b2bSourceListAll()));
  ipcMain.handle('b2b:sourceSave', guard((_e: any, source: any) => b2bService.b2bSourceSave(source)));
  ipcMain.handle('b2b:sourceRemove', guard((_e: any, id: string) => b2bService.b2bSourceRemoveById(id)));
  ipcMain.handle('b2b:sourceEnsureDefaults', guard(() => b2bService.b2bSourceEnsureDefaults()));
  ipcMain.handle('b2b:collect', guard(() =>
    b2bService.b2bCollect((p) => {
      try { mainWindow?.webContents.send('b2b:progress', p); } catch {}
    })
  ));
  // ④ 自动巡航：对人工调整后的当前页执行（进度仍走 b2b:progress，轮次语义）
  ipcMain.handle('b2b:cruise', guard((_e: any, input: any) =>
    b2bService.b2bCruise(input, (p) => {
      try { mainWindow?.webContents.send('b2b:progress', p); } catch {}
    })
  ));
  // ④ 人盯盘单步：对当前页一次「轨迹→快照→AI 整理→入库」，用户翻页后可再点
  ipcMain.handle('b2b:cruiseHumanStep', guard((_e: any, input: any) =>
    b2bService.b2bCruiseHumanStep(input, (p) => {
      try { mainWindow?.webContents.send('b2b:progress', p); } catch {}
    })
  ));
  // ④ 巡航中止：轮次/页面边界即时生效
  ipcMain.handle('b2b:cruiseStop', guard(() => b2bService.b2bCruiseStop()));
  ipcMain.handle('b2b:companyList', guard((_e: any, query: any) => b2bService.b2bCompanyListFiltered(query)));
  ipcMain.handle('b2b:companyIgnore', guard((_e: any, id: string) => b2bService.b2bCompanyIgnore(id)));
  ipcMain.handle('b2b:pushToCrm', guard((_e: any, minScore: number) => b2bService.b2bPushToCrm(minScore)));
  ipcMain.handle('b2b:pushOne', guard((_e: any, id: string) => b2bService.b2bPushOne(id)));
  ipcMain.handle('b2b:resetWorkflow', guard(() => b2bResetWorkflow()));

  /* ---------- B2B V3：网站池 / 浏览日志 / 巡航会话（WP-01 骨架，WP-02/03/08 逐个实装） ---------- */
  ipcMain.handle('b2b:sites.list', guard(() => b2bV3.sitesList()));
  ipcMain.handle('b2b:sites.upsert', guard((_e: any, site: any) => b2bV3.sitesUpsert(site)));
  ipcMain.handle('b2b:sites.remove', guard((_e: any, id: string) => b2bV3.sitesRemove(id)));
  ipcMain.handle('b2b:sites.toggle', guard((_e: any, id: string, enabled: boolean) => b2bV3.sitesToggle(id, enabled)));
  ipcMain.handle('b2b:sites.ensureDefaults', guard(() => b2bV3.sitesEnsureDefaults()));
  ipcMain.handle('b2b:blog.list', guard((_e: any, query: any) => b2bV3.blogList(query)));
  ipcMain.handle('b2b:blog.detail', guard((_e: any, id: string) => b2bV3.blogDetail(id)));
  ipcMain.handle('b2b:blog.export', guard((_e: any, opts: any) => b2bV3.blogExport(opts)));
  ipcMain.handle('b2b:blog.purge', guard((_e: any, days: number) => b2bV3.blogPurge(days)));
  ipcMain.handle('b2b:blog.stats', guard((_e: any, query: any) => b2bV3.blogStats(query)));
  ipcMain.handle('b2b:blog.feedback', guard((_e: any, id: string, fb: any) => b2bV3.blogFeedback(id, fb)));
  // digest 单阶段重算（T-07-006，ADR-0017）：派生摘要凭原始 blocks 重建，同 id UPSERT
  ipcMain.handle('b2b:digestRecompute', guard((_e: any, digestId: string, ai: any) => b2bV3.digestRecompute(digestId, ai)));
  ipcMain.handle('b2b:session.start', guard((_e: any, input: any) => b2bV3.sessionStart(input)));
  ipcMain.handle('b2b:session.pause', guard(() => b2bV3.sessionPause()));
  ipcMain.handle('b2b:session.resume', guard(() => b2bV3.sessionResume()));
  ipcMain.handle('b2b:session.stop', guard(() => b2bV3.sessionStop()));
  ipcMain.handle('b2b:session.status', guard(() => b2bV3.sessionStatus()));
  ipcMain.handle('b2b:session.loginStates', guard(() => b2bV3.sessionLoginStates()));
  // 恢复决策（T-F4-005，ADR-0014）：恢复是用户显式决策——决策卡三选项，引擎永不静默续跑
  ipcMain.handle('b2b:cruiseRecoveryList', guard(() => b2bV3.recoveryList()));
  ipcMain.handle('b2b:cruiseRecover', guard((_e: any, mode: string, webContentsId?: number) =>
    b2bV3.recoveryDecide(mode as never, webContentsId)
  ));

  // V3 巡航事件通道（T-08-065）：引擎 → 渲染层 b2b:cruise-event
  setCruiseEventSender((ev) => {
    try { mainWindow?.webContents.send('b2b:cruise-event', ev); } catch { /* 主窗销毁中 */ }
  });

  // 数据生命周期（T-07-005，ADR-0016）：到期清理前提示 → 用户确认后执行
  // （取代旧「启动静默清理 30 天浏览日志」，保留期按决议：原始 180/派生 90/会话 30/审计 180）
  ipcMain.handle('app:lifecyclePreview', guard(() => lifecyclePreview()));
  ipcMain.handle('app:lifecyclePurge', guard(() => purgeExpired()));
  ipcMain.handle('app:auditQuery', guard((_e, q) => auditQuery(q ?? {})));
  ipcMain.handle('app:backupList', guard(() => listBackups()));
  ipcMain.handle('app:restoreBackup', guard(async (_e: any, backupFile: string) => {
    // 影响确认卡（ADR-0019 §3.3）：恢复动作不可逆性高，原生 dialog 二次确认
    const choice = dialog.showMessageBoxSync(mainWindow!, {
      type: 'warning',
      buttons: ['取消', '确认恢复'],
      defaultId: 0,
      cancelId: 0,
      title: '确认从备份恢复',
      message: `将从备份档恢复数据库：${backupFile.split(/[\\/]/).pop()}`,
      detail:
        '当前数据库将改名 .broken 留证（可用于回退）；\n' +
        '恢复以该备份档生成时刻为准，其后的新增数据不会找回；\n' +
        '恢复前请确保巡航与采集任务已停止。',
    });
    if (choice !== 1) return { cancelled: true };
    const result = await restoreBackupFile(backupFile);
    return { cancelled: false, ...result };
  }));
  void promptLifecyclePurge(mainWindow);

  // 备份调度（T-07-003，ADR-0019）：启动时检查每日/每周档位是否到期，失败不阻塞启动
  maybeRunScheduledBackups().catch(() => undefined);
  setInterval(() => {
    maybeRunScheduledBackups().catch(() => undefined);
  }, 24 * 3600 * 1000).unref?.();

  /* ---------- Channel 渠道集成 ---------- */

  ipcMain.handle('channel:describeAll', guard(() => channelService.describeAll()));
  ipcMain.handle('channel:accountList', guard(() => channelService.listAccounts()));
  ipcMain.handle('channel:accountSave', guard((_e: any, input: any) => channelService.saveAccount(input)));
  ipcMain.handle('channel:accountRemove', guard((_e: any, id: string) => channelService.removeAccount(id)));
  ipcMain.handle('channel:testConnection', safe((_e: any, id: string) => channelService.testConnection(id)));
  ipcMain.handle('channel:testLogin', safe((_e: any, id: string) => channelService.testLogin(id)));
  // OP-26 会话监控 / 维护：Cookie 快照（无窗口）、隐形深度探测、清理会话数据
  ipcMain.handle('channel:sessionSnapshot', safe((_e: any, id: string) => channelService.getSessionSnapshot(id)));
  ipcMain.handle('channel:sessionProbe', safe((_e: any, id: string) => channelService.probeLogin(id)));
  ipcMain.handle('channel:sessionClear', safe((_e: any, id: string) => channelService.clearAccountSession(id)));
  // OP-24 渠道发布脚本：幂等登录 + 仿人工填充 / 触发发送（平台安全确认由人完成）
  ipcMain.handle('channel:browserPublishFill', safe((_e: any, id: string, payload: any) => channelService.browserPublishFill(id, payload)));
  ipcMain.handle('channel:browserPublishSend', safe((_e: any, id: string) => channelService.browserPublishSend(id)));
  ipcMain.handle('channel:publish', safe((_e: any, id: string, payload: any) => channelService.publish(id, payload)));
  ipcMain.handle('channel:openLoginWindow', safe((_e: any, id: string) => channelService.openLoginWindow(id)));
  ipcMain.handle('channel:closeLoginWindow', safe((_e: any, id: string) => channelService.closeLoginWindow(id)));
  ipcMain.handle('channel:checkLoginStatus', guard((_e: any, id: string) => channelService.checkLoginStatus(id)));
  ipcMain.handle('channel:listOpenLoginWindows', guard(() => channelService.listOpenLoginWindows()));

  /* ---------- 发布记录（publish_records 真值表） ---------- */
  // 按公共约束§二分流：列表（数组）/ 登记（{id}）/ 推进（实体）均走 guard 抛出，
  // 渲染层 catch 后 Toast，禁止把错误对象当实体写入 store
  ipcMain.handle('channel:publishRecordList', guard((_e: any, itemId?: string) => publishRecordList(itemId)));
  ipcMain.handle('channel:publishRecordClear', guard(() => publishRecordClear()));
  ipcMain.handle('channel:publishRecordStart', guard((_e: any, input: any) => publishRecordStart(input)));
  ipcMain.handle('channel:publishRecordAdvance', guard((_e: any, id: string, patch: any) => publishRecordAdvance(id, patch)));
  ipcMain.handle('channel:publishRecordRemoveByItem', guard((_e: any, scheduleItemId: string) => publishRecordRemoveByItem(scheduleItemId)));

  /* ---------- 封面图（OP-30 文章投放配图：文生图 → 落盘 → 随投放载荷进编辑器） ---------- */
  ipcMain.handle('cover:generate', safe((_e: any, title: string, platformLabel: string) => generateCoverImage(title, platformLabel)));

  /* ---------- 评论线索（获客专题 v0.4，全部数据型走 guard） ---------- */
  ipcMain.handle('commentLead:list', guard((_e: any, query?: any) => commentLeadList(query ?? {})));
  ipcMain.handle('commentLead:get', guard((_e: any, id: string) => commentLeadGet(id)));
  ipcMain.handle('commentLead:upsert', guard((_e: any, items: any) => commentLeadUpsertBatch(items)));
  ipcMain.handle('commentLead:advance', guard((_e: any, id: string, toStage: string, logEntry?: any) =>
    commentLeadAdvance(id, toStage as CommentLeadStage, logEntry)
  ));
  ipcMain.handle('commentLead:linkLead', guard((_e: any, id: string, leadId: string) =>
    commentLeadLinkLead(id, leadId)
  ));
  ipcMain.handle('commentLead:importAsLead', guard(
    (_e: any, commentLeadId: string, lead: any, logEntry: any) =>
      commentLeadImportAtomic(commentLeadId, lead, logEntry)
  ));
  ipcMain.handle('commentLead:remove', guard((_e: any, id: string) => commentLeadRemove(id)));
  ipcMain.handle('commentLead:stats', guard(() => commentLeadStats()));

  /* ---------- 获客执行域（挖掘引擎 / 建联执行器，A01/A02 节点接线） ---------- */
  ipcMain.handle('mining:getConfig', guard(() => miningService.miningGetConfig()));
  ipcMain.handle('mining:saveConfig', guard((_e: any, config: any) => miningService.miningSaveConfig(config)));
  ipcMain.handle('mining:run', guard((_e: any, input: any) => miningService.miningRun(input)));
  ipcMain.handle('mining:abort', guard(() => miningService.miningAbort()));
  ipcMain.handle('mining:cruiseStatus', guard(() => miningService.miningCruiseStatus()));
  ipcMain.handle('mining:pullShots', guard(() => miningService.pullShots()));
  ipcMain.handle('mining:pendingActions', guard(() => miningService.miningPendingActions()));
  ipcMain.handle('mining:dismissPending', guard((_e: any, id: string, kind: string) =>
    miningService.miningDismissPending(id, kind as 'reply' | 'dm')
  ));
  ipcMain.handle('mining:runEngagement', guard(() => miningService.miningRunEngagement()));
  ipcMain.handle('mining:confirmSend', guard((_e: any, id: string, kind: string, text: string) =>
    miningService.miningConfirmSend(id, kind as 'reply' | 'dm', text)
  ));
  ipcMain.handle('mining:markContacted', guard((_e: any, id: string, contact: string) =>
    miningService.miningMarkContacted(id, contact)
  ));
  ipcMain.handle('mining:captureEvidence', guard((_e: any, leadId: string) =>
    miningService.captureEvidence(leadId)
  ));
  ipcMain.handle('mining:captchaState', guard(() => miningService.getCaptchaState()));
  ipcMain.handle('mining:resolveCaptcha', guard(() => miningService.resolveCaptcha()));
  ipcMain.handle('mining:runSelfTest', guard(() => miningService.runSelfTest()));

  /* ---------- 截图证据 / 跟进（获客执行台 v1.0 · doc5） ---------- */
  ipcMain.handle('commentEvidence:attach', guard(
    (_e: any, leadId: string, base64: string, opts?: any) =>
      evidenceAttach(leadId, base64, opts ?? {})
  ));
  ipcMain.handle('commentEvidence:list', guard((_e: any, leadId: string) => evidenceList(leadId)));
  ipcMain.handle('commentEvidence:remove', guard((_e: any, id: string) => evidenceRemove(id)));

  ipcMain.handle('followup:add', guard((_e: any, input: any) => followupInsert(input)));
  ipcMain.handle('followup:listByLead', guard((_e: any, leadId: string) => followupListByLead(leadId)));
  ipcMain.handle('followup:due', guard(() => followupListDue()));
  ipcMain.handle('followup:complete', guard((_e: any, id: string) => followupComplete(id)));
  ipcMain.handle('followup:remove', guard((_e: any, id: string) => followupRemove(id)));
}
