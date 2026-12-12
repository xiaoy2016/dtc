/**
 * 存量线索跟进策略回填（一次性数据修复脚本）
 *
 * 背景：v17.6 上线前的存量线索 follow_up_strategy 全空，前端话术策略卡无数据可渲染。
 * 本脚本按每条线索的真实业务属性生成贴合的结构化策略，经 MCP zhike_update_lead /
 * zhike_update_comment_lead 写回（走正规链路，带审计），不直接改库。
 *
 * 用法：node scripts/backfill-strategies.mjs [--dry]
 */
import { spawn } from 'node:child_process';

// 2026-12-11 接口统一：stdio 独立实现（server.mjs）已退役，改走 bridge.mjs
// （stdio⇄HTTP 纯协议桥，连到客户端内嵌 MCP；协议同为 JSON-RPC over stdio）
const MCP = 'client/mcp/bridge/bridge.mjs';
const now = new Date().toISOString();
const DRY = process.argv.includes('--dry');

// ---- MCP stdio 调用 ----
let child, seq = 0;
const pending = new Map();
function startMcp() {
  child = spawn('node', [MCP], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  child.stdout.on('data', d => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const m = JSON.parse(line);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      } catch { /* ignore */ }
    }
  });
  child.stderr.on('data', () => {});
  // bridge（纯协议桥）与 HTTP 服务相同：tools/call 前先 initialize（协议握手）
  call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'backfill', version: '0' } })
    .catch(() => { /* 握手失败由后续 tools/call 的错误体现 */ });
}
function call(name, args) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, m => m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result));
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + name)); } }, 10000);
  });
}

// ---- 策略生成：按业务属性分类定制 ----
const DAY = 86400000;
const at = d => new Date(Date.now() + d * DAY).toISOString();

function strategy({ intentLevel, intentScore, rationale, channels, entryHook, steps, nextAction, nextAt }) {
  return {
    version: 1, intentLevel, intentScore, rationale, channels, entryHook,
    steps, nextAction, nextAt, generatedAt: now, generatedBy: 'workbuddy',
  };
}
// 步骤快捷构造：at 为相对天数
const S = (atDay, channel, action, script, goal) => ({ at: at(atDay), channel, action, script, goal });

const CRM_STRATEGIES = {
  // 求婚跟拍（时间紧迫 + 预算明确）
  'mcp-943bef96-a82c-43d4-be82-4efe310f980a': () => strategy({
    intentLevel: 'high', intentScore: 92,
    rationale: '评论明确"下个月求婚要用、预算1w内、要氛围感"，时间窗口紧、预算清晰、直接求推荐——高意向急单，需当天触达抢档期。',
    channels: ['抖音评论', '私信', '微信'],
    entryHook: '下月求婚档期我们还有空位，1w内可出电影感氛围跟拍，方便发下日期和城市吗？',
    steps: [
      S(0, '抖音私信', '24h内私信抢档期', '看到你求婚跟拍的需求啦～我们专做氛围感纪实，1w内能出全套精修，方便说下具体日期和城市吗？我帮你先锁定档期。', '把公域评论转私信，锁定时间窗口'),
      S(1, '微信', '发样片+档期确认', '这是近期求婚跟拍样片（附3组风格），你偏好哪种？日期确认后我给你留档，定金可退。', '用样片建立信任，推进档期预定'),
      S(3, '微信', '逼单成交', '档期只剩这两天了，确认就帮你锁定并按1w内方案出合同，赠送求婚现场布置建议。', '限时促成决策'),
    ],
    nextAction: '抖音私信触达，确认求婚日期与城市', nextAt: at(0),
  }),
  'mcp-demo-lead-2': () => strategy({
    intentLevel: 'high', intentScore: 88,
    rationale: '求婚跟拍急单，预算1w内，婚期为下月——与演示·阿凯Kai同源，需快速抢档。',
    channels: ['抖音私信', '微信'], entryHook: '下月求婚档期可锁，1w内电影感跟拍，方便告知日期城市？',
    steps: [
      S(0, '抖音私信', '当天私信触达', '看到你求婚跟拍需求，我们专做氛围纪实，1w内全套精修，方便说下日期城市吗？', '锁定时间窗口'),
      S(2, '微信', '发样片推进', '附3组求婚样片，选好风格我帮你留档，定金可退。', '建立信任推进预定'),
    ],
    nextAction: '私信确认婚期与城市', nextAt: at(0),
  }),
  // 全屋定制（预算明确、刚交房）
  'mcp-7c47c364-7095-4325-a4f1-bb35d72a4838': () => strategy({
    intentLevel: 'high', intentScore: 88,
    rationale: '刚交房、主动问全屋定制报价、预算约20w——处于方案比选黄金期，用免费量房+报价切入。',
    channels: ['小红书私信', '微信', '电话'],
    entryHook: '刚交房正是做全屋定制的最佳节点，我们可免费上门量房出效果图，20w预算能配到不错的主材。',
    steps: [
      S(0, '小红书私信', '24h内回应报价需求', '恭喜交房！全屋定制20w预算我们做过很多同户型案例，方便发下户型图和面积吗？免费帮你出个报价区间。', '用免费报价引导留资'),
      S(2, '电话', '约量房出方案', '户型看过啦，约个时间上门量房，出3套风格方案和精确报价，不收取费用。', '把线上意向转成线下量房'),
      S(6, '微信', '方案跟进促单', '方案发你了，主材这块现在有活动价，本周定能省一笔，你看哪套风格更合适？', '用活动价促成签约'),
    ],
    nextAction: '私信索取户型图与面积', nextAt: at(0),
  }),
  'mcp-demo-lead-1': () => strategy({
    intentLevel: 'high', intentScore: 85,
    rationale: '全屋定制、预算20w、刚交房，需求与预算双明确——走免费量房+方案报价路径。',
    channels: ['小红书私信', '微信'], entryHook: '刚交房做全屋定制正合适，免费量房出效果图，20w预算能配好主材。',
    steps: [
      S(0, '小红书私信', '回应报价需求', '恭喜交房！发下户型图面积，免费帮你出20w预算的报价区间和效果图。', '引导留资'),
      S(3, '微信', '约量房', '约个时间上门量房出3套方案，本周定有活动价。', '推进线下量房'),
    ],
    nextAction: '索取户型图', nextAt: at(0),
  }),
  // 家电换新（主动求推荐，全屋套装）
  'mcp-82df05b5-7608-4f1f-81cd-d667d8deaa3b': () => strategy({
    intentLevel: 'high', intentScore: 88,
    rationale: 'YouTube 评论主动求阳台洗衣机柜推荐、全屋套装配齐意图明显——用免费户型方案切入整套销售。',
    channels: ['YouTube评论', '私信', '微信'],
    entryHook: '您好！全屋套装可根据户型免费出方案，方便说下房屋面积吗？',
    steps: [
      S(0, 'YouTube私信', '回应求推荐', '您好！阳台洗衣机柜我们做过很多同户型案例，说下阳台尺寸或直接私信，帮您免费出全屋方案～', '把公域评论引到私信'),
      S(2, '微信', '出方案+报价', '按您户型出了套全屋家电+洗衣机柜方案，整套比单买省不少，这是报价明细。', '用整套方案提升客单'),
      S(5, '微信', '跟进成交', '方案还满意吗？本周下单有套装配比补贴，需要我帮您锁定吗？', '补贴促单'),
    ],
    nextAction: '私信获取房屋面积与阳台尺寸', nextAt: at(0),
  }),
  // 政采招标类（竞争前切入/公告响应）——注意用户硬约束不走招标网站采集，但存量政采线索仍需跟进策略
  'mcp-c6a62084-cab1-4a2d-9873-36cdff77b160': () => strategy({
    intentLevel: 'high', intentScore: 88,
    rationale: '教师周转房家具家电租赁，预算63.2万，意向公示阶段——竞争前切入窗口，需提前对接需求方做方案。',
    channels: ['电话', '上门拜访', '微信'],
    entryHook: '关注到丽泽苑教师周转房租赁项目，我们做过高校周转房家具家电整体方案，可先提供配置清单供参考。',
    steps: [
      S(0, '电话', '对接采购方', '您好，关注到贵校丽泽苑周转房租赁项目，我们专做高校家具家电整体租赁方案，方便对接下需求负责人吗？', '找到需求决策人'),
      S(2, '上门拜访', '送配置方案', '按教师周转房场景做了套家具家电配置清单+租赁报价，想当面汇报下，看哪些能对齐招标需求。', '用方案影响需求编制'),
      S(7, '微信', '跟进意向公示', '公示阶段有新的参数需要我们配合提供吗？可随时响应。', '保持竞争前沟通'),
    ],
    nextAction: '电话对接校方采购负责人', nextAt: at(0),
  }),
  'mcp-d8fd6b2c-2404-4505-b40a-3453de661759': () => strategy({
    intentLevel: 'medium', intentScore: 70,
    rationale: '大连公改示范数智化项目公开招标中，需求酝酿期——走生态合作/方案咨询切入，非直接投标依赖。',
    channels: ['电话', '微信'], entryHook: '关注到大连公改数智化项目，我们在数智化平台建设有成熟方案，可提供案例参考。',
    steps: [
      S(0, '电话', '摸清需求边界', '您好，关注到公改数智化项目，想了解下平台建设的重点模块，我们看能否提供方案支持。', '判断是否可切入'),
      S(4, '微信', '发案例+生态对接', '附同类数智化平台案例，若贵方需要方案伙伴或生态对接，我们可随时支持。', '建立合作可能'),
    ],
    nextAction: '电话摸清平台需求边界与决策链', nextAt: at(0),
  }),
  'mcp-b4d2133c-2f5c-43bc-b225-6f8a4b9ff439': () => strategy({
    intentLevel: 'medium', intentScore: 72,
    rationale: '加油站智慧监管云平台招标，监管平台开发需求——走方案咨询+生态合作切入。',
    channels: ['电话', '微信'], entryHook: '关注到加油站智慧监管平台项目，我们在成品油流通数智化监管有方案积累，可提供案例。',
    steps: [
      S(0, '电话', '对接需求方', '您好，关注到加油站智慧监管云平台项目，我们在流通监管数智化有成熟方案，方便对接需求负责人吗？', '找到决策人'),
      S(4, '微信', '发方案案例', '附同类监管平台方案，看是否有对口模块可合作。', '推进生态合作'),
    ],
    nextAction: '电话对接数据局项目需求负责人', nextAt: at(0),
  }),
  'mcp-a90a7c7c-a8f8-4a45-8808-e04a5c227aa8': () => strategy({
    intentLevel: 'medium', intentScore: 65,
    rationale: '科研院所数智化平台公开招标，院所系统建设需求——走方案咨询与生态合作，周期较长需持续培育。',
    channels: ['电话', '邮件'], entryHook: '关注到贵所科研管理与园区运行数智化平台建设，我们做过类似院所系统方案，可提供参考。',
    steps: [
      S(0, '邮件', '发送方案简介', '您好，附科研管理与园区运行数智化平台方案简介，供贵所参考。', '建立初步接触'),
      S(7, '电话', '跟进需求', '想了解下平台建设的重点方向，看我们是否有对口能力可以配合。', '摸清需求'),
    ],
    nextAction: '邮件发送数智化平台方案简介', nextAt: at(0),
  }),
  'mcp-34725459-a14f-4648-b3df-2d3b383119d6': () => strategy({
    intentLevel: 'medium', intentScore: 68,
    rationale: '医院空调家具家电采购二次询价，12月11日前响应——时点明确，需评估品类匹配后快速决定是否响应。',
    channels: ['电话', '微信'], entryHook: '关注到和田人民医院空调家具家电二次询价，我们在商用家具家电供应有经验，可提供配置方案。',
    steps: [
      S(0, '电话', '确认响应窗口', '您好，看到12月11日前响应的询价，我们想确认下品类清单与资质要求，评估能否参与。', '判断匹配度'),
      S(2, '微信', '送配置报价', '按询价清单做了配置报价，资质文件齐全，如需我们响应请告知。', '推进响应'),
    ],
    nextAction: '电话确认询价品类清单与资质要求', nextAt: at(0),
  }),
  // 测试/溯源线索（低意向，标注为验证数据避免误跟进）
  'mcp-0760ae64-99d7-4efe-895f-ae5f1144ec64': () => strategy({
    intentLevel: 'low', intentScore: 10,
    rationale: '溯源验证用测试线索，无真实需求——仅用于链路验证，不安排实际跟进动作。',
    channels: [], entryHook: '',
    steps: [S(0, '系统', '标记为测试线索', '该线索用于溯源链路验证，无需真实跟进。', '避免误触达')],
    nextAction: '无需跟进（测试数据）', nextAt: '',
  }),
  'mcp-9c050e4c-6839-4045-a704-2bdc5d00c485': () => strategy({
    intentLevel: 'low', intentScore: 10,
    rationale: 'IT-06 软去重演练测试客户，无真实需求——仅用于去重逻辑验证。',
    channels: [], entryHook: '',
    steps: [S(0, '系统', '标记为测试线索', '该线索用于软去重演练，无需真实跟进。', '避免误触达')],
    nextAction: '无需跟进（测试数据）', nextAt: '',
  }),
};

// 评论线索策略：按意向信号定制
const COMMENT_STRATEGIES = {
  'demo-cl-2': { level: 'high', score: 92, rationale: '求婚跟拍急单，预算1w内、时间紧迫、直接求推荐——高意向，当天触达抢档期。', hook: '下月求婚档期可锁，1w内电影感跟拍，方便告知日期城市？', steps: [['抖音私信','当天私信抢档期','看到你求婚跟拍需求，我们专做氛围纪实，1w内全套精修，说下日期城市帮你锁档。','锁定窗口'],['微信','发样片推进','附3组求婚样片，选好风格留档，定金可退。','推进预定']], next: '私信确认婚期与城市' },
  'cl_mxblgruj_kduuaq': { level: 'high', score: 90, rationale: '全屋套装配齐意图+主动求阳台洗衣机柜推荐——用免费户型方案切入整套销售。', hook: '阳台洗衣机柜做过很多同户型案例，说下尺寸免费出方案～', steps: [['YouTube私信','回应求推荐','您好！阳台洗衣机柜我们做过很多同户型案例，说下阳台尺寸帮您免费出全屋方案。','引流私信'],['微信','出方案报价','按您户型出了全屋家电+洗衣机柜方案，整套更省，这是报价明细。','提升客单']], next: '私信获取房屋面积与阳台尺寸' },
  'demo-cl-1': { level: 'high', score: 88, rationale: '刚交房、主动问全屋定制报价、预算20w——方案比选黄金期，免费量房切入。', hook: '刚交房做全屋定制正合适，免费量房出效果图。', steps: [['小红书私信','回应报价','恭喜交房！发下户型图面积，免费出20w预算报价区间和效果图。','引导留资'],['电话','约量房','约时间上门量房出3套方案，本周定有活动价。','推进量房']], next: '私信索取户型图与面积' },
  'cl_mxbpstre_yx3tlp': { level: 'high', score: 85, rationale: 'LG全屋家电重购用户、洗衣机售后投诉、竞品可切入——用替换方案+免费上门评估切入。', hook: '关注到您家洗衣机的问题，我们可提供免费上门评估，替换方案比LG更省电。', steps: [['YouTube私信','共情售后痛点','看到您分享的洗衣机故障经历，我们专做全屋家电方案，可免费上门评估，给您更省心的替换方案。','建立共情切入'],['电话','上门评估','约个时间上门看阳台家电布局，出套替换+升级方案。','推进上门'],['微信','报价促单','方案发您了，本周替换有以旧换新补贴，需要锁定吗？','补贴促单']], next: '私信共情售后痛点并引导上门评估' },
  'demo-cl-4': { level: 'high', score: 81, rationale: '给爸妈换按摩椅、预算七八千、要上门体验——关怀场景+体验需求，用免费上门试用来推进。', hook: '给爸妈选按摩椅我们支持免费上门体验，七八千预算能选到不错的机型。', steps: [['抖音私信','回应体验需求','给爸妈选按摩椅很贴心～我们支持免费上门试用，七八千有几款很合适，方便说下城市吗？','引流留资'],['电话','约上门体验','约个时间带机上门让叔叔阿姨亲自体验，满意再定。','推进体验']], next: '私信确认城市并约上门体验' },
  'cl_mxbpstre_b6vh59': { level: 'medium', score: 78, rationale: '现有wash tower用户、烘干效果不满、咨询替换配件——用热泵烘干升级方案切入。', hook: '烘干不干多是双滤网问题，我们也提供热泵烘干方案，欢迎了解。', steps: [['YouTube私信','解答烘干痛点','烘不干多是双滤网积絮问题，除了解決滤网，我们的热泵烘干方案烘干更彻底也更省电，需要了解下吗？','解答痛点建立专业'],['微信','发升级方案','附热泵烘干机对比和置换方案，您现在机器可折价。','推进置换']], next: '私信解答烘干问题并引导升级方案' },
  'demo-cl-3': { level: 'medium', score: 74, rationale: '公司团建30人、人均500、一日往返——需求明确但非高客单，快速给方案包推进。', hook: '30人团建人均500一日往返，我们有几条成熟路线可以选。', steps: [['小红书私信','发路线方案','30人一日往返人均500，我们有几条成熟路线（附行程），看您偏好哪种？','快速给方案'],['微信','确认档期','确定路线后我帮您锁定日期和车辆。','推进成交']], next: '私信发送团建路线方案' },
  'cl_mxblgruj_gnewyp': { level: 'medium', score: 72, rationale: '冰箱风冷/直冷咨询、预算五千内——单品类明确需求，直接给选型建议+型号推进。', hook: '五千预算风冷优先，可推荐两款主流型号。', steps: [['YouTube私信','给选型建议','五千预算建议风冷（不结冰、温控准），给您推荐两款主流型号对比。','专业解答'],['微信','促成下单','这两款现在有活动，需要帮您留货吗？','推进下单']], next: '私信发风冷冰箱选型对比' },
  'cl_mxbpstre_odjvrh': { level: 'low', score: 65, rationale: '购买对比讨论中，意向偏泛——培育型触达，提供参数对比建立专业形象。', hook: '性价比款我们也有，欢迎对比参数。', steps: [['YouTube私信','提供参数对比','看您在对比展示冰箱，我们这几款性价比款参数在这里，欢迎对比参考。','培育专业形象'],['微信','长期培育','有选品问题随时找我，后续有活动第一时间通知您。','保持联系']], next: '私信发送透明展示冰箱参数对比' },
  'cl_mxby8ft9_5tp4su': { level: 'high', score: 75, rationale: 'ChatGPT Plus→Pro 订阅升级决策中、询问多账号多bot配置——处于购买对比阶段，给档位+团队版对比。', hook: '从多bot并行与合规场景切入，给Pro档位与团队版的安全能力对比。', steps: [['YouTube私信','回应升级决策','看到您在对比 Plus→Pro，多bot并行和团队配置这块Pro更合适，我整理份档位对比给您参考。','提供决策依据'],['邮件','发详细对比','附Pro与团队版在账号数、bot数、数据安全的详细对比，看哪个档位匹配您的场景。','推进升级']], next: '私信发送Pro与团队版档位对比' },
  'demo-cl-5': { level: 'medium', score: 55, rationale: '少儿编程8岁、线下小班偏好——培育型，提供线下体验课切入。', hook: '8岁线下小班我们有体验课，可免费试听一次。', steps: [['小红书私信','邀体验课','8岁学少儿编程我们小班制教学，可免费试听一次，方便说下城市吗？','引导留资'],['电话','约试听','约个时间带孩子来体验下课程氛围。','推进试听']], next: '私信确认城市并邀约体验课' },
  'cl_mxby8ft9_oezqtc': { level: 'medium', score: 55, rationale: 'AI工具选型导航期、关注场景适配——用场景化选型清单培育，建立专业信任。', hook: '提供按场景（含数据安全/合规维度）的选型清单。', steps: [['YouTube私信','提供选型清单','看到您在研究AI工具选型，我们整理了按场景（含数据安全合规）的选型清单，需要发您参考吗？','培育专业信任'],['邮件','发清单+保持联系','附选型清单，后续有新品评测会同步您。','长期培育']], next: '私信提供场景化AI工具选型清单' },
  'cl_mxbpstre_yx3tlp_extra_skip': null, // 占位防误写
};

function commentStrategy(c) {
  return strategy({
    intentLevel: c.level, intentScore: c.score, rationale: c.rationale,
    channels: [...new Set(c.steps.map(s => s[0]))], entryHook: c.hook,
    steps: c.steps.map((s, i) => S(i === 0 ? 0 : i * 2, s[0], s[1], s[2], s[3])),
    nextAction: c.next, nextAt: at(0),
  });
}

async function main() {
  startMcp();
  let crmOk = 0, cmtOk = 0;
  for (const [id, fn] of Object.entries(CRM_STRATEGIES)) {
    if (DRY) { console.log('[dry] CRM', id); continue; }
    try {
      await call('zhike_update_lead', { id, followUpStrategy: fn() });
      crmOk++;
    } catch (e) { console.error('CRM 失败', id, e.message); }
  }
  for (const [id, c] of Object.entries(COMMENT_STRATEGIES)) {
    if (!c) continue;
    if (DRY) { console.log('[dry] 评论', id); continue; }
    try {
      await call('zhike_update_comment_lead', { id, followUpStrategy: commentStrategy(c) });
      cmtOk++;
    } catch (e) { console.error('评论 失败', id, e.message); }
  }
  console.log(JSON.stringify({ dry: DRY, crmOk, cmtOk }));
  child.kill();
}
main().catch(e => { console.error(e); child?.kill(); process.exit(1); });
