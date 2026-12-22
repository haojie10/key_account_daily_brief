import { GtbNewsArticle } from '../types';
import { normalizeUrl } from '../store/state-store';
import { httpFetch } from '../utils/http';
import { stripEmojis } from '../quality/gate';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * 组装 GTB 平台标准四段式语义 HTML（零 Emoji、无内联样式，完全由平台 .news-content 样式接管）
 * 注意：正文中的首个 <a href="..."> 会被 GTB 服务端提取为 news.source_url；
 *       使用 <blockquote> 包裹实操启示，以穿透平台 XSS 白名单并触发专属高亮框样式。
 */
export function buildGtbArticleHtml(item: GtbNewsArticle): string {
  const title = stripEmojis(item.title);
  const recap = stripEmojis(item.recap);
  const takeaways = stripEmojis(item.takeaways);
  const sourceName = stripEmojis(item.source_name || '点击查阅海外媒体报道原文');

  const imgTag = item.imageUrl
    ? `<p><img src="${escapeHtmlAttr(item.imageUrl)}" alt="${escapeHtmlAttr(title)}" /></p>`
    : '';

  const highlightsHtml = item.highlights
    .map((h) => stripEmojis(h))
    .filter(Boolean)
    .map((h) => `<li>${h}</li>`)
    .join('');

  return `
<article>
  ${imgTag}
  <h3>核心事实深度解构</h3>
  <p>${recap}</p>

  <h3>关键数据与事实亮点</h3>
  <ul>
    ${highlightsHtml}
  </ul>

  <blockquote>
    <h4>中国外贸工厂与供应链实操启示</h4>
    <p>${takeaways}</p>
  </blockquote>

  <hr />
  <p>权威新闻来源：<a href="${escapeHtmlAttr(item.source_url)}" target="_blank" rel="noopener noreferrer">${sourceName}</a></p>
</article>`.trim();
}

export interface RemoteDedupSnapshot {
  urls: Set<string>;
  titles: string[];
}

/**
 * 拉取 GTB 线上近期已发布的资讯列表，作为本地 state.json 之外的双重去重防线
 */
export async function fetchRecentGtbNews(pageSize = 100): Promise<RemoteDedupSnapshot> {
  const apiUrl = process.env.GTB_API_URL?.replace(/\/+$/, '');
  if (!apiUrl) {
    return { urls: new Set(), titles: [] };
  }

  try {
    const res = await httpFetch(`${apiUrl}/api/news?pageSize=${pageSize}`, {
      timeoutMs: 10000,
      bypassProxy: true,
    });
    if (!res.ok) {
      console.warn(`[GTB] 拉取近期去重列表失败: HTTP ${res.status}`);
      return { urls: new Set(), titles: [] };
    }

    const data = (await res.json()) as {
      items?: Array<{ title?: string; source_url?: string }>;
      data?: Array<{ title?: string; source_url?: string }>;
    };
    const rows = Array.isArray(data)
      ? (data as Array<{ title?: string; source_url?: string }>)
      : data.items || data.data || [];

    const urls = new Set<string>();
    const titles: string[] = [];
    for (const row of rows) {
      if (row.source_url) urls.add(normalizeUrl(row.source_url));
      if (row.title) titles.push(row.title);
    }

    console.log(`[GTB] 已同步线上近期 ${titles.length} 条资讯用于远端兜底去重`);
    return { urls, titles };
  } catch (err) {
    console.warn('[GTB] 同步线上近期去重列表异常（继续使用本地去重）:', err);
    return { urls: new Set(), titles: [] };
  }
}

export interface PublishResult {
  success: boolean;
  id?: string;
  ignoredCategories?: string[];
  error?: string;
}

/**
 * 将通过质量门禁的资讯 POST 发布至 GTB /api/agent/publish
 */
export async function publishArticleToGtb(item: GtbNewsArticle): Promise<PublishResult> {
  const apiUrl = process.env.GTB_API_URL?.replace(/\/+$/, '');
  const apiKey = process.env.AGENT_API_KEY;

  if (!apiUrl || !apiKey) {
    return {
      success: false,
      error: '缺少 GTB_API_URL 或 AGENT_API_KEY 环境变量',
    };
  }

  const cleanTitle = stripEmojis(item.title);
  const cleanRecap = stripEmojis(item.recap);
  const payload = {
    type: 'article',
    title: cleanTitle,
    summary: cleanRecap.slice(0, 160) + (cleanRecap.length > 160 ? '...' : ''),
    contentHtml: buildGtbArticleHtml(item),
    region: item.region || '全球',
    country: item.country || '',
    industry: item.industry || item.industries[0] || '',
    industries: item.industries,
    tags: item.tags,
  };

  try {
    const res = await httpFetch(`${apiUrl}/api/agent/publish`, {
      method: 'POST',
      timeoutMs: 30000,
      bypassProxy: true,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    const text = await res.text();
    if (!res.ok) {
      return { success: false, error: `HTTP ${res.status}: ${text.slice(0, 300)}` };
    }

    const parsed = JSON.parse(text) as {
      success?: boolean;
      id?: string;
      ignoredCategories?: string[];
    };
    return {
      success: true,
      id: parsed.id,
      ignoredCategories: parsed.ignoredCategories || [],
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
