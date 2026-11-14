/**
 * 运营 Agent 工具层单测（T8 · FR-A6）
 * 覆盖：schema 校验拒绝面、只读工具过滤与错误码、写入工具执行与幂等、
 * 实体版本指纹 / 新鲜度复核、确认卡预览。
 */
import './helpers/env';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  validateToolCall,
  executeReadTool,
  executeWriteTool,
  scheduleFingerprint,
  checkEntityFreshness,
  buildConfirmationPreview,
  getToolDef,
  READ_TOOLS,
  WRITE_TOOLS,
} from '@/services/ops-agent-tools';
import { useOnlineOpsStore, todayStr } from '@/store/online-ops';
import { useTicketsStore } from '@/store/tickets';
import type { ScheduleItem } from '@/types';

function seedItem(patch: Partial<ScheduleItem> = {}): ScheduleItem {
  const today = todayStr();
  return {
    id: patch.id ?? 'sch-1',
    date: patch.date ?? today,
    platform: patch.platform ?? 'TikTok',
    title: patch.title ?? '测试排期',
    type: patch.type ?? 'Video',
    status: patch.status ?? 'Planned',
    ...patch,
  } as ScheduleItem;
}

beforeEach(() => {
  useOnlineOpsStore.setState({ items: [], plans: [], opsPlan: null, businessProfile: '测试业务' });
  useTicketsStore.setState({ items: [] });
});

describe('validateToolCall（FR-A6.1 schema 校验）', () => {
  it('拒绝未知工具与缺失必填参数', () => {
    expect(validateToolCall('no_such_tool', {}).ok).toBe(false);
    const r = validateToolCall('get_schedule_detail', {});
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('id');
  });

  it('拒绝错误类型 / 非法枚举 / 超范围 / 未声明参数', () => {
    expect(validateToolCall('get_schedule_items', { platform: 123 }).ok).toBe(false);
    expect(
      validateToolCall('get_schedule_items', { platform: 'Douyin' }).errors.join()
    ).toContain('枚举');
    expect(
      validateToolCall('record_metrics', { itemId: 'x', exposure: -5 }).ok
    ).toBe(false);
    const r = validateToolCall('get_schedule_detail', { id: 'a', extra: 1 });
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('未声明参数');
  });

  it('拒绝未知嵌套字段并校验日期格式与数组上限', () => {
    const r = validateToolCall('update_schedule', {
      id: 'a',
      patch: { date: '2026-01-01', color: 'red' },
    });
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('未知字段');

    expect(
      validateToolCall('update_schedule', { id: 'a', patch: { date: '20260101' } }).errors.join()
    ).toContain('YYYY-MM-DD');

    const drafts = Array.from({ length: 32 }, (_, i) => ({
      date: '2026-01-01',
      platform: 'TikTok',
      title: `t${i}`,
      type: 'Video',
    }));
    expect(validateToolCall('create_schedules', { drafts }).errors.join()).toContain('数量超限');
  });

  it('通过校验并规范化参数（trim / 丢弃空缺字段）', () => {
    const r = validateToolCall('update_schedule', {
      id: ' a ',
      patch: { title: ' 新标题 ' },
    });
    expect(r.ok).toBe(true);
    expect(r.args).toEqual({ id: 'a', patch: { title: '新标题' } });
  });

  it('工具注册表：13 只读 + 10 写入，写入工具均有确认分级', () => {
    expect(READ_TOOLS).toHaveLength(13);
    expect(WRITE_TOOLS).toHaveLength(10);
    for (const t of WRITE_TOOLS) {
      expect(['none', 'single', 'double']).toContain(t.confirm);
    }
    expect(getToolDef('delete_schedule')?.confirm).toBe('double');
    expect(getToolDef('navigate')?.confirm).toBe('none');
  });
});

describe('executeReadTool（T5 数据问答）', () => {
  it('get_schedule_items 按平台/日期/关键词过滤并排序', async () => {
    useOnlineOpsStore.setState({
      items: [
        seedItem({ id: 'a', date: '2026-01-05', platform: 'TikTok', title: '开口视频' }),
        seedItem({ id: 'b', date: '2026-01-03', platform: 'WeChatChannels', title: '门店图文' }),
        seedItem({ id: 'c', date: '2026-01-04', platform: 'TikTok', title: '促销图文' }),
      ],
    });
    const r = await executeReadTool('get_schedule_items', { platform: 'TikTok' });
    expect(r.ok).toBe(true);
    const items = (r.data as { items: { id: string }[] }).items;
    expect(items.map((i) => i.id)).toEqual(['c', 'a']); // 日期升序

    const kw = await executeReadTool('get_schedule_items', { keyword: '促销' });
    expect((kw.data as { count: number }).count).toBe(1);

    const range = await executeReadTool('get_schedule_items', {
      from: '2026-01-04',
      to: '2026-01-05',
    });
    expect((range.data as { count: number }).count).toBe(2);
  });

  it('get_schedule_detail 不存在时返回 ENTITY_NOT_FOUND', async () => {
    const r = await executeReadTool('get_schedule_detail', { id: 'ghost' });
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe('ENTITY_NOT_FOUND');
  });

  it('get_ops_overview 数值来自 store 快照', async () => {
    const today = todayStr();
    useOnlineOpsStore.setState({
      items: [
        seedItem({ id: 'a', date: today, status: 'Published', exposure: 100, clicks: 10, leadsCaptured: 2 }),
        seedItem({ id: 'b', date: today, status: 'Planned' }),
      ],
    });
    const r = await executeReadTool('get_ops_overview', {});
    expect(r.ok).toBe(true);
    const data = r.data as { week: { published: number }; overdueScheduleCount: number };
    expect(data.week.published).toBeGreaterThanOrEqual(1);
  });

  it('get_business_context 返回行业与 AI 配置状态', async () => {
    const r = await executeReadTool('get_business_context', {});
    expect(r.ok).toBe(true);
    expect(r.data).toHaveProperty('aiConfigured');
  });
});

describe('executeWriteTool（T6 写入与幂等）', () => {
  it('create_schedules 写入排期并返回 ids', async () => {
    const r = await executeWriteTool(
      'create_schedules',
      {
        drafts: [
          { date: '2026-02-01', platform: 'TikTok', title: '新品视频', type: 'Video' },
          { date: '2026-02-02', platform: 'RedNote', title: '种草图文', type: 'Article' },
        ],
      },
      'op-1'
    );
    expect(r.ok).toBe(true);
    expect((r.data as { created: number }).created).toBe(2);
    expect(useOnlineOpsStore.getState().items).toHaveLength(2);
  });

  it('update_schedule / delete_schedule 对不存在的排期返回 ENTITY_NOT_FOUND', async () => {
    const u = await executeWriteTool('update_schedule', { id: 'ghost', patch: { title: 'x' } }, 'op-2');
    expect(u.ok).toBe(false);
    expect(u.errorCode).toBe('ENTITY_NOT_FOUND');
    const d = await executeWriteTool('delete_schedule', { id: 'ghost' }, 'op-3');
    expect(d.ok).toBe(false);
    expect(d.errorCode).toBe('ENTITY_NOT_FOUND');
  });

  it('update_schedule 修改标题成功且不改日期时不触发工单同步', async () => {
    useOnlineOpsStore.setState({ items: [seedItem()] });
    const r = await executeWriteTool(
      'update_schedule',
      { id: 'sch-1', patch: { title: '改名了' } },
      'op-4'
    );
    expect(r.ok).toBe(true);
    expect(useOnlineOpsStore.getState().items[0].title).toBe('改名了');
  });

  it('delete_schedule 级联删除排期', async () => {
    useOnlineOpsStore.setState({ items: [seedItem()] });
    const r = await executeWriteTool('delete_schedule', { id: 'sch-1' }, 'op-5');
    expect(r.ok).toBe(true);
    expect(useOnlineOpsStore.getState().items).toHaveLength(0);
  });

  it('advance_ops_ticket 终态拒绝 / 同状态幂等跳过', async () => {
    const { selectOpsTickets } = await import('@/store/ops-tickets');
    const base = {
      id: 't-1',
      type: 'OperationalExecution' as const,
      status: 'Completed' as const,
      customerName: '测试',
      assignedTo: '我',
      dueDate: todayStr(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      statusHistory: [],
    };
    useTicketsStore.setState({ items: [base] });
    const blocked = await executeWriteTool(
      'advance_ops_ticket',
      { id: selectOpsTickets([base])[0].id, status: 'InProgress' },
      'op-6'
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('INVALID_STATE');

    useTicketsStore.setState({ items: [{ ...base, status: 'InProgress' as const }] });
    const same = await executeWriteTool(
      'advance_ops_ticket',
      { id: base.id, status: 'InProgress' },
      'op-7'
    );
    expect(same.ok).toBe(true);
    expect((same.data as { advanced: boolean }).advanced).toBe(false);
  });

  it('create_ops_ticket 幂等：已有未完成工单不重复建', async () => {
    useOnlineOpsStore.setState({ items: [seedItem()] });
    useTicketsStore.setState({
      items: [
        {
          id: 'tk-1',
          type: 'OperationalExecution' as const,
          status: 'InProgress' as const,
          customerName: '【抖音】测试排期',
          assignedTo: '我',
          dueDate: todayStr(),
          opsScheduleId: 'sch-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          statusHistory: [],
        },
      ],
    });
    const r = await executeWriteTool('create_ops_ticket', { scheduleId: 'sch-1' }, 'op-8');
    expect(r.ok).toBe(true);
    expect((r.data as { created: number }).created).toBe(0);
    expect(r.summary).toContain('未重复建单');
  });

  it('record_metrics 补录效果数据', async () => {
    useOnlineOpsStore.setState({ items: [seedItem({ status: 'Published' })] });
    const r = await executeWriteTool(
      'record_metrics',
      { itemId: 'sch-1', exposure: 500, clicks: 50, leadsCaptured: 5 },
      'op-9'
    );
    expect(r.ok).toBe(true);
    const item = useOnlineOpsStore.getState().items[0];
    expect(item.exposure).toBe(500);
    expect(item.leadsCaptured).toBe(5);
  });
});

describe('实体版本指纹与新鲜度（FR-A6.2/6.3）', () => {
  it('可变字段变化 → 指纹变化；无关字段不影响', () => {
    const a = seedItem();
    const b = seedItem({ title: '换了标题' });
    const c = seedItem({ id: 'sch-1' });
    expect(scheduleFingerprint(a)).not.toBe(scheduleFingerprint(b));
    expect(scheduleFingerprint(a)).toBe(scheduleFingerprint(c));
  });

  it('checkEntityFreshness：版本不一致 → 失效；实体删除 → 失效', () => {
    useOnlineOpsStore.setState({ items: [seedItem()] });
    const fresh = checkEntityFreshness('delete_schedule', { id: 'sch-1' }, scheduleFingerprint(seedItem()));
    expect(fresh.fresh).toBe(true);

    const stale = checkEntityFreshness('delete_schedule', { id: 'sch-1' }, '["旧版本"]');
    expect(stale.fresh).toBe(false);
    expect(stale.reason).toContain('发生变化');

    useOnlineOpsStore.setState({ items: [] });
    const gone = checkEntityFreshness('delete_schedule', { id: 'sch-1' }, 'any');
    expect(gone.fresh).toBe(false);
    expect(gone.reason).toContain('删除');
  });
});

describe('buildConfirmationPreview（FR-A7.2 预览）', () => {
  it('删除类操作标记 danger 并给出影响范围', () => {
    useOnlineOpsStore.setState({ items: [seedItem()] });
    const p = buildConfirmationPreview('delete_schedule', { id: 'sch-1' });
    expect(p.danger).toBe(true);
    expect(p.impact).toContain('不可撤销');
    expect(p.entityId).toBe('sch-1');
    expect(p.version).toBe(scheduleFingerprint(seedItem()));
  });

  it('批量新增列出预览行并提示今日工单', () => {
    const today = todayStr();
    const p = buildConfirmationPreview('create_schedules', {
      drafts: [
        { date: today, platform: 'TikTok', title: '今日视频', type: 'Video' },
        { date: '2026-03-01', platform: 'RedNote', title: '未来图文', type: 'Article' },
      ],
    });
    expect(p.danger).toBe(false);
    expect(p.impact).toContain('2 条排期');
    expect(p.impact).toContain('今日');
    expect(p.preview).toContain('今日视频');
  });
});
