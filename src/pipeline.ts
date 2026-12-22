import {
  CLUSTER_CONFIGS,
  CROSS_RETAIL_CORE_CHANNELS,
  CROSS_RETAIL_RSS_FEEDS,
  getClusterForDayOfWeek,
} from './config/clusters';
import { fetchRssFeeds } from './collectors/rss';
import { executePlannedSearches } from './collectors/search';
import { scrapeArticle } from './collectors/scraper';
import { planDailyQueries } from './ai/planner';
import { selectTopCandidates } from './ai/selector';
import { writeGtbArticle } from './ai/writer';
import { deduplicateCandidates } from './quality/dedup';
import { runQualityGate } from './quality/gate';
import { fetchRecentGtbNews, publishArticleToGtb } from './publisher/gtb-client';
import { StateStore } from './store/state-store';
import { ClusterId, GtbNewsArticle, RawCandidate, RunSummary } from './types';
import { getBeijingDateStr, getBeijingDayOfWeek, getBeijingISOString } from './utils/date-utils';

export interface PipelineOptions {
  clusterId?: ClusterId;
  dryRun?: boolean;
  targetCount?: number;
  skipSearch?: boolean;
}

/** 轻量并发池：控制同时抓取与写入并发数，避免被海外站点限流 */
async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export async function runPipeline(options: PipelineOptions = {}): Promise<RunSummary> {
  const startTime = Date.now();
  const dateStr = getBeijingDateStr();
  const dayOfWeek = getBeijingDayOfWeek();
  const dryRun = Boolean(options.dryRun);
  const targetCount =
    options.targetCount || parseInt(process.env.DAILY_TARGET_COUNT || '10', 10) || 10;

  const cluster = options.clusterId
    ? CLUSTER_CONFIGS[options.clusterId]
    : getClusterForDayOfWeek(dayOfWeek);

  if (!cluster) {
    throw new Error(`未知行业簇 ID: ${options.clusterId}`);
  }

  console.log('============================================================');
  console.log(`[Pipeline] 启动时间: ${getBeijingISOString()}`);
  console.log(`[Pipeline] 目标行业簇: ${cluster.name} (${cluster.id})`);
  console.log(`[Pipeline] 运行模式: ${dryRun ? 'DRY-RUN（仅质检留档，不推送 GTB）' : 'PRODUCTION（直推 GTB）'}`);
  console.log(`[Pipeline] 目标产出: ${targetCount} 篇深度资讯`);
  console.log('============================================================');

  const store = new StateStore();
  const discardReasons: Record<string, number> = {};
  const addDiscardReason = (reason: string) => {
    const key = reason.split('(')[0];
    discardReasons[key] = (discardReasons[key] || 0) + 1;
  };

  // Step 1: 同步 GTB 线上近期资讯用于远端兜底去重
  const remoteSnapshot = await fetchRecentGtbNews(100);
  const allKnownTitles = [...store.getRecentTitles(), ...remoteSnapshot.titles];

  // Step 2: AI 动态规划当日补充查询词（结合渠道种子池 + 过去 14 天质量反馈，按区域配比规划 5 条）
  const feedbackSummary = store.getPlannerFeedback(cluster.channels);
  const plannedQueries = options.skipSearch
    ? []
    : await planDailyQueries(cluster, feedbackSummary, dateStr, 5);

  if (plannedQueries.length > 0) {
    console.log('[Planner] 当日动态规划查询词:');
    for (const q of plannedQueries) {
      console.log(`  - [gl=${q.gl}, hl=${q.hl || 'en'}] (${q.angle}) ${q.query}`);
    }
  }

  // Step 3: 混合采集（当日行业簇权威 RSS + 跨日综合商超 RSS + 动态搜索补充）
  const [clusterRss, crossRss, searchCandidates] = await Promise.all([
    fetchRssFeeds(cluster.rssFeeds, cluster.id, (id) => store.isSourceInCooldown(id)),
    fetchRssFeeds(CROSS_RETAIL_RSS_FEEDS, 'cross_retail', (id) => store.isSourceInCooldown(id)),
    options.skipSearch
      ? Promise.resolve([] as RawCandidate[])
      : executePlannedSearches(plannedQueries, cluster.id),
  ]);

  const rawCandidates = [
    ...clusterRss.candidates,
    ...searchCandidates,
    ...crossRss.candidates,
  ];
  console.log(
    `[Collect] 采集汇总: 行业簇RSS=${clusterRss.candidates.length}, 跨日商超RSS=${crossRss.candidates.length}, 动态搜索=${searchCandidates.length}, 总计=${rawCandidates.length}`
  );

  // Step 4: 第一道防线 — 前置去重（本地已发/已丢弃 URL + GTB 远端 URL + 英文原标题去重）
  const afterPreDedup = deduplicateCandidates(
    rawCandidates,
    remoteSnapshot.urls,
    (url) => store.hasSeenUrl(url)
  );
  console.log(`[Dedup] 前置去重后剩余候选: ${afterPreDedup.length} 条`);

  // Step 5: AI 初筛 Top 候选（多选以预留抓取淘汰与区域配额过滤的补位空间）
  const selectQuota = Math.max(targetCount * 2 + 4, 24);
  const selectedCandidates = await selectTopCandidates(afterPreDedup, cluster, selectQuota);
  console.log(`[Selector] AI 初筛选中 ${selectedCandidates.length} 条进入正文抓取阶段`);

  // Step 6: 并发两级正文穿透（L1 Cheerio -> L2 Jina Reader），宁缺毋滥
  const scrapedOriginStats: Record<string, { scrapedOk: number; published: number }> = {};
  const scrapedResults = await mapWithConcurrency(selectedCandidates, 4, async (candidate) => {
    const scraped = await scrapeArticle(candidate);
    if (!scraped) {
      console.log(`  [Scrape] 淘汰（正文不足/反爬）: ${candidate.sourceName} | ${candidate.title.slice(0, 60)}`);
      addDiscardReason('scrape_insufficient_fulltext');
      if (!dryRun) {
        store.markDiscarded(candidate.url, 'scrape_insufficient_fulltext');
      }
      return null;
    }
    const st = scrapedOriginStats[candidate.originId] || { scrapedOk: 0, published: 0 };
    st.scrapedOk += 1;
    scrapedOriginStats[candidate.originId] = st;
    console.log(
      `  [Scrape] 成功 (${scraped.scrapeMethod}, ${scraped.fullText.length} chars, img=${scraped.ogImage ? 'yes' : 'no'}): ${candidate.title.slice(0, 60)}`
    );
    return scraped;
  });

  const validScraped = scrapedResults.filter((r): r is NonNullable<typeof r> => r !== null);
  console.log(`[Scrape] 正文抓取达标: ${validScraped.length}/${selectedCandidates.length} 条`);

  // Step 7 & 8: 顺序/小批写作 + 第二道防线（质量门禁）+ 发布 GTB（达标数达到 targetCount 即停，节省 token）
  const seedChannelsLower = new Set(
    [...cluster.channels, ...CROSS_RETAIL_CORE_CHANNELS].map((c) => c.toLowerCase())
  );

  // 区域硬性配额锁（默认 10 篇：北美 <= 3，欧洲 <= 4，剩余 >= 3 留给亚太/拉美/中东/全球）
  const maxNorthAmerica = Math.max(1, Math.round(targetCount * 0.3));
  const maxEurope = Math.max(1, Math.round(targetCount * 0.4));
  const regionCounts: Record<string, number> = {};

  let writtenCount = 0;
  let passedGateCount = 0;
  let publishedSuccessCount = 0;
  const acceptedArticles: GtbNewsArticle[] = [];
  const publishedTitles: RunSummary['publishedTitles'] = [];
  const batchPublishedTitles = [...allKnownTitles];

  for (const scraped of validScraped) {
    if (acceptedArticles.length >= targetCount) break;

    const hintRegion = scraped.candidate.regionHint;
    if (hintRegion === '北美' && (regionCounts['北美'] || 0) >= maxNorthAmerica) {
      console.log(`  [Quota] 跳过（北美已达上限 ${maxNorthAmerica} 篇）: ${scraped.candidate.title.slice(0, 60)}`);
      continue;
    }
    if (hintRegion === '欧洲' && (regionCounts['欧洲'] || 0) >= maxEurope) {
      console.log(`  [Quota] 跳过（欧洲已达上限 ${maxEurope} 篇）: ${scraped.candidate.title.slice(0, 60)}`);
      continue;
    }

    console.log(`\n[Writer] 深度撰写: ${scraped.candidate.title.slice(0, 70)}`);
    const { article, rejectReason } = await writeGtbArticle(scraped, cluster);
    if (!article) {
      const reason = rejectReason || 'ai_rejected';
      console.log(`  [Writer] 拒稿: ${reason}`);
      addDiscardReason(reason);
      if (!dryRun) store.markDiscarded(scraped.candidate.url, reason);
      continue;
    }
    writtenCount += 1;

    // 第二道防线：发布前质量门禁
    const gate = await runQualityGate(article, batchPublishedTitles);
    if (!gate.passed || !gate.article) {
      const reason = gate.reason || 'quality_gate_failed';
      console.log(`  [Gate] 拦截: ${reason} | ${article.title}`);
      addDiscardReason(reason);
      if (!dryRun) store.markDiscarded(scraped.candidate.url, reason);
      continue;
    }

    const finalArticle = gate.article;
    const finalRegion = finalArticle.region || '全球';
    if (finalRegion === '北美' && (regionCounts['北美'] || 0) >= maxNorthAmerica) {
      console.log(`  [Quota] 拦截（北美已达上限 ${maxNorthAmerica} 篇）: ${finalArticle.title}`);
      continue;
    }
    if (finalRegion === '欧洲' && (regionCounts['欧洲'] || 0) >= maxEurope) {
      console.log(`  [Quota] 拦截（欧洲已达上限 ${maxEurope} 篇）: ${finalArticle.title}`);
      continue;
    }

    passedGateCount += 1;
    batchPublishedTitles.unshift(finalArticle.title);

    console.log(
      `  [Gate] 通过 ✅ | 区域=${finalRegion}(${finalArticle.country}) | recap=${finalArticle.recap.length}字 | takeaways=${finalArticle.takeaways.length}字 | 品类=[${finalArticle.industries.join(', ')}] | 图=${finalArticle.imageUrl ? 'ok' : 'none'}`
    );

    if (dryRun) {
      regionCounts[finalRegion] = (regionCounts[finalRegion] || 0) + 1;
      acceptedArticles.push(finalArticle);
      publishedTitles.push({
        title: finalArticle.title,
        industries: finalArticle.industries,
      });
      continue;
    }

    const pub = await publishArticleToGtb(finalArticle);
    if (pub.success) {
      regionCounts[finalRegion] = (regionCounts[finalRegion] || 0) + 1;
      publishedSuccessCount += 1;
      acceptedArticles.push(finalArticle);
      publishedTitles.push({
        title: finalArticle.title,
        industries: finalArticle.industries,
        id: pub.id,
      });
      store.markPublished(finalArticle.source_url, finalArticle.title);

      const st = scrapedOriginStats[scraped.candidate.originId] || { scrapedOk: 0, published: 0 };
      st.published += 1;
      scrapedOriginStats[scraped.candidate.originId] = st;

      // 自动发现高频海外大买家候选
      for (const comp of finalArticle.tags.companies) {
        store.recordDiscoveredCompany(comp, cluster.id, seedChannelsLower);
      }

      console.log(
        `  [Publish] 发布成功 ✅ id=${pub.id} | ignoredCategories=${JSON.stringify(pub.ignoredCategories || [])}`
      );
    } else {
      console.error(`  [Publish] 发布失败 ❌: ${pub.error}`);
      addDiscardReason('gtb_publish_failed');
    }
  }

  // Step 9: 更新源健康统计与渠道质量反馈闭环
  if (!dryRun) {
    for (const feedRes of [...clusterRss.feedResults, ...crossRss.feedResults]) {
      const originId = `rss:${feedRes.feedId}`;
      const st = scrapedOriginStats[originId];
      store.recordSourceRun(originId, {
        fetchFailed: !feedRes.ok,
        fetched: feedRes.items.length,
        scrapedOk: st?.scrapedOk || 0,
        published: st?.published || 0,
      });
    }

    for (const q of plannedQueries) {
      const originKeySerp = `serpapi:${q.angle}`;
      const originKeyGnews = `gnews:${q.angle}`;
      const pubDelta =
        (scrapedOriginStats[originKeySerp]?.published || 0) +
        (scrapedOriginStats[originKeyGnews]?.published || 0);
      for (const ch of q.targetChannels) {
        store.recordChannelOutcome(ch, q.angle, pubDelta, dateStr);
      }
    }

    store.save();
  }

  const elapsedSec = Number(((Date.now() - startTime) / 1000).toFixed(1));
  const summary: RunSummary = {
    date: dateStr,
    clusterId: cluster.id,
    clusterName: cluster.name,
    dryRun,
    plannedQueries,
    funnel: {
      rawCollected: rawCandidates.length,
      afterPreDedup: afterPreDedup.length,
      selectedByAi: selectedCandidates.length,
      scrapedSuccess: validScraped.length,
      writtenByAi: writtenCount,
      passedGate: passedGateCount,
      publishedSuccess: dryRun ? passedGateCount : publishedSuccessCount,
    },
    discardReasons,
    publishedTitles,
    elapsedSec,
  };

  const reportPath = store.saveRunSummary(summary, acceptedArticles);
  console.log('\n============================================================');
  console.log(`[Summary] 耗时 ${elapsedSec}s | 漏斗: ${JSON.stringify(summary.funnel)}`);
  console.log(`[Summary] 区域分布: ${JSON.stringify(regionCounts)}`);
  console.log(`[Summary] 丢弃统计: ${JSON.stringify(discardReasons)}`);
  console.log(`[Summary] 运行战报已存档: ${reportPath}`);
  console.log('============================================================');

  return summary;
}
