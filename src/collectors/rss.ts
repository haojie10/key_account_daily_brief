import Parser from 'rss-parser';
import { ClusterId, RawCandidate, RssFeedConfig } from '../types';
import { normalizeUrl } from '../store/state-store';
import { isWithinDays, parseDateToYmd } from '../utils/date-utils';
import { DEFAULT_BROWSER_HEADERS, httpFetch } from '../utils/http';

const rssParser = new Parser({
  customFields: {
    item: [
      ['media:content', 'mediaContent'],
      ['media:thumbnail', 'mediaThumbnail'],
    ],
  },
});

const MAX_RSS_AGE_DAYS = 10;

export interface RssFetchResult {
  feedId: string;
  ok: boolean;
  items: RawCandidate[];
  error?: string;
}

function extractImageFromRssItem(item: Record<string, unknown>): string | undefined {
  const enclosure = item.enclosure as { url?: string; type?: string } | undefined;
  if (enclosure?.url && (!enclosure.type || enclosure.type.startsWith('image/'))) {
    return enclosure.url;
  }

  const mediaContent = item.mediaContent as { $?: { url?: string } } | undefined;
  if (mediaContent?.$?.url) return mediaContent.$.url;

  const mediaThumb = item.mediaThumbnail as { $?: { url?: string } } | undefined;
  if (mediaThumb?.$?.url) return mediaThumb.$.url;

  const html = String(item.content || item['content:encoded'] || '');
  const imgMatch = html.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
  return imgMatch?.[1];
}

/**
 * 通过统一 httpFetch 拉取并解析单个 RSS/Atom 源（支持代理与超时控制）
 */
export async function fetchSingleRssFeed(
  feed: RssFeedConfig,
  clusterId: ClusterId | 'cross_retail',
  maxItemsPerFeed = 15
): Promise<RssFetchResult> {
  try {
    const res = await httpFetch(feed.url, {
      timeoutMs: 12000,
      headers: {
        ...DEFAULT_BROWSER_HEADERS,
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });

    if (!res.ok) {
      return { feedId: feed.id, ok: false, items: [], error: `HTTP ${res.status}` };
    }

    const rawXml = await res.text();
    // 兼容部分海外老旧行业媒体 RSS 中未转义的裸 "&" 字符，避免严格 XML 解析器报错
    const xml = rawXml.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
    const parsed = await rssParser.parseString(xml);
    const results: RawCandidate[] = [];

    for (const rawItem of parsed.items || []) {
      const link = (rawItem.link || '').trim();
      const title = (rawItem.title || '').trim();
      if (!link || !title) continue;

      const rawDate = rawItem.isoDate || rawItem.pubDate;
      // 保留近 10 天内的新闻；无日期的 RSS 条目跳过，防止归档旧闻刷屏
      if (rawDate && !isWithinDays(rawDate, MAX_RSS_AGE_DAYS)) {
        continue;
      }

      const snippet = (rawItem.contentSnippet || rawItem.summary || rawItem.content || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 400);

      results.push({
        title,
        url: link,
        normalizedUrl: normalizeUrl(link),
        snippet,
        sourceName: feed.name,
        originId: `rss:${feed.id}`,
        originType: 'rss',
        publishedAt: parseDateToYmd(rawDate),
        imageUrl: extractImageFromRssItem(rawItem as unknown as Record<string, unknown>),
        clusterId,
        regionHint: feed.regionHint,
      });

      if (results.length >= maxItemsPerFeed) break;
    }

    return { feedId: feed.id, ok: true, items: results };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { feedId: feed.id, ok: false, items: [], error: msg };
  }
}

/**
 * 并发拉取一组 RSS 源（自动跳过处于冷却期的源）
 */
export async function fetchRssFeeds(
  feeds: RssFeedConfig[],
  clusterId: ClusterId | 'cross_retail',
  isCooldown?: (sourceId: string) => boolean
): Promise<{ candidates: RawCandidate[]; feedResults: RssFetchResult[] }> {
  const activeFeeds = feeds.filter((f) => {
    const sourceId = `rss:${f.id}`;
    if (isCooldown?.(sourceId)) {
      console.log(`[RSS] 跳过冷却期源: ${f.name} (${f.id})`);
      return false;
    }
    return true;
  });

  const feedResults = await Promise.all(
    activeFeeds.map((feed) => fetchSingleRssFeed(feed, clusterId))
  );

  const candidates: RawCandidate[] = [];
  for (const r of feedResults) {
    if (r.ok) {
      candidates.push(...r.items);
    } else {
      console.warn(`[RSS] 源拉取失败 ${r.feedId}: ${r.error}`);
    }
  }

  return { candidates, feedResults };
}
