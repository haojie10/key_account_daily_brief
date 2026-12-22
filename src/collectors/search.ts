import Parser from 'rss-parser';
import { COUNTRY_LANGUAGE_MAP } from '../config/clusters';
import { ClusterId, PlannedQuery, RawCandidate } from '../types';
import { normalizeUrl } from '../store/state-store';
import { isWithinDays, parseDateToYmd } from '../utils/date-utils';
import { DEFAULT_BROWSER_HEADERS, httpFetch, sleep } from '../utils/http';

const rssParser = new Parser();

/**
 * 使用 SerpAPI Google News 检索最近 7 天新闻（若已配置 SERPAPI_API_KEY）
 */
async function searchViaSerpApi(
  planned: PlannedQuery,
  clusterId: ClusterId
): Promise<RawCandidate[]> {
  const apiKey = process.env.SERPAPI_API_KEY;
  if (!apiKey) return [];

  const glLower = (planned.gl || 'us').toLowerCase();
  const langCfg = COUNTRY_LANGUAGE_MAP[glLower];
  const hl = planned.hl || langCfg?.hl || 'en';

  const params = new URLSearchParams({
    engine: 'google',
    tbm: 'nws',
    tbs: 'qdr:w',
    hl,
    gl: glLower,
    q: planned.query,
    api_key: apiKey,
  });

  try {
    const res = await httpFetch(`https://serpapi.com/search.json?${params.toString()}`, {
      timeoutMs: 15000,
    });
    if (!res.ok) {
      console.warn(`[Search/SerpAPI] HTTP ${res.status} for query: ${planned.query}`);
      return [];
    }

    const data = (await res.json()) as {
      error?: string;
      news_results?: Array<Record<string, unknown>>;
    };
    if (data.error || !Array.isArray(data.news_results)) {
      if (data.error) console.warn(`[Search/SerpAPI] Error: ${data.error}`);
      return [];
    }

    const items: RawCandidate[] = [];
    for (const row of data.news_results) {
      const link = String(row.link || '').trim();
      const title = String(row.title || '').trim();
      const dateStr = row.date ? String(row.date) : undefined;
      if (!link || !title) continue;
      if (dateStr && !isWithinDays(dateStr, 10)) continue;

      const sourceObj = row.source as Record<string, unknown> | undefined;
      const sourceName =
        (sourceObj?.name as string) ||
        (typeof row.source === 'string' ? row.source : 'Overseas Media');
      const thumbObj = row.thumbnail as { src?: string } | string | undefined;
      const imageUrl = typeof thumbObj === 'string' ? thumbObj : thumbObj?.src;

      items.push({
        title,
        url: link,
        normalizedUrl: normalizeUrl(link),
        snippet: String(row.snippet || '').trim(),
        sourceName,
        originId: `serpapi:${planned.angle}`,
        originType: 'serpapi',
        publishedAt: parseDateToYmd(dateStr),
        imageUrl,
        clusterId,
        regionHint: langCfg?.region,
      });
    }
    return items;
  } catch (err) {
    console.warn(`[Search/SerpAPI] 请求异常 (${planned.angle}):`, err);
    return [];
  }
}

/**
 * 零成本兜底搜索：使用 Google News RSS（未配置 SERPAPI_API_KEY 或 SerpAPI 无结果时启用）
 */
async function searchViaGoogleNewsRss(
  planned: PlannedQuery,
  clusterId: ClusterId
): Promise<RawCandidate[]> {
  const glLower = (planned.gl || 'us').toLowerCase();
  const gl = glLower.toUpperCase();
  const langCfg = COUNTRY_LANGUAGE_MAP[glLower];
  const hl = planned.hl || langCfg?.hl || 'en';
  const ceidLang = langCfg?.ceidLang || 'en';
  const q = `${planned.query} when:7d`;
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=${encodeURIComponent(hl)}&gl=${gl}&ceid=${gl}:${encodeURIComponent(ceidLang)}`;

  try {
    const res = await httpFetch(url, {
      timeoutMs: 12000,
      headers: DEFAULT_BROWSER_HEADERS,
    });
    if (!res.ok) {
      console.warn(`[Search/GoogleNewsRSS] HTTP ${res.status} for query: ${planned.query}`);
      return [];
    }

    const xml = await res.text();
    const parsed = await rssParser.parseString(xml);
    const items: RawCandidate[] = [];

    for (const raw of (parsed.items || []).slice(0, 10)) {
      const link = (raw.link || '').trim();
      const rawTitle = (raw.title || '').trim();
      if (!link || !rawTitle) continue;

      // Google News 标题格式通常为 "Article Title - Publisher Name"
      const splitIdx = rawTitle.lastIndexOf(' - ');
      const title = splitIdx > 20 ? rawTitle.slice(0, splitIdx).trim() : rawTitle;
      const sourceName =
        splitIdx > 20 ? rawTitle.slice(splitIdx + 3).trim() : 'Google News';

      const rawDate = raw.isoDate || raw.pubDate;
      if (rawDate && !isWithinDays(rawDate, 10)) continue;

      const snippet = (raw.contentSnippet || raw.content || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 350);

      items.push({
        title,
        url: link,
        normalizedUrl: normalizeUrl(link),
        snippet,
        sourceName,
        originId: `gnews:${planned.angle}`,
        originType: 'google_news_rss',
        publishedAt: parseDateToYmd(rawDate),
        clusterId,
        regionHint: langCfg?.region,
      });
    }
    return items;
  } catch (err) {
    console.warn(`[Search/GoogleNewsRSS] 请求异常 (${planned.angle}):`, err);
    return [];
  }
}

/**
 * 执行动态规划出来的补充查询列表：有 SERPAPI_API_KEY 优先走 SerpAPI，否则自动走免费 Google News RSS
 */
export async function executePlannedSearches(
  queries: PlannedQuery[],
  clusterId: ClusterId
): Promise<RawCandidate[]> {
  const useSerpApi = Boolean(process.env.SERPAPI_API_KEY);
  const all: RawCandidate[] = [];

  for (const planned of queries) {
    let items: RawCandidate[] = [];
    if (useSerpApi) {
      items = await searchViaSerpApi(planned, clusterId);
      // 若 SerpAPI 额度耗尽或偶发失败，无缝兜底到免费 Google News RSS
      if (items.length === 0) {
        items = await searchViaGoogleNewsRss(planned, clusterId);
      }
    } else {
      items = await searchViaGoogleNewsRss(planned, clusterId);
    }
    console.log(
      `[Search] (${useSerpApi ? 'SerpAPI/fallback' : 'GoogleNewsRSS'}) [${planned.angle}] -> ${items.length} 条`
    );
    all.push(...items);
    await sleep(300);
  }

  return all;
}
