import { ClusterConfig, PlannedQuery } from '../types';
import { getCategoriesByCluster } from '../config/clusters';
import { getDeepSeekClient, getDeepSeekModel } from './client';

/**
 * 智能体动态规划当日搜索查询词：
 * 结合该行业簇的终端渠道种子池 + SQLite 过去 14 天的渠道覆盖与产出质量反馈，
 * 自动轮换长期未覆盖的渠道、调整效果欠佳的搜索角度，避免人工维护死关键词。
 */
export async function planDailyQueries(
  cluster: ClusterConfig,
  feedbackSummary: string,
  dateStr: string,
  queryCount = 4
): Promise<PlannedQuery[]> {
  const categories = getCategoriesByCluster(cluster.id);

  const prompt = `你是 GlobalTradeBuddy（外贸 B2B 情报平台）的海外资讯采集规划师。
今天日期（北京时间）：${dateStr}
今日轮换行业簇：${cluster.name}（${cluster.id}）
涵盖标准品类：${categories.join('、')}
常用搜索国家代码：${cluster.searchRegions.join(', ')}
基础观察视角：${cluster.seedTopics.join(' | ')}

以下是该行业簇的终端渠道种子池及近 14 天覆盖/产出质量反馈：
${feedbackSummary}

任务：请动态规划 ${queryCount} 条高精度英文 Google News 搜索查询词，用于在权威 RSS 之外补充海外终端渠道与供应链情报。

规划规则：
1. 渠道轮换优先：优先挑选「从未覆盖」或「上次覆盖较久」的高价值终端渠道（如连锁商超、DIY 建材、专业电工/MRO 分销、汽配/家居/药妆等），每条查询可用 OR 组合 3~5 家同类渠道。
2. 质量自调优：如果某个渠道「查询次数多但发布=0」，不要再用同样的宽泛角度，换更具体的外贸/商业词（如 private label, tariff, sourcing, store expansion, earnings, acquisition, supply chain）。
3. 品类平衡：至少 2 条聚焦「终端买家/分销渠道动态」，至少 1 条聚焦「本簇核心品类的欧美需求/关税/法规/供应链变化」。
4. 查询语法简洁有效，适配 Google News，单条不超过 140 字符，禁止加日期运算符（程序会自动附加 7 天过滤）。
5. 为每条查询指定一个合适的 Google 国家代码 gl（从 [${cluster.searchRegions.join(', ')}] 中选）。

返回严格 JSON：
{
  "queries": [
    {
      "query": "英文搜索语句",
      "gl": "us",
      "targetChannels": ["渠道1", "渠道2"],
      "angle": "简短中文或英文角度标识，如 diy_channel_expansion"
    }
  ]
}`;

  try {
    const client = getDeepSeekClient();
    const completion = await client.chat.completions.create({
      model: getDeepSeekModel(),
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    });

    const raw = completion.choices[0]?.message?.content || '{}';
    const parsed = JSON.parse(raw) as { queries?: PlannedQuery[] };
    const valid = (parsed.queries || [])
      .filter((q) => q && typeof q.query === 'string' && q.query.trim().length > 5)
      .slice(0, queryCount)
      .map((q) => ({
        query: q.query.trim(),
        gl: (q.gl || cluster.searchRegions[0] || 'us').toLowerCase(),
        targetChannels: Array.isArray(q.targetChannels) ? q.targetChannels.map(String) : [],
        angle: String(q.angle || 'dynamic_search').slice(0, 60),
      }));

    if (valid.length > 0) {
      return valid;
    }
  } catch (err) {
    console.warn('[Planner] 动态规划查询词失败，回退至默认查询词:', err);
  }

  return cluster.fallbackQueries.slice(0, queryCount).map((q, idx) => ({
    query: q,
    gl: cluster.searchRegions[idx % cluster.searchRegions.length] || 'us',
    targetChannels: [],
    angle: `fallback_${idx + 1}`,
  }));
}
