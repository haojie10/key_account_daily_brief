# GTB 全行业自动化资讯引擎 (`gtb-news-engine`)

GlobalTradeBuddy 平台 `news` 板块的自动化海外资讯采集、深度解析与发布引擎。

## 核心能力
- **7 大行业簇 × 54 标准品类周轮换**：周一~周日自动轮换全外贸品类，严格对齐 GTB 54 标准品类白名单（`ignoredCategories: []`）。
- **终端渠道双轨监控**：垂直专业渠道（DIY 建材、专业电工/MRO、汽配、家居、户外、宠物、药妆等）随对应行业簇轮换；综合商超/硬折扣巨头（Walmart、Lidl、Aldi、Action、Costco、Dollarama、B&M 等）跨日持续监听。
- **AI 动态选词 + 质量反馈自调优**：基于 `data/state.json` 历史覆盖与转化漏斗，每日由 DeepSeek 动态轮换渠道与搜索角度，失效/低产源自动进入 7 天冷却期，高频新海外买家自动记入候选池。
- **两级正文穿透 + 防幻觉门禁**：Cheerio → Jina Reader 两级抓全文，不足 500 字符直接淘汰（严禁靠 snippet 强写）；发布前强制校验字数（`recap` 400-500字、`takeaways` 150-200字）、54 标准品类、中文 Bigram 跨天标题去重与配图可用性。

## 快速开始

```bash
npm install
cp .env.example .env
# 填入 DEEPSEEK_API_KEY、GTB_API_URL、AGENT_API_KEY（以及可选 SERPAPI_API_KEY / HTTP_PROXY）
```

### 常用命令

```bash
# 1. 服务器海外连通性与全部 RSS 源健康体检
npm run health-check

# 2. 本地试跑（不推 GTB，输出完整质检战报至 data/runs/）
npm run run -- --cluster=hardware_machinery_building --limit=3 --dry-run

# 3. 正式按今日星期轮换运行并直推 GTB
npm run run

# 4. 生产编译后直接用 node 运行（推荐用于 Linux Cron / PM2）
npm run build
node dist/index.js
```

## 推荐部署方式：GitHub Actions 定时运行 + 远程直推 GTB

由于大陆服务器直连 Google News RSS / Jina Reader / 部分海外站点会被墙，已内置 [.github/workflows/daily-news.yml](.github/workflows/daily-news.yml)：

1. 在 GitHub 仓库进入 **Settings → Secrets and variables → Actions → New repository secret**，添加 3 个必需变量：
   - `DEEPSEEK_API_KEY`：DeepSeek API 密钥
   - `GTB_API_URL`：GTB 平台地址（如 `https://your-gtb-domain.com`）
   - `AGENT_API_KEY`：GTB `/api/agent/publish` 鉴权密钥
   - （可选：`JINA_API_KEY`、`SERPAPI_API_KEY`、`DEEPSEEK_BASE_URL`）
2. 由轻量服务器 `crontab` 每天 **北京时间 07:30** 准时调用 GitHub `workflow_dispatch` 接口触发执行（避开 GitHub 免费 `schedule` 高峰期漏触发问题），按星期轮换 7 大行业簇并直推 GTB；`data/state.json` 通过 Actions Cache 自动跨天持久化，叠加 GTB `/api/news` 双重去重。
3. 也可随时在 GitHub **Actions → GTB Daily News Engine → Run workflow** 手动选择任意行业簇、条数或开启 `dry_run` 试跑；每次运行战报自动归档为 Artifact 保留 14 天。

## 备选部署：Linux 服务器定时调度（需海外网络或代理）

```cron
30 7 * * * cd /path/to/gtb-news-engine && /usr/bin/node dist/index.js >> logs/cron.log 2>&1
```

> 若服务器位于中国大陆，可在 `.env` 中配置 `HTTP_PROXY` / `HTTPS_PROXY`（推送本机 GTB 接口会自动绕过代理直连）。
