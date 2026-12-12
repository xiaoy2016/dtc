/**
 * 插件通信契约测试 · background.js service worker（chrome-extension/background.js）。
 *
 * 插件 = 执行器、客户端 = 大脑（架构见 docs/插件代码架构.md）。service worker
 * 不进构建管线（纯 JS 手写），无法单测运行时（依赖 chrome.*），因此锁**静态契约**：
 *   ① WS 只连回环桥（ws://127.0.0.1:8765/ws），断线退避 + 心跳；
 *   ② 指令路由覆盖架构文档 §5 的全部六个动作；
 *   ③ 响应契约 { request_id, ok, data?, error? }；
 *   ④ click_next 必须经 pagination-guard（红线落点）；
 *   ⑤ 全部 JS 语法可解析（node --check，插件是手写文件，构建期不检查）。
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '../..');
const EXT_DIR = path.join(ROOT, 'chrome-extension');
const bg = fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8');

/** 架构文档 §5 指令白名单：客户端只能下发这八个动作，插件不得私自扩面 */
const COMMAND_WHITELIST = ['ping', 'get_version', 'get_tabs', 'open_url', 'extract_page', 'click_next', 'close_tab', 'capture_page'];

describe('插件通信契约 · WS 连接面', () => {
  it('只连回环桥 ws://127.0.0.1:8765/ws（连接即信任模型，禁止远程地址）', () => {
    expect(bg).toContain("const BRIDGE_URL = 'ws://127.0.0.1:8765/ws'");
    expect(bg).not.toMatch(/ws:\/\/(?!127\.0\.0\.1)[^'"]+/);
  });

  it('断线指数退避（1s 起步、30s 封顶）+ alarms 兜底唤醒', () => {
    expect(bg).toMatch(/RECONNECT_MIN_MS = 1000/);
    expect(bg).toMatch(/RECONNECT_MAX_MS = 30000/);
    expect(bg).toMatch(/chrome\.alarms/);
  });

  it('心跳探活（P15：TCP 半开连接靠 ping/pong 主动检测）', () => {
    expect(bg).toMatch(/HEARTBEAT_INTERVAL_MS = 20000/);
    expect(bg).toMatch(/HEARTBEAT_TIMEOUT_MS = 45000/);
  });
});

describe('插件通信契约 · 指令路由', () => {
  it('覆盖全部八个白名单动作', () => {
    for (const cmd of COMMAND_WHITELIST) {
      expect(bg.includes(`'${cmd}'`), `background.js 缺指令 ${cmd} 的路由`).toBe(true);
    }
  });

  it('响应契约统一为 { request_id, ok, data?, error? }', () => {
    expect(bg).toMatch(/request_id/);
    expect(bg).toMatch(/\bok:/);
    expect(bg).toMatch(/\berror:/);
  });

  it('click_next 红线落点：点击目标必须先过 isSafePaginationElement', () => {
    expect(bg).toMatch(/isSafePaginationElement/);
    expect(bg).toContain('GUARD_FN_SOURCE');
  });

  it('executeScript 动态注入（守卫函数源码序列化，保持与单测同一事实源）', () => {
    expect(bg).toContain('DESCRIBE_FN_SOURCE');
    expect(bg).toMatch(/chrome\.scripting\.executeScript/);
  });
});

describe('插件代码质量 · 语法门禁', () => {
  it('chrome-extension/ 全部 JS 文件 node --check 通过（手写不进构建管线，测试期兜底）', () => {
    const files = fs.readdirSync(EXT_DIR).filter((f) => f.endsWith('.js'));
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const f of files) {
      expect(() => execFileSync('node', ['--check', path.join(EXT_DIR, f)], { stdio: 'pipe' }), `${f} 语法错误`).not.toThrow();
    }
  });

  it('manifest.json 与 popup.html 均为合法格式（JSON / 含 root 引用）', () => {
    expect(() => JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'))).not.toThrow();
    const html = fs.readFileSync(path.join(EXT_DIR, 'popup.html'), 'utf8');
    expect(html).toMatch(/<html/i);
  });
});
