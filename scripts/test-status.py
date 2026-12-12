#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""测试状态引擎：从 vitest 真实结果构建 L7 叶子 → 逐级倒推到 G。
状态只从真实测试结果读取，不猜、不手填；零覆盖函数作为 none 叶子纳入树，避免假绿。
用法: python3 scripts/test-status.py [--json /tmp/xxx.json]
"""
import json, sys, os, subprocess, re
from collections import defaultdict

ROOT = os.getcwd()
VITEST_CFG = 'client/build/vitest.config.ts'
JSON_PATH = '/tmp/vitest-status.json'

# ---- 1. 真实测试结果 ----
if '--json' in sys.argv:
    JSON_PATH = sys.argv[sys.argv.index('--json')+1]
else:
    with open('/tmp/vitest-run.log','w') as lf:
        subprocess.run(['npx','vitest','run','--config',VITEST_CFG,
                        '--reporter=json','--outputFile='+JSON_PATH],
                       cwd=ROOT, stdout=lf, stderr=lf)
data = json.load(open(JSON_PATH))
assertions = []
# v2 铁律：日志验证类的断言才算「日志绿」，其余只是「返回值绿」（不算 v2 通过）。
# 日志验证类文件：scenario-*.test.ts（场景日志断言）、logger-system.test.ts（日志系统自身）。
LOG_ASSERT_FILES = re.compile(r'^(scenario-.*|logger-system)\.test\.ts$')
for r in data['testResults']:
    f = os.path.basename(r['name'])
    is_log = bool(LOG_ASSERT_FILES.match(f))
    for a in r['assertionResults']:
        assertions.append({'file': f, 'name': a['fullName'], 'status': a['status'], 'log_verified': is_log})

# ---- 2. 断言 → (旅程, 技术面, 模块, 函数) ----
RULES = [
 (r'zhike_analytics|analytics_','J12','mcp','mcp/tools','analytics工具'),
 (r'zhike_export_leads_csv|buildLeadsCsv|csvField|导出域','J12','mcp','mcp/export-csv','export工具'),
 (r'zhike_daily_report|buildDailyReport|collectDailyReportData|localMidnight|localDateKey|日报','J12','mcp','mcp/report','report工具'),
 (r'zhike_stats|zhike_health|zhike_app_info|系统域','J1','mcp','mcp/tools','system工具'),
 (r'工具面数量|所有工具 def|工具名集合|工具数为|独有工具|required 字段|HTTP 独有|域未注入|工具面 42|工具面 45','J1','mcp','tool-parity','工具面守卫'),
 (r'域工具委托|采集域委托|schedule_set|schedule_toggle|run_now|平铺入参|列表工具统一|items','J13','mcp','mcp/tools','调度/契约工具'),
 (r'initialize / tools/list|JSON-RPC|HTTP 层','J1','mcp','mcp/server','http协议'),
 (r'write_comment_leads|update_lead|update_strateg|create_lead|跟进策略|WorkBuddy 分工','J4','mcp','mcp/tools','线索写入工具'),
 (r'create → list 往返|db 冒烟','J4','mcp','mcp/tools','db工具'),
 (r'快照保存|转化判断|subjectRef|verdict|三选一','J3','mcp','mcp/tools','飞轮判断工具'),
 (r'行动任务|done 必须|飞轮联动|经验：|置信度','J8','mcp','mcp/tools','飞轮任务工具'),
 (r'bridgeStatus|browserCommand|连接即信任|桥状态|bridge_ready|命令往返|心跳|连接断开|串行多条|pending','J1','electron','bridge/browser-bridge','bridge'),
 (r'bridge 生命周期|dbPath|PID 复用|自愈重试','J1','mcp','tool-parity','bridge守卫'),
 (r'任务全链|createTask|runTask|saveValidatedRule|saveValidated|暂停|断点续采|estimateTaskSeconds|双触发','J2','electron','collect/engine','runTask'),
 (r'内容去重|dedup_key|0 条记录','J2','electron','collect/engine','去重'),
 (r'翻页上限|maxClicks|maxItems|末页收口|scroll 无 selector','J15','electron','collect/engine','翻页守卫'),
 (r'失败重试|retryTask|自动重试|持续失败','J13','electron','collect/engine','retryTask'),
 (r'全链溯源|zhike_trace|trace','J2','electron','collect/facade','trace'),
 (r'datasetExport|导出落盘|outPath','J12','electron','collect/facade','datasetExport'),
 (r'commentEvidenceDedupeKey|commentLeadGateIntake|幂等键|闸门','J5','electron','comment-lead-gate','commentLeadGateIntake'),
 (r'audit 追踪|recordAudit|append-only|查询过滤|maskPII','J14','electron','db/audit','auditQuery'),
 (r'lifecycle|保留策略|preview|purgeExpired','J14','electron','db/lifecycle','purgeExpired'),
 (r'tickets 状态机|合法流转|非法流转|终态不可推进','J10','electron','db/tickets','ticketAdvance'),
 (r'computeStrategyBackfill','J8','electron','flywheel-backfill','computeStrategyBackfill'),
 (r'parseFollowUpStrategy|updateStrategyStep|stringifyFollowUpStrategy','J8','electron','followup-strategy','parseFollowUpStrategy'),
 (r'leadDedupGate|mergeLeadPair|undoMerge|leadDupeResolve','J6','electron','lead-gate','leadDedupGate'),
 (r'isSafePaginationElement|describePaginationElement|翻页元素|红线|伪协议|互动类','J15','electron','pagination-guard','isSafePaginationElement'),
 (r'validateRule|normalizeRule|ruleDedupKey|必填校验|标准化|limits clamp','J2','electron','rule-contract','validateRule'),
 (r'normalizePhone|normalizeContact|normalizeCompanyName|normalizeRegionName|extractHost|lead-normalize','J6','electron','lead-normalize','normalizeContact'),
 (r'nameSimilarity|L1 信用代码|mergedInto|L3\+L4|全角 \+86|仅 L5|lead-dedup','J6','electron','lead-dedup','leadDedupCheck'),
 (r'ticket-flow|终态不可再推进|允许跳步|不允许回退|Terminated 可从|nextTicketStatuses|不在路径','J10','electron','ticket-flow','canAdvanceTicket'),
 (r'untrusted|闭合标签逃逸|maskPII|redactLog|Bearer','J15','electron','untrusted','untrustedBlock'),
 (r'normalizeSnapshotSample|buildTopSelectors|snapshot-samples','J2','electron','snapshot-samples','normalizeSnapshotSample'),
 (r'makeAuditEntry|retentionCutoff|audit-model','J14','electron','audit-model','makeAuditEntry'),
 (r'parseCron|nextRun|cron','J13','mcp','cron','parseCron'),
 (r'normalizeKeyPart|makeCommentId|dedupeRows|normalizeContentKey|dedupe','J2','electron','dedupe','dedupeRows'),
 (r'scheduler|到期触发|单飞锁|runNow|daily-report 分支','J13','mcp','scheduler','fireSchedule'),
]
FALLBACK = {
 'mcp-http-tools.test.ts':('J1','mcp','mcp/tools','<file>'),'tool-parity.test.ts':('J1','mcp','tool-parity','<file>'),
 'bridge.test.ts':('J1','electron','bridge/browser-bridge','<file>'),'collect-engine.test.ts':('J2','electron','collect/engine','<file>'),
 'comment-lead-gate.test.ts':('J5','electron','comment-lead-gate','<file>'),'db-core.test.ts':('J14','electron','db/core','<file>'),
 'flywheel-backfill.test.ts':('J8','electron','flywheel-backfill','<file>'),'followup-strategy.test.ts':('J8','electron','followup-strategy','<file>'),
 'lead-gate.test.ts':('J6','electron','lead-gate','<file>'),'pagination-guard.test.ts':('J15','electron','pagination-guard','<file>'),
 'rule-contract.test.ts':('J2','electron','rule-contract','<file>'),'shared-logic-boundary.test.ts':('J6','electron','shared','<file>'),
 'snapshot-samples.test.ts':('J2','electron','snapshot-samples','<file>'),'audit-model.test.ts':('J14','electron','audit-model','<file>'),
 'cron.test.ts':('J13','mcp','cron','<file>'),'dedupe.test.ts':('J2','electron','dedupe','<file>'),
 'report.test.ts':('J12','mcp','report','<file>'),'scheduler.test.ts':('J13','mcp','scheduler','<file>'),
}
# 文件名精确映射优先级最高：每个测试文件归属唯一旅程/模块，避免断言被关键词串到别的模块
def _contract_fn(n):
    # n 含 describe 前缀"合同状态机 · contractAdvance"，需按具体 it 语义归类
    if '唯一 id' in n or '批量建档' in n: return 'contractInsert_id'
    if '直接改' in n or '契约' in n: return 'contractUpdate'
    if '列表' in n or '过滤' in n or '计数' in n or '删除' in n: return 'contractList'
    return 'contractAdvance'  # 线性/跳步/回退/终态/Terminated/Foo/不存在/items
def _action_task_fn(n):
    # J7: actionTaskList 的过滤/排序/limit/空库 vs actionTaskUpdate 的状态纪律
    if 'actionTaskList' in n or '新任务' in n or '过滤' in n or 'limit' in n or '空库' in n: return 'actionTaskList'
    return 'actionTaskUpdate'

def _file_logger_fn(n):
    # J14: 文件日志系统本身——按日期命名 / 大小滚动 / 多实例 append
    if '滚动' in n or 'part' in n: return 'fileLogger.rotate'
    if 'append' in n or '多实例' in n: return 'fileLogger.append'
    return 'fileLogger.date'

def _scenario_fn(n):
    # J8: 场景端到端日志验证（完整飞轮路径）
    return 'scenarioFlywheel'

def _logger_sys_fn(n):
    # J14: 日志系统自身能力（开关/并发/幂等/分片/trace）
    if 'SQLite' in n or 'op_id' in n or '索引' in n: return 'logger.sqliteIndex'
    if '跨进程' in n or 'role' in n or '分片' in n: return 'logger.shard'
    if 'traceId' in n or 'trace' in n or 'traceId' in n: return 'logger.trace'
    if 'opId' in n or '幂等' in n or '重放' in n or '自动' in n: return 'logger.idempotent'
    if 'no-op' in n or 'dev-only' in n or 'enabled' in n: return 'logger.devSwitch'
    return 'logger.concurrent'

def _scenario_all_fn(n):
    # v2 全场景日志断言：按真实业务主链归到对应旅程叶子（真实 id 串联，无假锚点）
    if '主链' in n or 'workbuddy 获客全流程' in n: return ('J8','electron','scenario/main-chain','scenarioLog.mainChain')
    if '评论线索治理链' in n: return ('J2','electron','scenario/comment-governance','scenarioLog.commentGov')
    if '线索去重链' in n: return ('J4','electron','scenario/dedup-merge','scenarioLog.dedupMerge')
    if '重复转化' in n or '幂等' in n: return ('J14','electron','scenario/idempotent','scenarioLog.idempotent')
    if '采集状态' in n: return ('J2','mcp','scenario/S1-collect','scenarioLog.collect')
    if '底座' in n: return ('J1','mcp','scenario/S6-platform','scenarioLog.platform')
    return ('J14','electron','scenario/other','scenarioLog.other')

FILE_EXACT = {
 'contracts-db.test.ts':('J11','electron','db/contracts',_contract_fn),
 'action-tasks-db.test.ts':('J7','electron','db/action-tasks',_action_task_fn),
 'file-logger.test.ts':('J14','electron','file-logger',_file_logger_fn),
 'scenario-logs.test.ts':('J8','electron','file-logger',_scenario_fn),
}
def classify(a):
    if a['file'] == 'logger-system.test.ts':
        return 'J14','electron','logger-system',_logger_sys_fn(a['name'])
    if a['file'] == 'scenario-all.test.ts':
        return _scenario_all_fn(a['name'])  # 返回完整四元组
    if a['file'] in FILE_EXACT:
        j,l3,mod,fnf = FILE_EXACT[a['file']]
        return j,l3,mod,fnf(a['name'])
    s = a['name']  # 只用断言名匹配，不用文件名（文件名会串到别的关键词）
    for pat, j, l3, mod, fn in RULES:
        if re.search(pat, s, re.I): return j, l3, mod, fn
    return FALLBACK.get(a['file'], ('J14','electron','unknown','<file>'))
for a in assertions:
    a['journey'], a['l3'], a['module'], a['function'] = classify(a)

# ---- 3. 应测全集（含零覆盖）----
# 每个旅程下应覆盖的 (技术面, 模块, [函数])；函数级叶子。
EXPECTED = {
 'J1':[('electron','bridge/browser-bridge',['bridgeStatus','browserCommand','startBridge','stopBridge','ensureExtensionConnected']),
       ('mcp','mcp/server',['createMcpHttpServer','startClientMcpHttp']),
       ('mcp','tool-parity',['工具面守卫','bridge守卫'])],
 'J2':[('electron','collect/facade',['extStatus','extSnapshot','extTabs','extOpen','extClose','ruleSet','ruleList','extTaskRun','taskStatus','taskList','taskPause','taskRetry','datasetList','buildDatasetCsv','datasetExport','trace']),
       ('electron','collect/engine',['runTask','去重','翻页守卫','retryTask']),
       ('electron','rule-contract',['validateRule']),('electron','dedupe',['dedupeRows']),
       ('electron','snapshot-samples',['normalizeSnapshotSample'])],
 'J3':[('mcp','mcp/tools',['飞轮判断工具']),('skill','SKILL.md',['转化判断口径'])],
 'J4':[('electron','db/leads',['leadList','leadGet','leadBatchInsert','leadUpsert','leadUpdate','leadReviewQuality','leadRemove','leadCount','leadConvertToContract']),
       ('mcp','mcp/tools',['线索写入工具','db工具'])],
 'J5':[('electron','comment-lead-gate',['commentLeadGateIntake']),
       ('electron','db/comment-leads',['commentLeadList','commentLeadUpsertBatch','commentLeadAdvance','commentLeadImportAtomic','commentLeadStats','evidenceInsert','evidenceDedupeHit','evidenceGet','evidenceListByLead','evidenceRemove'])],
 'J6':[('electron','lead-normalize',['normalizePhone','normalizeEmail','normalizeContact','normalizeContactList','normalizeCompanyName','normalizeRegionName','extractHost','normalizeNickname','normalizeCommentKey']),
       ('electron','lead-dedup',['leadDedupCheck']),('electron','lead-gate',['leadDedupGate']),
       ('electron','db/lead-dupes',['leadDupeInsert','leadDupeList','leadDupeSetStatus','mergeLogInsert','mergeLogGetActiveMerge'])],
 'J7':[('electron','db/action-tasks',['actionTaskList','actionTaskUpdate']),
       ('mcp','mcp/tools',['zhike_create_action_task','zhike_list_action_tasks'])],
 'J8':[('electron','flywheel-backfill',['computeStrategyBackfill','backfillStrategyStep']),
       ('electron','followup-strategy',['parseFollowUpStrategy']),('mcp','mcp/tools',['飞轮任务工具']),
       ('electron','file-logger',['scenarioFlywheel'])],
 'J9':[('前端','frontend/lead-management',['LeadManagement','LeadTable','LeadDetailDrawer','CreateLeadModal','FollowUpModal','AppointmentModal','DupeReviewPanel']),
       ('前端','frontend/store',['useLeadsStore'])],
 'J10':[('electron','ticket-flow',['canAdvanceTicket']),('electron','db/tickets',['ticketAdvance','ticketList','ticketInsert','ticketUpdate','ticketCount'])],
 'J11':[('electron','db/contracts',['contractAdvance','contractInsert_id','contractUpdate','contractList','contractCount']),
        ('前端','frontend/ltc-conversion',['LTCManagement','ContractFormModal','ContractDetailDrawer'])],
 'J12':[('mcp','mcp/export-csv',['export工具']),('mcp','mcp/report',['report工具']),
        ('mcp','mcp/tools',['analytics工具'])],
 'J13':[('mcp','cron',['parseCron']),('mcp','scheduler',['fireSchedule']),('mcp','collect/engine',['retryTask'])],
 'J14':[('electron','db/audit',['auditQuery']),('electron','db/lifecycle',['purgeExpired']),('electron','audit-model',['makeAuditEntry']),
        ('electron','db/backup',['listBackups','createBackup','restoreBackupTo']),('electron','db/restore',['restoreBackupFile','restoreImpactSummary']),
        ('electron','db/migrations',['runMigrations','latestVersion']),('electron','db/secure-store',['secureGet','secureSet','secureRemove','secureRead'])],
 'J15':[('electron','pagination-guard',['isSafePaginationElement']),('electron','untrusted',['untrustedBlock'])],
}
JNAMES = {
 'J1':'启动与连通','J2':'采集任务','J3':'转化判断','J4':'写线索+策略','J5':'评论线索质检','J6':'去重与合并',
 'J7':'建行动任务','J8':'用户执行任务','J9':'线索管理Tab','J10':'服务追踪Tab','J11':'LTC转化Tab','J12':'分析与汇报',
 'J13':'调度与后台','J14':'平台底座','J15':'合规与异常'}

# ---- 4. 建树：先建应测全集(none)，再用真实断言覆盖为 green/red ----
def node(): return {'pass':0,'fail':0,'log_pass':0,'cases':[],'children':defaultdict(node)}
tree = node()
def put(j,l3,mod,fn):
    n=tree
    for k in ['L1测试',j,l3,mod,fn]: n=n['children'][k]
    return n
for j,l3mods in EXPECTED.items():
    for l3,mod,fns in l3mods:
        for fn in fns: put(j,l3,mod,fn)  # 建 none 叶子
# 真实断言覆盖
for a in assertions:
    n = put(a['journey'],a['l3'],a['module'],a['function'])
    n['cases'].append(a)
    if a['status']=='passed':
        n['pass']+=1
        if a.get('log_verified'): n['log_pass']+=1  # v2：日志验证通过（真绿）
    else: n['fail']+=1

def status_of(n):
    if not n['children']:
        if n['fail']>0: return 'red'
        if n['pass']>0: return 'green'
        return 'none'
    states=[status_of(c) for c in n['children'].values()]
    if any(s=='red' for s in states): return 'red'
    if all(s=='green' for s in states): return 'green'
    if any(s in ('green','partial') for s in states): return 'partial'
    return 'none'
ICON={'green':'🟢绿','red':'🔴红','none':'⬜未覆盖','partial':'🟡部分'}
def count(n):
    # 叶子：真实断言数（至少 1，未覆盖的 none 叶子也计 1 个应测位）
    p,f,lp=n['pass'],n['fail'],n['log_pass']
    if not n['children']:
        return p,f,max(len(n['cases']),1),lp
    t=0
    for c in n['children'].values():
        cp,cf,ct,clp=count(c); p+=cp; f+=cf; t+=ct; lp+=clp
    return p,f,t,lp

# ---- 5. 报告 ----
out=[]
out.append('# v2 测试状态报告（真实结果 · 从叶子倒推）\n')
out.append('> 由 `scripts/test-status.py` 生成。**状态只从 vitest 真实结果读取**：🟢绿=真实断言通过，🔴红=真实断言失败，🟡部分=部分子层绿，⬜未覆盖=该节点无任何真实断言。\n')
out.append('> 倒推：**父绿 = 自身无失败且所有子节点绿**；任一叶子红父链即红；未覆盖节点拉低父级为部分覆盖。**杜绝假绿**——应测但未测的函数作为⬜叶子纳入。\n')
out.append('> **v2 口径（铁律）**：🟢绿只代表「返回值断言通过」；真正算 v2 通过的是 **🟦日志绿**——来自 `scenario-*.test.ts` / `logger-system.test.ts` 的日志序列断言（traceId 串联、opId 无重复、步骤齐全、无 ERROR）。两者分别统计，详见 §0.1。\n')
p,f,t,lp=count(tree)
out.append(f'\n## 0. 全局：{ICON[status_of(tree)]}（真实通过 {p} / 失败 {f} / 应测叶子 {t} / 🟦日志绿 {lp}）\n')
out.append('| 旅程 | 状态 | 真实通过 | 失败 | 应测叶子 | 🟦日志绿 | 已覆盖函数/应测函数 |\n|---|---|---:|---:|---:|---:|---|\n')
g=tree['children']['L1测试']['children']
for jn in sorted(g):
    jnode=g[jn]
    st=status_of(jnode); pj,fj,tj,ljp=count(jnode)
    total_fn=sum(1 for _,_,fns in EXPECTED[jn] for _ in fns)
    cov=0
    for l3,mod,fns in EXPECTED[jn]:
        for fn in fns:
            nd=tree['children']['L1测试']['children'][jn]['children'].get(l3,node())['children'].get(mod,node())['children'].get(fn)
            if nd and nd['pass']>0: cov+=1
    out.append(f'| {jn} {JNAMES.get(jn,"")} | {ICON[st]} | {pj} | {fj} | {tj} | {ljp} | {cov}/{total_fn} |\n')

# ---- v2：日志绿 vs 返回值绿 分类统计 ----
log_assertions=[a for a in assertions if a.get('log_verified')]
log_pass=sum(1 for a in log_assertions if a['status']=='passed')
log_fail=sum(1 for a in log_assertions if a['status']!='passed')
value_only_pass=sum(1 for a in assertions if a['status']=='passed' and not a.get('log_verified'))
out.append(f'\n## 0.1 v2 双口径：🟦日志绿 vs ⬜返回值绿\n')
out.append('| 口径 | 通过 | 失败 | 说明 |\n|---|---:|---:|---|\n')
out.append(f'| 🟦日志绿（v2 真通过） | {log_pass} | {log_fail} | `scenario-*.test.ts` / `logger-system.test.ts`：日志序列断言 |\n')
out.append(f'| ⬜返回值绿（v2 不算通过） | {value_only_pass} | 0 | 其余断言只验返回值，按铁律 V3 不作为 v2 通过依据 |\n')

out.append('\n## 1. 倒推树（旅程 → 技术面 → 模块 → 函数 → 真实断言数）\n')
def render(n,depth,label,lines):
    st=status_of(n); p,f,t,lp=count(n)
    lines.append(f'{"  "*depth}- **{label}** {ICON[st]} （{p}绿/{f}红/{t}叶/🟦{lp}日志绿）')
    for k,c in sorted(n['children'].items()): render(c,depth+1,k,lines)
lines=[]; render(tree['children']['L1测试'],0,'L1 测试',lines)
out.extend(lines); out.append('\n')

out.append('## 2. 真实断言明细（状态源；🟦=日志验证类）\n')
out.append('| # | 旅程 | 模块 | 函数 | 测试文件 | 真实断言(fullName) | 状态 |\n|---|---|---|---|---|---|---|\n')
for i,a in enumerate(sorted(assertions,key=lambda x:(x['journey'],x['file'],x['name'])),1):
    mark='🟦' if a.get('log_verified') else ('🟢' if a['status']=='passed' else '🔴')
    out.append(f'| {i} | {a["journey"]} | `{a["module"]}` | {a["function"]} | {a["file"]} | {a["name"]} | {mark} |\n')

out.append('\n## 3. 未覆盖靶子（应测函数无任何真实断言）\n')
out.append('| 旅程 | 技术面 | 模块.函数 | 状态 |\n|---|---|---|---|\n')
gapn=0
for jn in sorted(EXPECTED):
    for l3,mod,fns in EXPECTED[jn]:
        for fn in fns:
            nd=tree['children']['L1测试']['children'][jn]['children'].get(l3,node())['children'].get(mod,node())['children'].get(fn)
            if nd and nd['pass']==0 and nd['fail']==0:
                gapn+=1
                out.append(f'| {jn} {JNAMES.get(jn,"")} | {l3} | `{mod}.{fn}` | ⬜ |\n')
out.append(f'\n合计 **{gapn}** 个应测函数无真实断言守护。\n')

with open('docs/v2/测试状态报告.md','w',encoding='utf-8') as fo: fo.write('\n'.join(out))
print(f"状态引擎完成：docs/v2/测试状态报告.md")
print(f"全局 {ICON[status_of(tree)]} | 真实通过 {p} / 失败 {f} / 应测叶子 {t} | 🟦日志绿 {lp}")
print(f"v2 双口径：🟦日志绿 {log_pass}通过/{log_fail}失败 | ⬜返回值绿 {value_only_pass}（不算 v2 通过）")
for jn in sorted(g):
    print(f"  {jn} {JNAMES[jn]}: {ICON[status_of(g[jn])]} ({count(g[jn])[0]}绿/{count(g[jn])[1]}红/🟦{count(g[jn])[3]})")
print(f"未覆盖函数: {gapn}")
