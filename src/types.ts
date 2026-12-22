export type ClusterId =
  | 'electronics_mobility'
  | 'hardware_machinery_building'
  | 'daily_goods_tableware'
  | 'furniture_garden_decor'
  | 'apparel_textile_bags'
  | 'toys_pets_personal_care'
  | 'healthcare_food';

export interface RssFeedConfig {
  id: string;
  name: string;
  url: string;
  regionHint?: string;
}

export interface ClusterConfig {
  id: ClusterId;
  name: string;
  /** 星期几（北京时间：0=周日, 1=周一 ... 6=周六） */
  dayOfWeek: number;
  /** 垂直终端渠道种子池（商超/DIY/电工/MRO/汽配等海外大买家） */
  channels: string[];
  /** 权威行业/渠道媒体 RSS 列表 */
  rssFeeds: RssFeedConfig[];
  /** 补充搜索的默认主题视角（供 planner 动态组合查询词参考） */
  seedTopics: string[];
  /** 搜索覆盖的主要国家/地区代码 */
  searchRegions: string[];
  /** 默认兜底查询词（当 planner 异常时使用） */
  fallbackQueries: string[];
}

export interface PlannedQuery {
  query: string;
  gl: string;
  /** Google News 语言代码（如 en, de, fr, ja, es, pt-BR） */
  hl?: string;
  targetChannels: string[];
  angle: string;
}

export interface RawCandidate {
  title: string;
  url: string;
  normalizedUrl: string;
  snippet: string;
  sourceName: string;
  /** 采集来源标识（rss:<id> 或 search:<query>） */
  originId: string;
  originType: 'rss' | 'google_news_rss' | 'serpapi';
  publishedAt?: string;
  imageUrl?: string;
  clusterId: ClusterId | 'cross_retail';
  /** 区域提示（北美/欧洲/亚太/拉美/中东/全球等），用于配额平衡 */
  regionHint?: string;
}

export interface ScrapedArticle {
  candidate: RawCandidate;
  fullText: string;
  ogImage?: string;
  scrapeMethod: 'cheerio' | 'jina';
}

export interface GtbNewsArticle {
  title: string;
  recap: string;
  highlights: string[];
  takeaways: string;
  industries: string[];
  countries: string[];
  region: string;
  country: string;
  industry: string;
  source_url: string;
  imageUrl?: string;
  source_name: string;
  published_date: string;
  tags: {
    companies: string[];
    products: string[];
    regions: string[];
  };
}

export interface SourceHealthStats {
  runs: number;
  consecutiveFailures: number;
  consecutiveZeroOutput: number;
  totalFetched: number;
  totalScrapedOk: number;
  totalPublished: number;
  lastRunAt: string;
  cooldownUntil?: string;
}

export interface ChannelFeedbackStats {
  mentions: number;
  published: number;
  lastCoveredDate?: string;
  recentAngles: string[];
}

export interface DiscoveredChannel {
  name: string;
  clusterId: ClusterId;
  count: number;
  firstSeen: string;
  lastSeen: string;
}

export interface EngineState {
  version: number;
  /** normalizedUrl -> ISO timestamp */
  publishedUrls: Record<string, string>;
  /** normalizedUrl -> { at, reason } */
  discardedUrls: Record<string, { at: string; reason: string }>;
  /** 最近 30 天已发布标题，用于跨天中文相似度去重 */
  recentTitles: Array<{ title: string; url: string; publishedAt: string }>;
  /** RSS 源或查询角度的漏斗质量统计 */
  sourceStats: Record<string, SourceHealthStats>;
  /** 渠道覆盖频率与转化反馈 */
  channelStats: Record<string, ChannelFeedbackStats>;
  /** 从行业新闻中自动发现的高频海外大买家候选池 */
  discoveredChannels: Record<string, DiscoveredChannel>;
}

export interface RunSummary {
  date: string;
  clusterId: ClusterId;
  clusterName: string;
  dryRun: boolean;
  plannedQueries: PlannedQuery[];
  funnel: {
    rawCollected: number;
    afterPreDedup: number;
    selectedByAi: number;
    scrapedSuccess: number;
    writtenByAi: number;
    passedGate: number;
    publishedSuccess: number;
  };
  discardReasons: Record<string, number>;
  publishedTitles: Array<{ title: string; industries: string[]; id?: string }>;
  elapsedSec: number;
}
