import { LucideIcon } from 'lucide-react';

export type LeadStatus = 'Following' | 'Valid' | 'Invalid' | 'Appointed';
export type LeadSource =
  | 'HQ_Recommended'
  | 'ShortVideo'       // 抖音/快手等短视频
  | 'RedNote'          // 小红书
  | 'WeChatChannels'   // 微信视频号
  | 'OfficialAccount'  // 微信公众号
  | 'PrivateMessage'   // 私信咨询
  | 'Store'
  | 'Referral'
  | 'SystemCaptured'
  | 'ManualEntry';
export type LeadGrade = 'A' | 'B' | 'C';
export type CustomerSegment = 'Premium' | 'Standard' | 'Potential';
export type ContractStatus = 'Quoted' | 'Signed' | 'Paid' | 'Completed';

export type ContentPlatform = 'TikTok' | 'WeChatChannels' | 'OfficialAccount';
export type ContentType = 'Video' | 'Article' | 'Campaign';
/** 运营日历视图模式：日 / 周 / 月 */
export type CalendarViewMode = 'day' | 'week' | 'month';

export type TicketType = 
  | 'LeadFollowUp'           // 线索跟进
  | 'Appointment'            // 预约单
  | 'Reception'              // 到店接待
  | 'Measurement'            // 上门量尺
  | 'Design'                 // 方案设计
  | 'RequirementConfirmation' // 需求确认
  | 'OperationalExecution';   // 运营执行

export type TicketStatus = 
  | 'Pending'       // 待处理（刚派单）
  | 'InProgress'    // 处理中
  | 'ToBeAppointed' // 待预约（跟进完成，等待客户确认时间）
  | 'Appointed'     // 已预约
  | 'Arrived'       // 已到店/已开始
  | 'Completed'     // 已完成
  | 'Terminated';    // 已终止
export type AppointmentType = 'InStoreExperience' | 'HomeMeasurement';

export interface TicketAttachment {
  id: string;
  name: string;
  type: string;
  url: string;
  uploadedAt: string;
}

export interface Ticket {
  id: string;
  type: TicketType;
  status: TicketStatus;
  leadId?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  assignedTo: string;
  createdAt: string;
  updatedAt: string;
  dueDate?: string;
  
  // Operational Execution specific
  platform?: ContentPlatform;
  contentType?: ContentType;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;

  // Appointment specific
  appointmentType?: AppointmentType;
  appointmentTime?: string;
  appointmentLocation?: string;
  contactPerson?: string;

  // Follow-up specific
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  leadGrade?: LeadGrade;
  gradeReason?: string;

  // Service specific
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;

  // Reception specific (1.4 & 1.5)
  receptionSchemeNotes?: string;
  receptionSchemeConfirmed?: boolean;
  receptionDeepDemands?: {
    style?: string;
    tileSpec?: string;
    quantity?: string;
    budget?: string;
    cycle?: string;
    specialReqs?: string;
    deliveryExpectation?: string;
    notes?: string;
    confirmed?: boolean;
  };

  // Measurement specific
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: {
    dimensions?: string;
    floorPlanUrl?: string;
    photos?: string[];
  };

  // Design specific
  designRequirements?: string;
  designCycle?: string;
  designFiles?: {
    layoutUrl?: string;
    renderingsUrl?: string;
    detailsUrl?: string;
    renderings?: string[];
  };

  // Requirement specific
  requirementList?: string;
  requirementListUrl?: string;

  attachments: TicketAttachment[];
  relatedTicketIds: string[];
  statusHistory: {
    status: TicketStatus;
    updatedAt: string;
    updatedBy: string;
    notes?: string;
  }[];
}

export interface ContentPlan {
  platform: ContentPlatform;
  weeklyTarget: number;
  directions: string[];
}

/** AI 生成的内容主题 —— 替代旧版硬编码方向标签 */
export interface OpsTopic {
  /** 内容标题，如「3种夏日清凉风阳台瓷砖搭配」 */
  title: string;
  /** 方向分类，如「场景案例」「选购指南」「产品实测」「优惠活动」 */
  category: string;
  /** AI 推荐理由，如「上周阳台场景内容留资率最高，建议继续发力」 */
  reason: string;
  /** 建议发布时间，如「18:00」 */
  suggestedTime: string;
}

/** 单平台的 AI 规划 */
export interface OpsPlatformPlan {
  platform: ContentPlatform;
  weeklyTarget: number;
  topics: OpsTopic[];
}

/** 智客飞轮 —— AI 根据运营结果生成的运营计划 */
export interface OpsPlan {
  /** 计划所属周的周一日期 YYYY-MM-DD */
  weekStart: string;
  /** 计划跨度：单日 / 一周 / 一月 */
  span?: 'day' | 'week' | 'month';
  /** 本周主题，如「夏日清凉瓷砖系列推广」 */
  theme: string;
  /** 主题说明，解释为什么选这个主题 */
  themeDescription: string;
  /** 本期运营目标（冷启动时为阶段性目标，有数据时为优化目标） */
  goals?: string[];
  /** 各平台详细规划 */
  platformPlans: OpsPlatformPlan[];
  /** 生成时间 */
  generatedAt: string;
  /** 是否基于 AI 复盘生成 */
  basedOnReview: boolean;
}

export interface ContentItem {
  id: string;
  platform: ContentPlatform;
  type: ContentType;
  title: string;
  publishDate: string;
  exposure: number;
  clicks: number;
  leadsCaptured: number;
  status: 'Planned' | 'Published' | 'Draft';
}

export interface Lead {
  id: string;
  name: string;
  phone: string;
  source: LeadSource;
  grade: LeadGrade;
  demand: string;
  budget: number;
  status: LeadStatus;
  createdAt: string;
  nextFollowUp: string;
  followUpCount: number;
  followUpHistory: {
    date: string;
    content: string;
    user: string;
    nextFollowUp?: string;
  }[];
  isCustomerCreated?: boolean;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  segment: CustomerSegment;
  totalSpent: number;
  lastOrderDate: string;
  referralCount: number;
}

export interface Contract {
  id: string;
  leadId: string;
  customerName: string;
  amount: number;
  status: ContractStatus;
  items: string[];
  cdsDeliveryId?: string;
  createdAt: string;
}

export interface ScheduleItem {
  id: string;
  /** 所属日期 YYYY-MM-DD（扁平结构，按日归类排期） */
  date: string;
  platform: ContentPlatform;
  title: string;
  type: ContentType;
  status: 'Planned' | 'Published';
  time?: string;
  /** 关联的执行内容（AI 生成或手动编写的脚本/文案） */
  content?: string;
  /** 发布后补录的效果数据 */
  exposure?: number;
  clicks?: number;
  leadsCaptured?: number;
  /** 实际发布时间 */
  publishedAt?: string;
  /** 投放后在平台侧的作品/文章链接 */
  publishedUrl?: string;
  /** 承接本次投放的渠道账号 */
  channelAccountId?: string;
}

export interface InspirationItem {
  id: string;
  title: string;
  category: 'Case' | 'Knowledge' | 'Trend' | 'Promotion';
  platform: ContentPlatform;
  likes: number;
  tags: string[];
  thumbnail: string;
}

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
}
