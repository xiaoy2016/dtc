/**
 * 插件契约测试 · MV3 manifest（chrome-extension/ —— 当前唯一插件实例）。
 *
 * 插件架构见 docs/插件代码架构.md。manifest 是插件与宿主的静态契约：
 *   - MV3 + module service worker（后台常驻 WS 客户端）
 *   - 动态注入原则：manifest 不预注册 content_scripts（提取脚本由客户端指令驱动 executeScript）
 *   - 权限最小面：tabs/storage/alarms/scripting；host <all_urls>（采集通道需要）
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const EXT_DIR = path.join(ROOT, 'chrome-extension');
const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8')) as Record<string, any>;

describe('插件 manifest 契约', () => {
  it('manifest_version = 3（MV3，service worker 常驻模型）', () => {
    expect(manifest.manifest_version).toBe(3);
  });

  it('基础字段齐全：name / version（semver）/ description', () => {
    expect(manifest.name).toBe('智客采集助手');
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.description).toContain('采集');
  });

  it('background 为 module service worker 且文件存在', () => {
    expect(manifest.background?.service_worker).toBe('background.js');
    expect(manifest.background?.type).toBe('module');
    expect(fs.existsSync(path.join(EXT_DIR, manifest.background.service_worker))).toBe(true);
  });

  it('popup 入口文件存在（html + 对应 js）', () => {
    const popup = manifest.action?.default_popup;
    expect(popup).toBe('popup.html');
    expect(fs.existsSync(path.join(EXT_DIR, popup))).toBe(true);
    const popupJs = popup.replace(/\.html$/, '.js');
    expect(fs.existsSync(path.join(EXT_DIR, popupJs))).toBe(true);
  });

  it('权限最小面：不超出 tabs/storage/alarms/scripting', () => {
    const allowed = new Set(['tabs', 'storage', 'alarms', 'scripting']);
    const extra = (manifest.permissions as string[]).filter((p) => !allowed.has(p));
    expect(extra, `出现未审批权限：${extra.join(', ')}`).toEqual([]);
  });

  it('host_permissions 仅 <all_urls>（采集通道按 tabs 动态注入，不做子域枚举）', () => {
    expect(manifest.host_permissions).toEqual(['<all_urls>']);
  });

  it('不预注册 content_scripts（提取脚本必须经 executeScript 指令驱动，见架构文档 §4）', () => {
    expect(manifest.content_scripts).toBeUndefined();
  });

  it('background.js 引用的全部本地模块文件存在（module import 断链即插件失联）', () => {
    const bg = fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8');
    const imports = [...bg.matchAll(/from '(\.\/[^']+)'/g)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    const missing = imports.filter((rel) => !fs.existsSync(path.join(EXT_DIR, rel)));
    expect(missing, `background.js 缺失模块：${missing.join(', ')}`).toEqual([]);
  });
});
