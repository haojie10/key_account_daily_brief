import * as cheerio from 'cheerio';
import { RawCandidate, ScrapedArticle } from '../types';
import { DEFAULT_BROWSER_HEADERS, httpFetch } from '../utils/http';

/** 强制正文最小有效字符数：低于此阈值严禁靠 snippet 强行扩写，防止 AI 幻觉 */
export const MIN_FULLTEXT_CHARS = 500;
/** 中日韩等高信息密度文字的最小有效字符数 */
export const MIN_CJK_FULLTEXT_CHARS = 260;
const MAX_FULLTEXT_CHARS = 12000;

const CJK_CHAR_REGEX = /[\u3040-\u30ff\uac00-\ud7af\u4e00-\u9fff]/;

export function hasEnoughFulltext(text: string): boolean {
  if (!text) return false;
  const threshold = CJK_CHAR_REGEX.test(text) ? MIN_CJK_FULLTEXT_CHARS : MIN_FULLTEXT_CHARS;
  return text.length >= threshold;
}

/** 常见付费墙或拦截提示特征 */
const PAYWALL_MARKERS = [
  'subscribe to read',
  'subscription required',
  'sign in to read the full',
  'create a free account to continue',
  'enable javascript and cookies to continue',
  'just a moment...',
  'checking your browser',
  'access denied',
  '403 forbidden',
];

function looksBlockedOrPaywalled(text: string): boolean {
  const lower = text.slice(0, 1500).toLowerCase();
  const hits = PAYWALL_MARKERS.filter((m) => lower.includes(m)).length;
  // 若全文较短且命中拦截词，直接判定抓取无效
  return (text.length < 1200 && hits >= 1) || hits >= 2;
}

function isValidHttpUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveMaybeRelativeUrl(maybeUrl: string | undefined, baseUrl: string): string | undefined {
  if (!maybeUrl) return undefined;
  const trimmed = maybeUrl.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return undefined;
  }
}

/**
 * L1：直接请求原网页 + Cheerio 提取正文与高清 og:image
 */
async function scrapeWithCheerio(
  url: string
): Promise<{ text: string; ogImage?: string; finalUrl?: string }> {
  try {
    const res = await httpFetch(url, {
      timeoutMs: 12000,
      headers: DEFAULT_BROWSER_HEADERS,
    });
    if (!res.ok) {
      return { text: '' };
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      return { text: '' };
    }

    const finalUrl = res.url || url;
    const html = await res.text();
    const $ = cheerio.load(html);

    // 优先提取 og:image -> twitter:image -> 正文首张清晰图片
    let ogImage =
      $('meta[property="og:image"]').attr('content') ||
      $('meta[property="og:image:secure_url"]').attr('content') ||
      $('meta[name="twitter:image"]').attr('content') ||
      $('meta[name="twitter:image:src"]').attr('content');

    if (!ogImage) {
      $('article img, main img').each((_, el) => {
        if (ogImage) return;
        const src = $(el).attr('src') || $(el).attr('data-src');
        if (src && !/logo|icon|avatar|sprite|pixel|1x1/i.test(src)) {
          ogImage = src;
        }
      });
    }
    ogImage = resolveMaybeRelativeUrl(ogImage, finalUrl);

    // 移除无关页面噪音节点
    $(
      'script, style, noscript, iframe, nav, footer, header, aside, form, button, .ads, .advertisement, .sidebar, .related-posts, .newsletter, .cookie-banner'
    ).remove();

    let rawText = '';
    const containers = ['article', 'main', '[role="main"]', '.article-body', '.entry-content', '.post-content'];
    for (const selector of containers) {
      const candidateText = $(selector).text().replace(/\s+/g, ' ').trim();
      if (candidateText.length > rawText.length) {
        rawText = candidateText;
      }
    }

    // 回退到聚合所有实质性段落
    if (!hasEnoughFulltext(rawText)) {
      const paragraphs: string[] = [];
      $('p').each((_, el) => {
        const pText = $(el).text().replace(/\s+/g, ' ').trim();
        if (pText.length >= 40) paragraphs.push(pText);
      });
      const joined = paragraphs.join('\n');
      if (joined.length > rawText.length) {
        rawText = joined;
      }
    }

    const cleaned = rawText.slice(0, MAX_FULLTEXT_CHARS);
    if (looksBlockedOrPaywalled(cleaned)) {
      return { text: '', ogImage, finalUrl };
    }

    return { text: cleaned, ogImage, finalUrl };
  } catch {
    return { text: '' };
  }
}

/**
 * L2：Cheerio 被反爬或 JS 渲染挡住时，使用 Jina Reader 轻量穿透提取干净正文
 */
async function scrapeWithJinaReader(
  url: string
): Promise<{ text: string; ogImage?: string }> {
  try {
    const headers: Record<string, string> = {
      Accept: 'text/plain',
      'X-Return-Format': 'markdown',
    };
    if (process.env.JINA_API_KEY) {
      headers.Authorization = `Bearer ${process.env.JINA_API_KEY}`;
    }

    const jinaUrl = `https://r.jina.ai/${url}`;
    const res = await httpFetch(jinaUrl, {
      timeoutMs: 20000,
      headers,
    });
    if (!res.ok) {
      return { text: '' };
    }

    const md = await res.text();
    // 尝试从 Markdown 中回退提取首张有效配图
    const imgMatch = md.match(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/);
    const fallbackImg =
      imgMatch?.[1] && !/logo|icon|avatar|badge|pixel/i.test(imgMatch[1])
        ? imgMatch[1]
        : undefined;

    // 剔除 Markdown 元信息头与大段导航链接噪音，保留纯正文
    const bodyStart = md.indexOf('Markdown Content:');
    const contentPart = bodyStart >= 0 ? md.slice(bodyStart + 'Markdown Content:'.length) : md;
    const cleaned = contentPart
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_FULLTEXT_CHARS);

    if (looksBlockedOrPaywalled(cleaned)) {
      return { text: '', ogImage: fallbackImg };
    }

    return { text: cleaned, ogImage: fallbackImg };
  } catch {
    return { text: '' };
  }
}

/**
 * 两级正文抓取（L1 Cheerio → L2 Jina Reader）
 * 宁缺毋滥：若两级均不足 500 字符，返回 null 直接淘汰
 */
export async function scrapeArticle(candidate: RawCandidate): Promise<ScrapedArticle | null> {
  // Google News 跳板链接直接优先走 Jina Reader，避免被 Google 同意页拦截
  const isGoogleNewsRedirect = candidate.url.includes('news.google.com/');

  let bestImage = isValidHttpUrl(candidate.imageUrl) ? candidate.imageUrl : undefined;

  if (!isGoogleNewsRedirect) {
    const l1 = await scrapeWithCheerio(candidate.url);
    if (isValidHttpUrl(l1.ogImage)) {
      bestImage = l1.ogImage;
    }
    if (hasEnoughFulltext(l1.text)) {
      return {
        candidate,
        fullText: l1.text,
        ogImage: bestImage,
        scrapeMethod: 'cheerio',
      };
    }
  }

  // L1 失败或不足阈值，升级至 L2 Jina Reader 穿透
  const l2 = await scrapeWithJinaReader(candidate.url);
  if (!bestImage && isValidHttpUrl(l2.ogImage)) {
    bestImage = l2.ogImage;
  }
  if (hasEnoughFulltext(l2.text)) {
    return {
      candidate,
      fullText: l2.text,
      ogImage: bestImage,
      scrapeMethod: 'jina',
    };
  }

  return null;
}

/**
 * 发布前配图可用性预检：确认图片链接可正常访问且为图片类型，避免 GTB 图片脱水失败
 */
export async function verifyImageUrl(imageUrl: string | undefined): Promise<string | undefined> {
  if (!isValidHttpUrl(imageUrl)) return undefined;
  try {
    const res = await httpFetch(imageUrl!, {
      method: 'HEAD',
      timeoutMs: 8000,
      headers: { 'User-Agent': DEFAULT_BROWSER_HEADERS['User-Agent'] },
    });
    if (!res.ok) return undefined;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.startsWith('image/')) return undefined;
    return imageUrl;
  } catch {
    return undefined;
  }
}
