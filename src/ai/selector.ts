import { ClusterConfig, RawCandidate } from '../types';
import { CROSS_RETAIL_CORE_CHANNELS, getCategoriesByCluster } from '../config/clusters';
import { getDeepSeekClient, getDeepSeekModel } from './client';

/**
 * 按区域轮询均衡截断候选池（避免单一区域源过多把末尾欧洲/亚太/中东候选截断掉）
 */
function capCandidatesBalanced(candidates: RawCandidate[], limit = 120): RawCandidate[] {
  if (candidates.length <= limit) return candidates;

  const buckets = new Map<string, RawCandidate[]>();
  for (const c of candidates) {
    const key = c.regionHint || '未知';
    const list = buckets.get(key) || [];
    list.push(c);
    buckets.set(key, list);
  }

  // 优先轮询新兴市场与欧洲，确保各区域候选都能进入初筛视野
  const priorityOrder = ['亚太', '拉美', '中东', '欧洲', '全球', '北美', '未知'];
  const keys = Array.from(buckets.keys()).sort((a, b) => {
    const ia = priorityOrder.indexOf(a);
    const ib = priorityOrder.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const result: RawCandidate[] = [];
  let idx = 0;
  while (result.length < limit) {
    let added = false;
    for (const key of keys) {
      const list = buckets.get(key)!;
      if (idx < list.length) {
        result.push(list[idx]);
        added = true;
        if (result.length >= limit) break;
      }
    }
    if (!added) break;
    idx += 1;
  }
  return result;
}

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

  // 控制单次输入规模，并按区域均衡截断
  const capped = capCandidatesBalanced(candidates, 120);
  const categories = getCategoriesByCluster(cluster.id);

  const listText = capped
    .map(
      (c, i) =>
        `${i}. [${c.regionHint || '未知'}|${c.clusterId === 'cross_retail' ? '跨日商超' : '今日主簇'}|${c.sourceName}|${c.publishedAt || '近期'}] ${c.title}${c.snippet ? ` — ${c.snippet.slice(0, 140)}` : ''}`
    )
    .join('\n');

  const prompt = `你是 GlobalTradeBuddy（服务中国外贸出口工厂的全球市场情报平台）的资深主编。
今日主推行业簇：${cluster.name}
本簇标准品类：${categories.join('、')}
本簇重点关注终端渠道：${cluster.channels.join(', ')}
跨日监听的综合商超巨头：${CROSS_RETAIL_CORE_CHANNELS.join(', ')}

请从下方 ${capped.length} 条新闻候选中，精选出最多 ${pickCount} 条最具商业价值的新闻进入深度研报写作，并按重要性从高到低排序。

筛选标准（严格遵守）：
1. **全球区域配比平衡（关键）**：为了服务做全球市场的中国外贸人，${pickCount} 条初筛池必须严格分散区域：
   - **北美**候选最多占约 30%（不超过 ${Math.max(2, Math.round(pickCount * 0.3))} 条）；
   - **欧洲**候选占约 35%~40%（约 ${Math.max(2, Math.round(pickCount * 0.4))} 条）；
   - **亚太 / 拉美 / 中东 / 全球**候选至少占 30%（尽量多选，保底 ${Math.max(2, Math.round(pickCount * 0.3))} 条）。
2. 价值导向：优先选择涉及「海外终端渠道扩店/财报/自有品牌/采购调整」「行业需求与品类趋势」「欧美及新兴市场关税/环保/安全合规新规」「供应链转移/原材料与产能变化」的实质性新闻。
3. 行业簇比例：至少 65% 来自今日主推行业簇（${cluster.name}）及对应专业渠道；标有「跨日商超」的新闻仅在发生重大动态时入选，最多不超过 5 条。
4. 品类与渠道分散：同一品牌/渠道最多入选 2 条；尽量覆盖本簇下不同细分品类。
5. 严格事件去重：不同媒体报道同一事件时只选 1 条（优先选行业垂直媒体）。
6. 坚决剔除：纯股价短线波动、公关软文/榜单水文、纯政治花边、招聘广告、与实物商品或外贸供应链无关的内容。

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
    const maxNaInPool = Math.max(4, Math.ceil(pickCount * 0.25));
    let naCount = 0;

    for (const row of parsed.selected || []) {
      const idx = row?.index;
      if (typeof idx === 'number' && idx >= 0 && idx < capped.length && !seen.has(idx)) {
        const cand = capped[idx];
        if (cand.regionHint === '北美') {
          if (naCount >= maxNaInPool) continue;
          naCount += 1;
        }
        seen.add(idx);
        picked.push(cand);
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
