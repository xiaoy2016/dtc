/**
 * Skill ↔ MCP 契约测试（tool-parity 的文档侧）。
 *
 * skills/SKILL.md 是 Agent 的「能力地图 + 全景索引」，references/tools.md 自称
 * 48 全量工具索引。任何一侧与 client/mcp/api/tools 源码漂移，Agent 就会按文档
 * 调不存在的工具。这里以工具面源码为事实源，锁文档不漂移。
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

/** 事实源：client/mcp/api/tools/*.ts 中注册的全部 zhike_* 工具名 */
function registryToolNames(): Set<string> {
  const dir = path.join(ROOT, 'client/mcp/api/tools');
  const names = new Set<string>();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/name: '(zhike_[a-z0-9_]+)'/g)) names.add(m[1]);
  }
  return names;
}

/** 文档侧：SKILL.md 与 references/tools.md 中出现的 zhike_* 名称。
 * 只取反引号包裹的独立引用；跳过斜杠缩写（`zhike_list/get/...`）、通配符（`zhike_ext_*`）
 * 与已退役提示性提及（SKILL.md 刻意警告「不要调」的旧工具名）。 */
const RETIRED_DOC_MENTIONS = new Set([
  'zhike_list_b2b_companies', 'zhike_import_b2b_company', // v20 删除，SKILL.md 留警告
  'zhike_rpa_start', 'zhike_screenshot', 'zhike_ocr_recognize', // 2026-12 架构改造删除，SKILL.md 留警告
]);
function documentedToolNames(): Set<string> {
  const files = [path.join(ROOT, 'skills/SKILL.md'), path.join(ROOT, 'skills/references/tools.md')];
  const names = new Set<string>();
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const span of text.matchAll(/`([^`]+)`/g)) {
      const content = span[1];
      if (content.includes('/') || content.includes('*') || content.endsWith('_')) continue;
      for (const m of content.matchAll(/zhike_[a-z0-9_]+/g)) names.add(m[0]);
    }
  }
  for (const r of RETIRED_DOC_MENTIONS) names.delete(r);
  return names;
}

describe('Skill ↔ MCP 工具契约', () => {
  const registry = registryToolNames();

  it('工具面事实源非空且为 48（与 SKILL.md 能力地图声明的「48 工具」一致）', () => {
    expect(registry.size).toBe(48);
  });

  it('SKILL.md 声明的总数与事实源一致（改工具面必须同步改文档）', () => {
    const skill = fs.readFileSync(path.join(ROOT, 'skills/SKILL.md'), 'utf8');
    expect(skill).toContain('48 个');
    expect(skill).toContain('48 工具');
  });

  it('references/tools.md 覆盖注册表全部工具（全景索引不漏项；详述节允许省略 zhike_ 前缀）', () => {
    const toolsMd = fs.readFileSync(path.join(ROOT, 'skills/references/tools.md'), 'utf8');
    const missing = [...registry].filter((n) => {
      const bare = n.replace(/^zhike_/, '');
      return !toolsMd.includes(n) && !toolsMd.includes(`\`${bare}\``) && !toolsMd.includes(`**\`${bare}\`**`) && !toolsMd.includes(`- \`${bare}\``);
    });
    expect(missing, `references/tools.md 缺失工具：${missing.join(', ')}`).toEqual([]);
  });

  it('文档中出现的 zhike_* 全部真实存在于注册表（防文档先写了不存在的工具）', () => {
    const documented = documentedToolNames();
    const ghost = [...documented].filter((n) => !registry.has(n));
    expect(ghost, `文档引用了工具面不存在的工具：${ghost.join(', ')}`).toEqual([]);
  });

  it('已退役的旧通道工具不得回魂（RPA/截图/OCR/B2B，2026-12 做减法）', () => {
    for (const gone of ['zhike_rpa_start', 'zhike_screenshot', 'zhike_ocr_recognize', 'zhike_list_b2b_companies', 'zhike_import_b2b_company']) {
      expect(registry.has(gone), `${gone} 已退役，不得重新出现在工具面`).toBe(false);
    }
  });
});
