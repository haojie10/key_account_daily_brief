import { ClusterConfig, GtbNewsArticle, ScrapedArticle } from '../types';
import { ALL_STANDARD_CATEGORIES, getCategoriesByCluster } from '../config/clusters';
import { getBeijingDateStr, isWithinDays } from '../utils/date-utils';
import { getDeepSeekClient, getDeepSeekModel } from './client';

const ALL_54_CATEGORY_NAMES = ALL_STANDARD_CATEGORIES.map((c) => c.name);

interface RawWriterResponse {
  isValid?: boolean;
  rejectReason?: string;
  title?: string;
  recap?: string;
  highlights?: string[];
  takeaways?: string;
  industries?: string[];
  region?: string;
  country?: string;
  countries?: string[];
  published_date?: string;
  companies?: string[];
  regions?: string[];
}

/**
 * 按 GTB report-news / raw-to-gtb-news 规范生成四段式深度中文外贸资讯。
 * 硬约束：严禁编造原文未出现的数据；品类标签严格限定于 54 个标准行业名。
 */
export async function writeGtbArticle(
  scraped: ScrapedArticle,
  cluster: ClusterConfig
): Promise<{ article: GtbNewsArticle | null; rejectReason?: string }> {
  const { candidate, fullText, ogImage } = scraped;
  const clusterCategories = getCategoriesByCluster(cluster.id);
  const todayStr = getBeijingDateStr();
  const isOlderThan7Days = candidate.publishedAt ? !isWithinDays(candidate.publishedAt, 7) : false;

  const prompt = `你是 GlobalTradeBuddy（GTB）平台的首席外贸产业分析师。请基于下方【真实海外新闻原文】，撰写一篇面向中国出口工厂与外贸从业者的深度中文行业资讯。

【元信息】
- 原文标题：${candidate.title}
- 媒体来源：${candidate.sourceName}
- 原文链接：${candidate.url}
- 报道日期：${candidate.publishedAt || todayStr}${isOlderThan7Days ? '（注意：超过 7 天，请在 recap 开头显式注明报道日期）' : ''}
- 当前轮换行业簇：${cluster.name}（优先参考品类：${clusterCategories.join('、')}）

【54 个 GTB 标准品类白名单（industries 字段必须 100% 逐字匹配下方名称，严禁自创任何新词）】
${ALL_54_CATEGORY_NAMES.join('、')}

【质量与防幻觉红线（强制遵守）】
1. 事实零编造：只能基于【原文】中的真实事实、金额、百分比、门店数、时间节点、高管/协会表态进行专业整合，严禁臆造原文未提及的数字或细节。
2. 主动拒稿机制：如果原文内容空洞、仅为营销软文/目录页、无法支撑 400 字以上实质性解析，或与外贸制造/零售渠道/国际贸易供应链完全无关，请将 "isValid" 设为 false 并说明 "rejectReason"。
3. title：简练专业的中文标题（20~38 字），突出核心企业/终端渠道/政策事件与商业信号。
4. recap：**严格 400~500 字中文**，深入解构事件完整脉络、关键财务/运营/市场数据、高管表态或行业背景，分段清晰或连贯扎实，信息密度高。
5. highlights：**3~5 条**关键数据、核心事实或重要时间节点（字符串数组，每条 20~60 字）。
6. takeaways：**严格 150~200 字中文**，给中国外贸工厂与出口商的实操启示，必须落到具体维度：选品开发方向、BOM 成本/工艺优化、认证合规、关税规避或与海外大买家/渠道的谈判切入点。
7. industries：从【54 个 GTB 标准品类白名单】中挑选 1~5 个最贴合的品类（如果是综合商超/零售巨头战略级动态，可关联其涉及的多个品类）。
8. 地理字段：
   - region：取值为 ["欧洲", "北美", "亚太", "拉美", "中东", "非洲", "大洋洲", "全球"] 之一；
   - country：主国家中文名（如 "美国"、"德国"、"英国"、"法国"、"荷兰"、"波兰"、"加拿大"、"全球"）；
   - countries：涉及国家中文名数组（1~4 个）。
9. companies：新闻涉及的核心企业、零售商、分销商或品牌名称数组（优先英文原名，如 ["Home Depot", "Rexel"]）。
10. 零 Emoji 与克制文风：title、recap、highlights、takeaways 严禁出现任何 Emoji、颜文字或装饰性图标符号，保持严肃商业媒体与产业研报的客观克制文风。

请返回严格 JSON：
{
  "isValid": true,
  "rejectReason": "",
  "title": "...",
  "recap": "...",
  "highlights": ["...", "...", "..."],
  "takeaways": "...",
  "industries": ["标准品类名1", "标准品类名2"],
  "region": "北美",
  "country": "美国",
  "countries": ["美国"],
  "published_date": "${candidate.publishedAt || todayStr}",
  "companies": ["Company A"],
  "regions": ["美国"]
}

【海外新闻原文（已截断至 10000 字符）】
${fullText.slice(0, 10000)}`;

  try {
    const client = getDeepSeekClient();
    const completion = await client.chat.completions.create({
      model: getDeepSeekModel(),
      temperature: 0.3,
      max_tokens: 2600,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    });

    const raw = completion.choices[0]?.message?.content || '{}';
    const data = JSON.parse(raw) as RawWriterResponse;

    if (!data.isValid) {
      return {
        article: null,
        rejectReason: data.rejectReason || 'ai_marked_invalid',
      };
    }

    const industries = Array.isArray(data.industries)
      ? Array.from(new Set(data.industries.map((s) => String(s).trim()).filter(Boolean)))
      : [];
    const countries = Array.isArray(data.countries)
      ? Array.from(new Set(data.countries.map((s) => String(s).trim()).filter(Boolean)))
      : [];
    const companies = Array.isArray(data.companies)
      ? Array.from(new Set(data.companies.map((s) => String(s).trim()).filter(Boolean)))
      : [];
    const regions = Array.isArray(data.regions) && data.regions.length > 0
      ? data.regions.map((s) => String(s).trim()).filter(Boolean)
      : countries;

    const article: GtbNewsArticle = {
      title: String(data.title || '').trim(),
      recap: String(data.recap || '').trim(),
      highlights: Array.isArray(data.highlights)
        ? data.highlights.map((h) => String(h).trim()).filter(Boolean)
        : [],
      takeaways: String(data.takeaways || '').trim(),
      industries,
      countries: countries.length > 0 ? countries : [String(data.country || '全球').trim()],
      region: String(data.region || '全球').trim(),
      country: String(data.country || countries[0] || '全球').trim(),
      industry: industries[0] || '',
      // 强制锁定真实采集来源 URL，绝不信任模型生成的链接
      source_url: candidate.url,
      imageUrl: ogImage,
      source_name: candidate.sourceName,
      published_date: String(data.published_date || candidate.publishedAt || todayStr).trim(),
      tags: {
        companies,
        products: industries,
        regions,
      },
    };

    return { article };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { article: null, rejectReason: `writer_error:${msg}` };
  }
}
