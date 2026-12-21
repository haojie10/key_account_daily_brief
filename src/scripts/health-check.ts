import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { CLUSTER_CONFIGS, CROSS_RETAIL_RSS_FEEDS } from '../config/clusters';
import { fetchSingleRssFeed } from '../collectors/rss';
import { httpFetch } from '../utils/http';
import { ClusterId, RssFeedConfig } from '../types';

for (const name of ['.env.local', '.env']) {
  const p = path.join(process.cwd(), name);
  if (fs.existsSync(p)) dotenv.config({ path: p, override: false });
}

interface ProbeTarget {
  label: string;
  url: string;
  headers?: Record<string, string>;
}

async function probeEndpoint(target: ProbeTarget) {
  const start = Date.now();
  try {
    const res = await httpFetch(target.url, { timeoutMs: 10000, headers: target.headers });
    const ms = Date.now() - start;
    console.log(`  [${res.ok ? 'OK  ' : 'WARN'}] ${target.label.padEnd(22)} HTTP ${res.status} (${ms}ms)`);
  } catch (err) {
    const ms = Date.now() - start;
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`  [FAIL] ${target.label.padEnd(22)} (${ms}ms) ${msg}`);
  }
}

async function main() {
  console.log('=== 1. 核心海外基础设施连通性检测 ===');
  console.log(`代理配置: ${process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '无（直连）'}`);
  const deepseekBase = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
  await Promise.all([
    probeEndpoint({ label: 'Google News RSS', url: 'https://news.google.com/rss/search?q=retail+when:7d&hl=en-US&gl=US&ceid=US:en' }),
    probeEndpoint({
      label: 'Jina Reader',
      url: 'https://r.jina.ai/https://example.com',
      headers: process.env.JINA_API_KEY ? { Authorization: `Bearer ${process.env.JINA_API_KEY}` } : undefined,
    }),
    probeEndpoint({ label: 'SerpAPI', url: 'https://serpapi.com/' }),
    probeEndpoint({
      label: 'DeepSeek API',
      url: `${deepseekBase}/models`,
      headers: process.env.DEEPSEEK_API_KEY
        ? { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}` }
        : undefined,
    }),
  ]);

  console.log('\n=== 2. 7 大行业簇 + 跨日商超 RSS 健康检查 ===');
  const allTasks: Array<{ group: string; clusterId: ClusterId | 'cross_retail'; feed: RssFeedConfig }> = [
    ...CROSS_RETAIL_RSS_FEEDS.map((feed) => ({
      group: '跨日商超监听',
      clusterId: 'cross_retail' as const,
      feed,
    })),
    ...Object.values(CLUSTER_CONFIGS).flatMap((cluster) =>
      cluster.rssFeeds.map((feed) => ({
        group: `${cluster.id} (${cluster.name})`,
        clusterId: cluster.id,
        feed,
      }))
    ),
  ];

  let okCount = 0;
  let failCount = 0;
  const CONCURRENCY = 6;
  let cursor = 0;

  async function worker() {
    while (cursor < allTasks.length) {
      const task = allTasks[cursor++];
      const start = Date.now();
      const res = await fetchSingleRssFeed(task.feed, task.clusterId, 10);
      const ms = Date.now() - start;
      if (res.ok) {
        okCount += 1;
        console.log(
          `  [OK  ] ${task.feed.name.padEnd(26)} | ${String(res.items.length).padStart(2)} 条近期 | ${String(ms).padStart(5)}ms | ${task.group}`
        );
      } else {
        failCount += 1;
        console.log(
          `  [FAIL] ${task.feed.name.padEnd(26)} | ${res.error} | ${String(ms).padStart(5)}ms | ${task.group}`
        );
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  console.log(`\n=== 体检汇总: 成功 ${okCount}/${allTasks.length}，失败 ${failCount} ===`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
