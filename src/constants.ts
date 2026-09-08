import { Contract, Customer, ContentItem, ContentPlan, InspirationItem, Ticket } from './types';

export const MOCK_INSPIRATIONS: InspirationItem[] = [
  { id: 'I001', title: '意式极简：大理石纹瓷砖在别墅中的应用', category: 'Case', platform: 'TikTok', likes: 12500, tags: ['极简风', '别墅装修'], thumbnail: 'https://picsum.photos/seed/interior1/400/300' },
  { id: 'I002', title: '2026年瓷砖选购避坑指南：看这三点就够了', category: 'Knowledge', platform: 'OfficialAccount', likes: 8200, tags: ['装修干货', '选购指南'], thumbnail: 'https://picsum.photos/seed/tiles1/400/300' },
  { id: 'I003', title: '奶油风全屋瓷砖铺贴效果：温馨感拉满', category: 'Case', platform: 'WeChatChannels', likes: 5400, tags: ['奶油风', '全屋铺贴'], thumbnail: 'https://picsum.photos/seed/interior2/400/300' },
  { id: 'I004', title: '防滑性能大挑战：这款瓷砖真的不滑吗？', category: 'Trend', platform: 'TikTok', likes: 15000, tags: ['产品实测', '防滑瓷砖'], thumbnail: 'https://picsum.photos/seed/test1/400/300' },
];

export const MOCK_CONTENT_PLANS: ContentPlan[] = [
  { platform: 'TikTok', weeklyTarget: 2, directions: ['陶瓷装修案例', '产品实测', '装修避坑', '优惠活动'] },
  { platform: 'WeChatChannels', weeklyTarget: 2, directions: ['本地装修案例', '瓷砖铺贴效果', '产品质感实测', '线上专属优惠'] },
  { platform: 'OfficialAccount', weeklyTarget: 2, directions: ['陶瓷装修知识', '产品解读', '门店活动', '客户案例复盘'] },
];

export const MOCK_COMMUNITY_DATA = [
  { name: '滨江壹号装修群', type: 'Community', members: 450, activeLeads: 12, status: 'Active' },
  { name: '万科魅力之城业主群', type: 'Community', members: 380, activeLeads: 8, status: 'Active' },
  { name: '名匠装饰-李工渠道', type: 'Designer', members: 1, activeLeads: 15, status: 'Active' },
  { name: '星艺装饰-王设计', type: 'Designer', members: 1, activeLeads: 9, status: 'Active' },
];

export const MOCK_CONTENT: ContentItem[] = [
  { id: 'C001', platform: 'TikTok', type: 'Video', title: '2026陶瓷装修避坑指南', publishDate: '2026-03-20', exposure: 12500, clicks: 850, leadsCaptured: 12, status: 'Published' },
  { id: 'C002', platform: 'WeChatChannels', type: 'Video', title: '本地别墅瓷砖铺贴实测', publishDate: '2026-03-21', exposure: 8200, clicks: 420, leadsCaptured: 8, status: 'Published' },
  { id: 'C003', platform: 'OfficialAccount', type: 'Article', title: '春季家装节：线上专属优惠', publishDate: '2026-03-22', exposure: 3500, clicks: 1200, leadsCaptured: 25, status: 'Published' },
  { id: 'C004', platform: 'TikTok', type: 'Video', title: '意式极简：大理石纹瓷砖效果', publishDate: '2026-03-24', exposure: 0, clicks: 0, leadsCaptured: 0, status: 'Planned' },
];

export const MOCK_CONTRACTS: Contract[] = [
  { id: 'CON-202603001', leadId: 'L003', customerName: '王设计师', amount: 88000, status: 'Completed', items: ['大理石纹瓷砖 800x800', '防滑地砖'], createdAt: '2026-03-05' },
  { id: 'CON-202603002', leadId: 'L001', customerName: '张先生', amount: 15000, status: 'Paid', items: ['木纹砖 150x900'], createdAt: '2026-03-18' },
];

export const MOCK_CUSTOMERS: Customer[] = [
  { id: 'C001', name: '陈大文', phone: '135****0001', segment: 'Premium', totalSpent: 88000, lastOrderDate: '2026-02-15', referralCount: 2 },
];

export const STATS_DATA = [
  { name: '周一', leads: 12, hqLeads: 5, selfLeads: 7, conversion: 2 },
  { name: '周二', leads: 19, hqLeads: 8, selfLeads: 11, conversion: 4 },
  { name: '周三', leads: 15, hqLeads: 4, selfLeads: 11, conversion: 3 },
  { name: '周四', leads: 22, hqLeads: 10, selfLeads: 12, conversion: 6 },
  { name: '周五', leads: 30, hqLeads: 12, selfLeads: 18, conversion: 8 },
  { name: '周六', leads: 45, hqLeads: 15, selfLeads: 30, conversion: 12 },
  { name: '周日', leads: 38, hqLeads: 10, selfLeads: 28, conversion: 10 },
];

export const LTC_FUNNEL_DATA = [
  { stage: '线索获取', value: 1200, color: 'bg-blue-600' },
  { stage: '跟进预约', value: 850, color: 'bg-indigo-500' },
  { stage: '到店接待', value: 520, color: 'bg-purple-500' },
  { stage: '量尺设计', value: 380, color: 'bg-violet-500' },
  { stage: '需求确认', value: 245, color: 'bg-emerald-500' },
];

export const MOCK_TICKETS: Ticket[] = [
  {
    id: 'S001',
    type: 'LeadFollowUp',
    status: 'Completed',
    leadId: 'L001',
    customerName: '张先生',
    customerPhone: '138****1234',
    assignedTo: '销售主管-老王',
    createdAt: '2026-03-15 09:00',
    updatedAt: '2026-03-18 10:00',
    leadGrade: 'A',
    communicationNotes: '客户对奶油风非常感兴趣，已确认到店时间',
    attachments: [],
    relatedTicketIds: ['S002'],
    statusHistory: [
      { status: 'Pending', updatedAt: '2026-03-15 09:00', updatedBy: '系统' },
      { status: 'InProgress', updatedAt: '2026-03-16 11:00', updatedBy: '老王' },
      { status: 'Completed', updatedAt: '2026-03-18 10:00', updatedBy: '老王' }
    ]
  },
  {
    id: 'S002',
    type: 'Appointment',
    status: 'Appointed',
    leadId: 'L002',
    customerName: '李女士',
    customerPhone: '139****5678',
    assignedTo: '资深导购-小美',
    createdAt: '2026-03-21 14:00',
    updatedAt: '2026-03-22 11:00',
    appointmentType: 'InStoreExperience',
    appointmentTime: '2026-03-24 15:00',
    appointmentLocation: '广州天河旗舰店',
    attachments: [],
    relatedTicketIds: ['S003'],
    statusHistory: [
      { status: 'Pending', updatedAt: '2026-03-21 14:00', updatedBy: '系统' },
      { status: 'Appointed', updatedAt: '2026-03-22 11:00', updatedBy: '小美' }
    ]
  },
  {
    id: 'S003',
    type: 'Reception',
    status: 'InProgress',
    leadId: 'L002',
    customerName: '李女士',
    customerPhone: '139****5678',
    assignedTo: '资深导购-小美',
    createdAt: '2026-03-24 15:00',
    updatedAt: '2026-03-24 16:30',
    receptionSchemeConfirmed: true,
    receptionSchemeNotes: '展示了意式极简系列，客户对灰调大理石纹理非常满意，建议在客厅使用750*1500规格。',
    receptionDeepDemands: {
      style: '意式极简',
      tileSpec: '750*1500, 800*800',
      budget: '8-12万',
      cycle: '2026年5月动工',
      specialReqs: '需要做电视背景墙定制加工',
      notes: '客户非常关注防滑性能，已在店面进行实测。',
      confirmed: true
    },
    attachments: [],
    relatedTicketIds: ['S002'],
    statusHistory: [
      { status: 'Pending', updatedAt: '2026-03-24 15:00', updatedBy: '预约自动触发' },
      { status: 'InProgress', updatedAt: '2026-03-24 15:10', updatedBy: '小美' }
    ]
  },
  {
    id: 'S004',
    type: 'Measurement',
    status: 'Pending',
    leadId: 'L003',
    customerName: '王设计师',
    customerPhone: '137****9988',
    assignedTo: '设计师-阿华',
    createdAt: '2026-03-23 10:00',
    updatedAt: '2026-03-23 10:00',
    measurementAddress: '天河区林和西路1号',
    attachments: [],
    relatedTicketIds: [],
    statusHistory: [
      { status: 'Pending', updatedAt: '2026-03-23 10:00', updatedBy: '系统' }
    ]
  },
  {
    id: 'S005',
    type: 'Design',
    status: 'InProgress',
    customerName: '赵先生',
    customerPhone: '150****8888',
    assignedTo: '设计师-小陈',
    createdAt: '2026-03-20 09:00',
    updatedAt: '2026-03-22 14:00',
    designRequirements: '全屋现代简约风，主卫需要干湿分离设计，厨房墙砖选用亮面砖。',
    attachments: [],
    relatedTicketIds: [],
    statusHistory: [
      { status: 'Pending', updatedAt: '2026-03-20 09:00', updatedBy: '系统' },
      { status: 'InProgress', updatedAt: '2026-03-21 10:00', updatedBy: '小陈' }
    ]
  },
  {
    id: 'S006',
    type: 'Reception',
    status: 'Completed',
    customerName: '孙女士',
    customerPhone: '133****4444',
    assignedTo: '资深导购-小美',
    createdAt: '2026-03-18 10:00',
    updatedAt: '2026-03-18 12:00',
    receptionSchemeConfirmed: true,
    receptionDeepDemands: {
      style: '奶油风',
      tileSpec: '600*1200 柔光砖',
      budget: '5万',
      cycle: '即刻开工',
      notes: '已完成初步需求确认，准备转量尺。',
      confirmed: true
    },
    attachments: [],
    relatedTicketIds: [],
    statusHistory: [
      { status: 'Completed', updatedAt: '2026-03-18 12:00', updatedBy: '小美' }
    ]
  },
  {
    id: 'S007',
    type: 'Measurement',
    status: 'Completed',
    customerName: '孙女士',
    customerPhone: '133****4444',
    assignedTo: '设计师-老李',
    createdAt: '2026-03-19 14:00',
    updatedAt: '2026-03-19 16:00',
    measurementAddress: '海珠区江南大道302号',
    attachments: [],
    relatedTicketIds: ['S006'],
    statusHistory: [
      { status: 'Completed', updatedAt: '2026-03-19 16:00', updatedBy: '老李' }
    ]
  }
];
