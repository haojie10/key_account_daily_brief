import fs from 'fs';
import path from 'path';
import {
  ClusterId,
  EngineState,
  RunSummary,
  SourceHealthStats,
} from '../types';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const RUNS_DIR = path.join(DATA_DIR, 'runs');

const MAX_RETENTION_DAYS = 45;
const COOLDOWN_DAYS = 7;

function createEmptyState(): EngineState {
  return {
    version: 1,
    publishedUrls: {},
    discardedUrls: {},
    recentTitles: [],
    sourceStats: {},
    channelStats: {},
    discoveredChannels: {},
  };
}

/** 规范化 URL，去除追踪参数与尾部斜杠，用于可靠跨天去重 */
export function normalizeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    const dropPrefixes = ['utm_', 'fbclid', 'gclid', 'ref', 'mc_cid', 'mc_eid', 'ocid', 'cmpid'];
    for (const key of Array.from(u.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (dropPrefixes.some((p) => lower.startsWith(p))) {
        u.searchParams.delete(key);
      }
    }
    u.hash = '';
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol}//${u.hostname.toLowerCase()}${pathname}${u.search}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export class StateStore {
  private state: EngineState;

  constructor() {
    this.state = this.load();
  }

  private load(): EngineState {
    if (!fs.existsSync(STATE_FILE)) {
      return createEmptyState();
    }
    try {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<EngineState>;
      return {
        ...createEmptyState(),
        ...parsed,
      };
    } catch (err) {
      console.warn('[StateStore] 读取状态文件失败，使用空状态初始化:', err);
      return createEmptyState();
    }
  }

  /** 原子写入，避免中途崩溃损坏状态文件 */
  save(): void {
    this.pruneExpired();
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(this.state, null, 2), 'utf-8');
    fs.renameSync(tmpFile, STATE_FILE);
  }

  private pruneExpired(): void {
    const cutoffMs = Date.now() - MAX_RETENTION_DAYS * 24 * 60 * 60 * 1000;

    for (const [url, ts] of Object.entries(this.state.publishedUrls)) {
      if (new Date(ts).getTime() < cutoffMs) {
        delete this.state.publishedUrls[url];
      }
    }
    for (const [url, info] of Object.entries(this.state.discardedUrls)) {
      if (new Date(info.at).getTime() < cutoffMs) {
        delete this.state.discardedUrls[url];
      }
    }
    this.state.recentTitles = this.state.recentTitles.filter(
      (item) => new Date(item.publishedAt).getTime() >= cutoffMs
    );
  }

  hasSeenUrl(rawUrl: string): boolean {
    const norm = normalizeUrl(rawUrl);
    return Boolean(this.state.publishedUrls[norm] || this.state.discardedUrls[norm]);
  }

  getRecentTitles(): string[] {
    return this.state.recentTitles.map((t) => t.title);
  }

  markPublished(rawUrl: string, title: string): void {
    const norm = normalizeUrl(rawUrl);
    const nowIso = new Date().toISOString();
    this.state.publishedUrls[norm] = nowIso;
    this.state.recentTitles.unshift({ title, url: norm, publishedAt: nowIso });
    if (this.state.recentTitles.length > 500) {
      this.state.recentTitles = this.state.recentTitles.slice(0, 500);
    }
  }

  markDiscarded(rawUrl: string, reason: string): void {
    const norm = normalizeUrl(rawUrl);
    this.state.discardedUrls[norm] = { at: new Date().toISOString(), reason };
  }

  /** 判断某个 RSS 源是否正处于自动冷却期 */
  isSourceInCooldown(sourceId: string): boolean {
    const stats = this.state.sourceStats[sourceId];
    if (!stats?.cooldownUntil) return false;
    return new Date(stats.cooldownUntil).getTime() > Date.now();
  }

  recordSourceRun(
    sourceId: string,
    delta: { fetchFailed?: boolean; fetched?: number; scrapedOk?: number; published?: number }
  ): void {
    const existing: SourceHealthStats = this.state.sourceStats[sourceId] || {
      runs: 0,
      consecutiveFailures: 0,
      consecutiveZeroOutput: 0,
      totalFetched: 0,
      totalScrapedOk: 0,
      totalPublished: 0,
      lastRunAt: new Date().toISOString(),
    };

    existing.runs += 1;
    existing.lastRunAt = new Date().toISOString();
    existing.totalFetched += delta.fetched || 0;
    existing.totalScrapedOk += delta.scrapedOk || 0;
    existing.totalPublished += delta.published || 0;

    if (delta.fetchFailed) {
      existing.consecutiveFailures += 1;
    } else {
      existing.consecutiveFailures = 0;
    }

    if ((delta.published || 0) === 0 && (delta.fetched || 0) > 0) {
      existing.consecutiveZeroOutput += 1;
    } else if ((delta.published || 0) > 0) {
      existing.consecutiveZeroOutput = 0;
    }

    // 连续 3 次请求失败，或连续 6 次零产出，自动冷却 7 天，避免反复空转
    if (existing.consecutiveFailures >= 3 || existing.consecutiveZeroOutput >= 6) {
      existing.cooldownUntil = new Date(
        Date.now() + COOLDOWN_DAYS * 24 * 60 * 60 * 1000
      ).toISOString();
      existing.consecutiveFailures = 0;
      existing.consecutiveZeroOutput = 0;
    }

    this.state.sourceStats[sourceId] = existing;
  }

  recordChannelOutcome(channelName: string, angle: string, publishedDelta: number, dateStr: string): void {
    const key = channelName.trim();
    if (!key) return;
    const stats = this.state.channelStats[key] || {
      mentions: 0,
      published: 0,
      recentAngles: [],
    };
    stats.mentions += 1;
    stats.published += publishedDelta;
    stats.lastCoveredDate = dateStr;
    if (angle) {
      stats.recentAngles = [angle, ...stats.recentAngles.filter((a) => a !== angle)].slice(0, 5);
    }
    this.state.channelStats[key] = stats;
  }

  /** 自动记录行业新闻中高频出现但不在种子池的新海外买家/分销商 */
  recordDiscoveredCompany(companyName: string, clusterId: ClusterId, seedChannelsLower: Set<string>): void {
    const clean = companyName.trim();
    if (clean.length < 2 || seedChannelsLower.has(clean.toLowerCase())) return;
    const key = `${clusterId}::${clean.toLowerCase()}`;
    const nowIso = new Date().toISOString();
    const existing = this.state.discoveredChannels[key];
    if (existing) {
      existing.count += 1;
      existing.lastSeen = nowIso;
    } else {
      this.state.discoveredChannels[key] = {
        name: clean,
        clusterId,
        count: 1,
        firstSeen: nowIso,
        lastSeen: nowIso,
      };
    }
  }

  /** 为 AI planner 汇总指定行业簇的历史渠道覆盖与转化反馈 */
  getPlannerFeedback(channels: string[]): string {
    const lines = channels.map((ch) => {
      const s = this.state.channelStats[ch];
      if (!s) return `- ${ch}: 从未覆盖`;
      return `- ${ch}: 上次覆盖=${s.lastCoveredDate || '未知'}, 查询次数=${s.mentions}, 发布=${s.published}, 近期角度=[${s.recentAngles.join('; ')}]`;
    });

    const rising = Object.values(this.state.discoveredChannels)
      .filter((d) => d.count >= 3)
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
      .map((d) => `${d.name}(出现${d.count}次)`);

    const risingNote = rising.length > 0 ? `\n近期新闻高频新发现企业：${rising.join(', ')}` : '';
    return lines.join('\n') + risingNote;
  }

  /** 保存单次运行战报（含 dry-run 输出，便于回溯与排查） */
  saveRunSummary(summary: RunSummary, articles?: unknown[]): string {
    if (!fs.existsSync(RUNS_DIR)) {
      fs.mkdirSync(RUNS_DIR, { recursive: true });
    }
    const suffix = summary.dryRun ? '-dry-run' : '';
    const fileName = `${summary.date}_${summary.clusterId}${suffix}.json`;
    const filePath = path.join(RUNS_DIR, fileName);
    fs.writeFileSync(
      filePath,
      JSON.stringify({ summary, articles: articles || [] }, null, 2),
      'utf-8'
    );
    return filePath;
  }
}
