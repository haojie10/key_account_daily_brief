import { RawCandidate } from '../types';

/**
 * 提取中英混合标题特征集合：
 * - 中文连续片段拆为 2-gram（解决原项目按空格分词对中文标题失效的问题）
 * - 英文/数字按单词提取（长度 ≥ 2）
 */
export function extractTitleFeatures(title: string): Set<string> {
  const features = new Set<string>();
  const lower = title.toLowerCase();

  // 英文与数字单词
  const enWords = lower.match(/[a-z0-9]{2,}/g) || [];
  for (const w of enWords) {
    features.add(w);
  }

  // 中文连续字块提取 2-gram
  const zhBlocks = lower.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const block of zhBlocks) {
    for (let i = 0; i < block.length - 1; i++) {
      features.add(block.slice(i, i + 2));
    }
  }

  return features;
}

/** 计算两个标题的特征重合率（Overlap Coefficient） */
export function titleSimilarity(a: string, b: string): number {
  const setA = extractTitleFeatures(a);
  const setB = extractTitleFeatures(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap += 1;
  }
  return overlap / Math.min(setA.size, setB.size);
}

/** 判断新标题是否与历史标题列表雷同 */
export function isSimilarToAny(
  title: string,
  existingTitles: string[],
  threshold = 0.45
): { duplicate: boolean; matchedTitle?: string; score?: number } {
  for (const existing of existingTitles) {
    const score = titleSimilarity(title, existing);
    if (score >= threshold) {
      return { duplicate: true, matchedTitle: existing, score };
    }
  }
  return { duplicate: false };
}

/** 前置候选池去重：按规范化 URL 精确去重 + 英文原标题高相似度去重 */
export function deduplicateCandidates(
  candidates: RawCandidate[],
  remoteKnownUrls: Set<string>,
  hasSeenLocally: (url: string) => boolean
): RawCandidate[] {
  const seenUrl = new Set<string>();
  const kept: RawCandidate[] = [];
  const keptTitles: string[] = [];

  for (const c of candidates) {
    if (seenUrl.has(c.normalizedUrl)) continue;
    if (remoteKnownUrls.has(c.normalizedUrl)) continue;
    if (hasSeenLocally(c.url)) continue;

    // 英文原标题相似度 ≥ 0.65 视为同一事件的不同媒体通稿，前置去重
    if (isSimilarToAny(c.title, keptTitles, 0.65).duplicate) continue;

    seenUrl.add(c.normalizedUrl);
    keptTitles.push(c.title);
    kept.push(c);
  }

  return kept;
}
