/**
 * Skill 资产完整性测试（skills/ —— WorkBuddy 侧唯一操作面）。
 *
 * skill 由 SKILL.md + references/ + scripts/ 组成；断链或引用不存在的脚本
 * 会让 Agent 在运行中才发现（最坏：指引用户跑一个不存在的命令）。这里在门禁期拦截。
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '../..');
const SKILL_DIR = path.join(ROOT, 'skills');
const SKILL_MD = fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');

/** 提取 markdown 中的相对链接（排除 http/锚点/代码块内 mermaid 图） */
function relativeLinks(md: string): string[] {
  const noCode = md.replace(/```[\s\S]*?```/g, '');
  return [...noCode.matchAll(/\]\(([^)#]+\.[a-z]+)\)/g)]
    .map((m) => m[1])
    .filter((href) => !/^https?:/.test(href));
}

describe('Skill 资产 · SKILL.md frontmatter', () => {
  it('YAML frontmatter 存在且含 name / description（WorkBuddy 注册依赖）', () => {
    const m = SKILL_MD.match(/^---\n([\s\S]*?)\n---/);
    expect(m, '缺少 YAML frontmatter').toBeTruthy();
    expect(m![1]).toMatch(/^name: \S+/m);
    expect(m![1]).toMatch(/^description: \S+/m);
  });

  it('name 与目录定位一致（zhike-leads）', () => {
    expect(SKILL_MD).toMatch(/^name: zhike-leads$/m);
  });
});

describe('Skill 资产 · 引用链接不悬空', () => {
  it('SKILL.md 内相对链接全部指向真实文件', () => {
    const broken: string[] = [];
    for (const href of relativeLinks(SKILL_MD)) {
      const target = path.resolve(SKILL_DIR, href);
      if (!fs.existsSync(target)) broken.push(href);
    }
    expect(broken, `SKILL.md 悬空链接：${broken.join(', ')}`).toEqual([]);
  });

  it('references/ 内文档的相对链接不悬空（递归一层）', () => {
    const refDir = path.join(SKILL_DIR, 'references');
    const broken: string[] = [];
    for (const f of fs.readdirSync(refDir).filter((x) => x.endsWith('.md'))) {
      const md = fs.readFileSync(path.join(refDir, f), 'utf8');
      for (const href of relativeLinks(md)) {
        const target = path.resolve(refDir, href);
        if (!fs.existsSync(target)) broken.push(`references/${f} → ${href}`);
      }
    }
    expect(broken, `references 悬空链接：${broken.join(', ')}`).toEqual([]);
  });

  it('SKILL.md 声明的脚本全部存在于 scripts/（含过时脚本标注的文件本体）', () => {
    const declared = [...SKILL_MD.matchAll(/`([a-z0-9-]+\.(?:mjs|sh))`/g)].map((m) => m[1]);
    expect(declared.length).toBeGreaterThan(0);
    const missing = declared.filter((s) => !fs.existsSync(path.join(SKILL_DIR, 'scripts', s)));
    expect(missing, `SKILL.md 引用了不存在的脚本：${missing.join(', ')}`).toEqual([]);
  });

  it('scripts/ 下全部脚本语法可解析（node --check / bash -n，不执行）', () => {
    const scriptsDir = path.join(SKILL_DIR, 'scripts');
    const files = fs.readdirSync(scriptsDir).filter((f) => f.endsWith('.mjs') || f.endsWith('.sh'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const full = path.join(scriptsDir, f);
      if (f.endsWith('.mjs')) {
        expect(() => execFileSync('node', ['--check', full], { stdio: 'pipe' }), `${f} 语法错误`).not.toThrow();
      } else {
        expect(() => execFileSync('bash', ['-n', full], { stdio: 'pipe' }), `${f} 语法错误`).not.toThrow();
      }
    }
  });
});
