import { ClusterConfig, PlannedQuery } from '../types';
import { COUNTRY_LANGUAGE_MAP, getCategoriesByCluster } from '../config/clusters';
import { getDeepSeekClient, getDeepSeekModel } from './client';

/**
 * 智能体动态规划当日搜索查询词：
 * 结合该行业簇的终端渠道种子池 + SQLite 过去 14 天的渠道覆盖与产出质量反馈，
 * 按区域配额（北美/欧洲/亚太拉美中东）自动规划多语种 Google News 查询词。
 */
export async function planDailyQueries(
  cluster: ClusterConfig,
  feedbackSummary: string,
  dateStr: string,
  queryCount = 5
): Promise<PlannedQuery[]> {
  const categories = getCategoriesByCluster(cluster.id);
  const regionDesc = cluster.searchRegions
    .map((gl) => {
      const cfg = COUNTRY_LANGUAGE_MAP[gl];
      return cfg ? `${gl}(${cfg.region}/${cfg.label})` : gl;
    })
    .join(', ');

  const prompt = `你是 GlobalTradeBuddy（外贸 B2B 情报平台）的海外资讯采集规划师。
今天日期（北京时间）：${dateStr}
今日轮换行业簇：${cluster.name}（${cluster.id}）
涵盖标准品类：${categories.join('、')}
可用国家代码与对应语种：[${regionDesc}]
基础观察视角：${cluster.seedTopics.join(' | ')}

以下是该行业簇的终端渠道种子池及近 14 天覆盖/产出质量反馈：
${feedbackSummary}

任务：请动态规划 ${queryCount} 条高精度 Google News 搜索查询词（支持多语种本地化搜索），用于在权威 RSS 之外补充全球各区域终端渠道与供应链情报。

规划规则：
1. **区域强制配比（必须遵守）**：在 ${queryCount} 条查询中按以下结构分配：
   - **1 条北美**（gl 选 us 或 ca，英文查询）
   - **2 条欧洲**（优先挑选非英语核心市场如 de/fr/nl/es/pl，也可含 gb；**若 gl 为 de/fr/es/nl/pl 等非英语国家，请尽量使用该国当地语言词汇组合渠道名搜索**，以抓出当地本土行业媒体报道！）
   - **2 条亚太 / 拉美 / 中东**（从当前簇可用的 jp/kr/au/sg/mx/br/ae/sa 等国家中挑选；日/韩/西/葡语国家可使用当地语言或英文+当地渠道名）
2. 渠道轮换优先：优先挑选「从未覆盖」或「上次覆盖较久」的高价值终端渠道，每条查询可用 OR 组合 2~4 家同类渠道。
3. 质量自调优：如果某个渠道「查询次数多但发布=0」，不要再用同样的宽泛角度，换更具体的外贸/商业词（如 private label, tariff, sourcing, store expansion, supply chain 或对应当地语词汇）。
4. 查询语法简洁有效，适配 Google News，单条不超过 140 字符，禁止加日期运算符（程序会自动附加 7 天过滤）。
5. 为每条查询指定一个合适的 Google 国家代码 gl（从 [${cluster.searchRegions.join(', ')}] 中选）。

返回严格 JSON：
{
  "queries": [
    {
      "query": "对应目标国家语种或英文的搜索语句",
      "gl": "de",
      "targetChannels": ["渠道1", "渠道2"],
      "angle": "简短标识，如 eu_de_diy_expansion"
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
      .map((q) => {
        const gl = (q.gl || cluster.searchRegions[0] || 'de').toLowerCase();
        const langCfg = COUNTRY_LANGUAGE_MAP[gl];
        return {
          query: q.query.trim(),
          gl,
          hl: langCfg?.hl || 'en',
          targetChannels: Array.isArray(q.targetChannels) ? q.targetChannels.map(String) : [],
          angle: String(q.angle || 'dynamic_search').slice(0, 60),
        };
      });

    if (valid.length > 0) {
      return valid;
    }
  } catch (err) {
    console.warn('[Planner] 动态规划查询词失败，回退至默认查询词:', err);
  }

  return cluster.fallbackQueries.slice(0, queryCount).map((q, idx) => {
    const gl = cluster.searchRegions[idx % cluster.searchRegions.length] || 'de';
    return {
      query: q,
      gl,
      hl: COUNTRY_LANGUAGE_MAP[gl]?.hl || 'en',
      targetChannels: [],
      angle: `fallback_${idx + 1}`,
    };
  });
}
