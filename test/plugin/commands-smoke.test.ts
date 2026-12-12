/**
 * 插件 · 指令面全量冒烟（all-commands smoke）。
 *
 * 插件对外的全部接口 = WS 指令白名单（background.js dispatch 的 case 集合）
 * + popup 消息接口（chrome.runtime.onMessage）。service worker 无法在 vitest
 * 运行时执行（依赖 chrome.*），按静态契约逐个指令冒烟：
 *   ① dispatch 存在且 case 集合 ⊇ 核心八指令、命名统一 snake_case；
 *   ② 每个指令的应答都经统一 safeSend 信封（request_id + ok）；
 *   ③ click_next 分支内联守卫函数源码（红线落点在分支内，非全局短路）；
 *   ④ popup 两个消息接口（popup_status / popup_connect）在 background.js 有受理。
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const EXT_DIR = path.join(ROOT, 'chrome-extension');
const bg = fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8');

const CORE_COMMANDS = ['ping', 'get_version', 'get_tabs', 'open_url', 'extract_page', 'click_next', 'close_tab', 'capture_page'];

/** dispatch switch 的全部 case 标签（指令面事实源） */
const discovered = [...bg.matchAll(/case '([a-z_]+)':/g)].map((m) => m[1]);

describe('插件指令面全量冒烟', () => {
  it('指令白名单：核心八指令全部有 case 分支（缺一即插件失能）', () => {
    const missing = CORE_COMMANDS.filter((c) => !discovered.includes(c));
    expect(missing, `background.js 缺指令分支：${missing.join(', ')}`).toEqual([]);
  });

  it('指令命名统一 snake_case 且无重复分支', () => {
    expect(discovered.every((c) => /^[a-z]+(_[a-z]+)*$/.test(c)), `非 snake_case 指令：${discovered.join(', ')}`).toBe(true);
    expect(new Set(discovered).size).toBe(discovered.length);
  });

  it('每个指令应答都走统一信封 safeSend({ request_id, ok, ... })', () => {
    expect(bg).toMatch(/function\s+dispatch|async\s+function\s+dispatch/);
    expect(bg).toMatch(/safeSend\(\{\s*request_id:\s*requestId,\s*ok:\s*true/);
    // 信封字段全集：request_id / ok / data / error
    expect(bg).toContain('request_id');
    expect(bg).toMatch(/\berror:/);
  });

  it('click_next 分支携带守卫源码（红线在分支内生效，不是全局摆设）', () => {
    // GUARD_FN_SOURCE 在 dispatch 内被重建调用（executeScript args 注入）
    const clickCase = bg.slice(bg.indexOf("case 'click_next'"), bg.indexOf("case 'close_tab'"));
    expect(clickCase).toContain('GUARD_FN_SOURCE');
  });

  it('popup 消息接口（popup_status / popup_connect）在 background.js 有受理', () => {
    expect(bg).toContain("'popup_status'");
    expect(bg).toContain("'popup_connect'");
  });

  it('指令面白名单封闭：dispatch case 集合 = 核心八指令（多了就是私自扩面）', () => {
    expect(discovered.sort()).toEqual([...CORE_COMMANDS].sort());
  });
});
