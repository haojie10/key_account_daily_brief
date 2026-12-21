import { ClusterConfig, RawCandidate } from '../types';
import { CROSS_RETAIL_CORE_CHANNELS, getCategoriesByCluster } from '../config/clusters';
import { getDeepSeekClient, getDeepSeekModel } from './client';

/**
 * 从混合采集的候选池中，筛选出最具外贸出口价值的 Top N 候选进入正文抓取阶段。
 * 故意多选（如目标发布 10 篇时初筛 18~20 篇），为后续反爬/付费墙淘汰留出充足补位空间。
 */
export async function selectTopCandidates(
  candidates: RawCandidate[],
  cluster: ClusterConfig,
  pickCount: number
): Promise<RawCandidate[]> {
  if (candidates.length === 0) return [];
  if (candidates.length <= pickCount) return candidates;

  // 控制单次输入规模，避免 token 爆炸（优先保留最近且覆盖不同来源的候选）
  const capped = candidates.slice(0, 120);
  const categories = getCategoriesByCluster(cluster.id);

  const listText = capped
    .map(
      (c, i) =>
        `${i}. [${c.clusterId === 'cross_retail' ? '跨日商超' : '今日主簇'}|${c.sourceName}|${c.publishedAt || '近期'}] ${c.title}${c.snippet ? ` — ${c.snippet.slice(0, 140)}` : ''}`
    )
    .join('\n');

  const prompt = `你是 GlobalTradeBuddy（服务中国外贸出口工厂的全球市场情报平台）的资深主编。
今日主推行业簇：${cluster.name}
本簇标准品类：${categories.join('、')}
本簇重点关注终端渠道：${cluster.channels.join(', ')}
跨日监听的综合商超巨头：${CROSS_RETAIL_CORE_CHANNELS.join(', ')}

请从下方 ${capped.length} 条新闻候选中，精选出最多 ${pickCount} 条最具商业价值的新闻进入深度研报写作，并按重要性从高到低排序。

筛选标准（严格遵守）：
1. 价值导向：优先选择涉及「海外终端渠道扩店/财报/自有品牌/采购调整」「行业需求与品类趋势」「欧美关税/环保/安全合规新规」「供应链转移/原材料与产能变化」的实质性新闻。
2. 比例平衡：至少 70% 来自今日主推行业簇（${cluster.name}）及对应专业渠道；标有「跨日商超」的新闻仅在发生重大动态（如财报、百店扩张、重大战略/关税调整）时入选，最多不超过 4 条，不要挤占主簇版面。
3. 品类与渠道分散：同一品牌/渠道最多入选 2 条；尽量覆盖本簇下不同细分品类，避免扎堆同一小话题。
4. 严格事件去重：不同媒体报道同一事件时只选 1 条（优先选行业垂直媒体，如 *Dive、ESM、PV Magazine、Electrek 等）。
5. 坚决剔除：纯股价短线波动、公关软文/榜单水文、纯政治花边、招聘广告、与实物商品或外贸供应链无关的内容。

返回严格 JSON：
{
  "selected": [
    { "index": 0, "reason": "简短入选理由" }
  ]
}

候选列表：
${listText}`;

  try {
    const client = getDeepSeekClient();
    const completion = await client.chat.completions.create({
      model: getDeepSeekModel(),
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    });

    const raw = completion.choices[0]?.message?.content || '{}';
    const parsed = JSON.parse(raw) as { selected?: Array<{ index: number }> };
    const seen = new Set<number>();
    const picked: RawCandidate[] = [];

    for (const row of parsed.selected || []) {
      const idx = row?.index;
      if (typeof idx === 'number' && idx >= 0 && idx < capped.length && !seen.has(idx)) {
        seen.add(idx);
        picked.push(capped[idx]);
      }
      if (picked.length >= pickCount) break;
    }

    if (picked.length > 0) {
      return picked;
    }
  } catch (err) {
    console.warn('[Selector] AI 初筛失败，回退至前 N 条候选:', err);
  }

  return capped.slice(0, pickCount);
}
