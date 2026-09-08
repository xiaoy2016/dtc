import { Lead, LeadStatus, LeadGrade } from '../types';

export const MOCK_LEADS: Lead[] = [
  { 
    id: 'L001', 
    name: '张先生', 
    phone: '138****1234', 
    source: 'ShortVideo', 
    grade: 'A', 
    demand: '客厅背景墙', 
    budget: 15000, 
    status: 'Following', 
    createdAt: '2026-03-20', 
    nextFollowUp: '2026-03-23', 
    followUpCount: 3,
    followUpHistory: [
      { date: '2026-03-20', content: '初步沟通，对现代简约风格感兴趣', user: '销售主管-老王' },
      { date: '2026-03-21', content: '发送了产品画册，客户表示需要商量', user: '销售主管-老王' },
      { date: '2026-03-22', content: '客户询问了具体工期，意向度较高', user: '销售主管-老王' }
    ]
  },
  { 
    id: 'L002', 
    name: '李女士', 
    phone: '139****5678', 
    source: 'HQ_Recommended', 
    grade: 'A', 
    demand: '全屋瓷砖', 
    budget: 45000, 
    status: 'Valid', 
    createdAt: '2026-03-22', 
    nextFollowUp: '2026-03-22', 
    followUpCount: 0,
    followUpHistory: []
  },
  { 
    id: 'L003', 
    name: '王设计师', 
    phone: '137****9988', 
    source: 'OfficialAccount', 
    grade: 'B', 
    demand: '别墅精装', 
    budget: 120000, 
    status: 'Valid', 
    createdAt: '2026-03-15', 
    nextFollowUp: '-', 
    followUpCount: 5,
    followUpHistory: [
      { date: '2026-03-15', content: '设计师渠道对接，长期合作意向', user: '销售主管-老王' }
    ]
  },
  { 
    id: 'L004', 
    name: '赵先生', 
    phone: '136****4433', 
    source: 'Store', 
    grade: 'C', 
    demand: '厨房翻新', 
    budget: 8000, 
    status: 'Invalid', 
    createdAt: '2026-03-10', 
    nextFollowUp: '-', 
    followUpCount: 2,
    followUpHistory: [
      { date: '2026-03-10', content: '客户表示预算过低，暂时不考虑', user: '销售主管-老王' }
    ]
  },
  { 
    id: 'L005', 
    name: '周女士', 
    phone: '135****8877', 
    source: 'Referral', 
    grade: 'A', 
    demand: '全屋定制瓷砖', 
    budget: 65000, 
    status: 'Appointed', 
    createdAt: '2026-03-18', 
    nextFollowUp: '已预约', 
    followUpCount: 4,
    isCustomerCreated: true,
    followUpHistory: [
      { date: '2026-03-18', content: '转介绍客户，意向极高', user: '销售主管-老王' },
      { date: '2026-03-20', content: '确认预约到店时间', user: '销售主管-老王' }
    ]
  },
  { 
    id: 'L006', 
    name: '吴先生', 
    phone: '134****2211', 
    source: 'SystemCaptured', 
    grade: 'B', 
    demand: '卫生间改造', 
    budget: 12000, 
    status: 'Valid', 
    createdAt: '2026-03-23', 
    nextFollowUp: '待跟进', 
    followUpCount: 0,
    followUpHistory: []
  },
];
