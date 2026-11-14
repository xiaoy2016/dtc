/**
 * B端企业获客流水线 · ① 画像（存储）：AI 生成在渲染层完成（与 C 端同架构），此处只管持久化。
 */

import { b2bIcpGet, b2bIcpReplace, type B2bIcpRow } from '../sqlite';
import type { B2bIcpProfile } from '../../shared/contract';
import { uid } from './shared';

export function b2bIcpGetProfile(): B2bIcpProfile | null {
  return b2bIcpGet();
}

export function b2bIcpSave(profile: B2bIcpProfile): B2bIcpProfile {
  if (!profile.industry || !profile.industry.trim()) throw new Error('行业不能为空');
  if (!Array.isArray(profile.keywords) || profile.keywords.length === 0) {
    throw new Error('关键词不能为空，请至少填写一个');
  }
  const row: B2bIcpRow = {
    id: profile.id || uid('icp'),
    industry: (profile.industry || '').slice(0, 80),
    productLine: (profile.productLine || '').slice(0, 200),
    keywords: (profile.keywords || []).slice(0, 15),
    regions: (profile.regions || []).slice(0, 5),
    sizeHint: (profile.sizeHint || '').slice(0, 80),
    rawInput: (profile.rawInput || '').slice(0, 4000),
    createdAt: profile.createdAt || new Date().toISOString(),
  };
  return b2bIcpReplace(row);
}
