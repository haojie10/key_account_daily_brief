import { GtbNewsArticle } from '../types';
import { normalizeUrl } from '../store/state-store';
import { httpFetch } from '../utils/http';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * 组装 GTB 平台标准四段式 HTML（完全对齐 raw-to-gtb-news / publish-news.js 规范）
 * 注意：正文中的首个 <a href="..."> 会被 GTB 服务端提取为 news.source_url
 */
export function buildGtbArticleHtml(item: GtbNewsArticle): string {
  const imgTag = item.imageUrl
    ? `<p><img src="${escapeHtmlAttr(item.imageUrl)}" alt="${escapeHtmlAttr(item.title)}" style="max-width:100%; border-radius:8px; margin-bottom:20px;" /></p>`
    : '';

  const highlightsHtml = item.highlights
    .map((h) => `<li style="line-height: 1.7; margin-bottom: 6px;">${h}</li>`)
    .join('');

  return `
<div class="gtb-news-article">
  ${imgTag}
  <h3>📌 核心事实深度解构 (Recap)</h3>
  <p style="line-height: 1.8; color: var(--color-text); font-size: 1.05rem;">${item.recap}</p>

  <h3>📊 关键数据与事实亮点 (Highlights)</h3>
  <ul>
    ${highlightsHtml}
  </ul>

  <div style="background: rgba(255, 100, 30, 0.04); border-left: 4px solid var(--color-accent, #ff641e); padding: 16px 20px; border-radius: 4px; margin: 24px 0;">
    <h4 style="margin: 0 0 8px 0; color: var(--color-accent, #ff641e);">💡 中国外贸工厂与供应链实操启示 (Takeaways)</h4>
    <p style="margin: 0; line-height: 1.7; font-size: 0.95rem;">${item.takeaways}</p>
  </div>

  <p style="font-size: 0.85rem; color: #888; margin-top: 24px;">
    🔗 权威新闻来源：<a href="${escapeHtmlAttr(item.source_url)}" target="_blank" rel="noopener noreferrer" style="color: var(--color-accent, #ff641e); text-decoration: underline;">${item.source_name || '点击查阅海外媒体报道原文'} ↗</a>
  </p>
</div>`.trim();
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

  const payload = {
    type: 'article',
    title: item.title,
    summary: item.recap.slice(0, 160) + (item.recap.length > 160 ? '...' : ''),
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
