import { ALL_STANDARD_CATEGORIES, STANDARD_CATEGORY_SET } from '../config/clusters';
import { verifyImageUrl } from '../collectors/scraper';
import { GtbNewsArticle } from '../types';
import { isSimilarToAny } from './dedup';

export interface GateResult {
  passed: boolean;
  reason?: string;
  article?: GtbNewsArticle;
}

const MIN_RECAP_CHARS = 320;
const MIN_TAKEAWAYS_CHARS = 110;
const MIN_HIGHLIGHTS_COUNT = 3;

/** 匹配主流 Emoji（含国旗、键帽与 ZWJ 序列），显式保留商标/版权符号（© ® ™）及数字标点 */
const EMOJI_REGEX =
  /(?:[0-9#*]\uFE0F?\u20E3|[\u{1F1E6}-\u{1F1FF}]{2}|(?!\u00A9|\u00AE|\u2122)[\p{Extended_Pictographic}](?:[\u{1F3FB}-\u{1F3FF}]|\uFE0F|\u200D(?!\u00A9|\u00AE|\u2122)[\p{Extended_Pictographic}])*|[\uFE0F\u20E3])/gu;

/** 清洗文本中的 Emoji 并收拢多余空格，确保入库内容零 Emoji */
export function stripEmojis(text: string): string {
  if (!text) return '';
  return text
    .replace(EMOJI_REGEX, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** 若模型返回的非标词与 54 品类存在包含/关键词关系，尝试映射为标准品类 */
function mapToStandardCategories(rawIndustries: string[], fallbackText: string): string[] {
  const matched = new Set<string>();

  for (const raw of rawIndustries) {
    if (STANDARD_CATEGORY_SET.has(raw)) {
      matched.add(raw);
      continue;
    }
    const lower = raw.toLowerCase();
    const fuzzy = ALL_STANDARD_CATEGORIES.find(
      (cat) =>
        cat.name.includes(raw) ||
        raw.includes(cat.name) ||
        cat.en.toLowerCase() === lower
    );
    if (fuzzy) {
      matched.add(fuzzy.name);
    }
  }

  // 若仍为空，尝试基于标题与摘要的关键词兜底匹配 1~2 个最相关标准品类
  if (matched.size === 0 && fallbackText) {
    const lowerText = fallbackText.toLowerCase();
    for (const cat of ALL_STANDARD_CATEGORIES) {
      if (
        lowerText.includes(cat.name) ||
        cat.keywords.some((kw) => lowerText.includes(kw.toLowerCase()))
      ) {
        matched.add(cat.name);
        if (matched.size >= 2) break;
      }
    }
  }

  return Array.from(matched);
}

/**
 * 发布前硬性质量门禁：
 * 1. 字数红线（recap ≥ 320, takeaways ≥ 110, highlights ≥ 3）
 * 2. 54 标准品类白名单强校验（确保 GTB ignoredCategories === []）
 * 3. 中文标题跨天/当批次相似度去重
 * 4. 真实来源链接校验 + 配图可用性预检
 */
export async function runQualityGate(
  article: GtbNewsArticle,
  existingTitles: string[]
): Promise<GateResult> {
  // 先剥离模型偶发输出的 Emoji，再进行字数与去重校验
  const cleanTitle = stripEmojis(article.title);
  const cleanRecap = stripEmojis(article.recap);
  const cleanTakeaways = stripEmojis(article.takeaways);
  const cleanHighlights = article.highlights.map((h) => stripEmojis(h)).filter(Boolean);

  if (!cleanTitle || cleanTitle.length < 8) {
    return { passed: false, reason: 'title_too_short' };
  }

  if (!article.source_url || !/^https?:\/\//i.test(article.source_url)) {
    return { passed: false, reason: 'invalid_source_url' };
  }

  if (cleanRecap.length < MIN_RECAP_CHARS) {
    return { passed: false, reason: `recap_too_short(${cleanRecap.length})` };
  }

  if (cleanTakeaways.length < MIN_TAKEAWAYS_CHARS) {
    return { passed: false, reason: `takeaways_too_short(${cleanTakeaways.length})` };
  }

  if (cleanHighlights.length < MIN_HIGHLIGHTS_COUNT) {
    return { passed: false, reason: `highlights_too_few(${cleanHighlights.length})` };
  }

  // 严格清洗并校验 54 标准品类
  const validIndustries = mapToStandardCategories(
    article.industries,
    `${cleanTitle} ${cleanRecap}`
  );
  if (validIndustries.length === 0) {
    return { passed: false, reason: 'no_valid_standard_category' };
  }

  // 中文标题跨天 & 同批去重
  const dupCheck = isSimilarToAny(cleanTitle, existingTitles, 0.45);
  if (dupCheck.duplicate) {
    return {
      passed: false,
      reason: `duplicate_title(score=${dupCheck.score?.toFixed(2)},matched=${dupCheck.matchedTitle?.slice(0, 20)})`,
    };
  }

  // 配图可用性预检（避免防盗链坏图导致 GTB 图片脱水异常）
  const verifiedImage = await verifyImageUrl(article.imageUrl);

  const sanitized: GtbNewsArticle = {
    ...article,
    title: cleanTitle,
    recap: cleanRecap,
    highlights: cleanHighlights,
    takeaways: cleanTakeaways,
    industries: validIndustries,
    industry: validIndustries[0],
    imageUrl: verifiedImage,
    tags: {
      ...article.tags,
      products: validIndustries,
    },
  };

  return { passed: true, article: sanitized };
}
