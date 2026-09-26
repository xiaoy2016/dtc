/**
 * 购买信号词表（reader 侧唯一来源，T-05-043 协同）。
 * b2b.ts 的 SIGNAL_KEYWORDS 为 V2 历史副本；V3 新代码一律引用此处。
 */
export const SIGNAL_WORDS: Array<{ key: string; words: string[] }> = [
  { key: 'bid', words: ['招标', '投标', '中标', '开标', '评标', '询价', '竞标', '采购公告', '竞争性', '单一来源', '磋商'] },
  { key: 'recruit', words: ['招聘', '诚聘', '急聘', '社招', '校招', '急招', '高薪', '岗位'] },
  { key: 'finance', words: ['融资', '获得投资', 'Pre-A', 'A轮', 'B轮', 'C轮', 'D轮', '天使轮', '战略融资', '股权融资', 'IPO', '上市', '新三板'] },
  { key: 'new', words: ['新注册', '新成立', '新设', '登记成立', '工商注册'] },
];

/** 命中一个段落里的全部信号 key */
export function hitSignals(text: string): string[] {
  const out: string[] = [];
  for (const sig of SIGNAL_WORDS) {
    if (sig.words.some((w) => text.includes(w))) out.push(sig.key);
  }
  return out;
}
