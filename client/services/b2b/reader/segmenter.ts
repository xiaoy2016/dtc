/**
 * 分句与段落聚合（T-05-012..015，修 N11/N12）。
 * - 行长下限 8→6（短公司名不再整行丢失）
 * - 去重 key 用整段 FNV-1a hash（不再 60 字前缀碰撞）
 */

/** 全半角/空白归一（T-05-023/062） */
export function normalizeText(text: string): string {
  return text
    .replace(/\u3000/g, ' ')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[：；，。！？（）【】「」『』、]/g, (c) => {
      const map: Record<string, string> = {
        '：': ':', '；': ';', '，': ',', '。': '.', '！': '!', '？': '?',
        '（': '(', '）': ')', '【': '[', '】': ']', '「': '"', '」': '"', '『': '"', '』': '"', '、': ',',
      };
      return map[c] ?? c;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** FNV-1a 32 位 hash（T-05-015） */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * 句边界切分（T-05-012/013）：中文标点/英文句号/换行/分号；
 * 最短 6 字（修 N11 的 8 字下限），最长 200 字（超长切首句语义段）。
 */
export function splitSentences(text: string, opts: { min?: number; max?: number } = {}): string[] {
  const min = opts.min ?? 6;
  const max = opts.max ?? 200;
  const out: string[] = [];
  for (const raw of text.split(/[\n。！？!?；;]+/)) {
    const s = normalizeText(raw);
    if (!s) continue;
    if (s.length < min) continue;
    if (s.length <= max) {
      out.push(s);
      continue;
    }
    // 超长：按 200 字滑窗粗切（保首尾完整词边界从简）
    for (let i = 0; i < s.length; i += max) {
      const piece = s.slice(i, i + max).trim();
      if (piece.length >= min) out.push(piece);
    }
  }
  return out;
}

/** 段落聚合：相邻短句合并 ≤maxLen（T-05-014） */
export function mergeParagraphs(sentences: string[], maxLen = 300): string[] {
  const out: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (!buf) {
      buf = s;
      continue;
    }
    if (buf.length + s.length + 1 <= maxLen) {
      buf = `${buf} ${s}`;
    } else {
      out.push(buf);
      buf = s;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/** hash 去重（保持插入顺序） */
export function dedupeByHash(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    const h = fnv1a(l);
    if (seen.has(h)) continue;
    seen.add(h);
    out.push(l);
  }
  return out;
}
