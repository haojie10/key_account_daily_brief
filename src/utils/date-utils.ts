/**
 * 北京时间（UTC+8）与新闻时效判断工具
 */

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 获取当前北京时间的 Date 对象（仅用于读取年/月/日/星期，不用于时间戳比较） */
export function getBeijingNow(): Date {
  const now = new Date();
  return new Date(now.getTime() + BEIJING_OFFSET_MS + now.getTimezoneOffset() * 60 * 1000);
}

/** 获取当前北京时间的 YYYY-MM-DD */
export function getBeijingDateStr(): string {
  const bj = getBeijingNow();
  const year = bj.getFullYear();
  const month = String(bj.getMonth() + 1).padStart(2, '0');
  const day = String(bj.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 获取当前北京时间的星期几（0=周日, 1=周一 ... 6=周六） */
export function getBeijingDayOfWeek(): number {
  return getBeijingNow().getDay();
}

/** 获取当前北京时间的 ISO 字符串（用于日志） */
export function getBeijingISOString(): string {
  return getBeijingNow().toISOString().replace('Z', '+08:00');
}

/**
 * 解析相对日期或标准日期字符串为 YYYY-MM-DD（无法解析时返回 undefined）
 */
export function parseDateToYmd(dateStr: string | undefined): string | undefined {
  if (!dateStr) return undefined;
  const trimmed = dateStr.trim();
  const lower = trimmed.toLowerCase();
  const nowMs = Date.now();

  if (/^(just now|today)$/i.test(lower) || /\d+\s*(hour|minute|min|second|sec)s?\s*ago/i.test(lower)) {
    return toBeijingYmd(new Date(nowMs));
  }
  if (lower === 'yesterday') {
    return toBeijingYmd(new Date(nowMs - 24 * 60 * 60 * 1000));
  }
  const daysMatch = lower.match(/(\d+)\s*days?\s*ago/i);
  if (daysMatch) {
    return toBeijingYmd(new Date(nowMs - parseInt(daysMatch[1], 10) * 24 * 60 * 60 * 1000));
  }
  const weeksMatch = lower.match(/(\d+)\s*weeks?\s*ago/i);
  if (weeksMatch) {
    return toBeijingYmd(new Date(nowMs - parseInt(weeksMatch[1], 10) * 7 * 24 * 60 * 60 * 1000));
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return toBeijingYmd(parsed);
  }
  return undefined;
}

function toBeijingYmd(date: Date): string {
  const bj = new Date(date.getTime() + BEIJING_OFFSET_MS + date.getTimezoneOffset() * 60 * 1000);
  const y = bj.getFullYear();
  const m = String(bj.getMonth() + 1).padStart(2, '0');
  const d = String(bj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 判断日期是否在最近 N 天内；若日期缺失返回 false
 */
export function isWithinDays(dateStr: string | undefined, days: number): boolean {
  if (!dateStr) return false;
  const lower = dateStr.toLowerCase().trim();

  if (/^(just now|today|yesterday)$/i.test(lower)) return true;
  if (/\d+\s*(hour|minute|min|second|sec)s?\s*ago/i.test(lower)) return true;

  const daysMatch = lower.match(/(\d+)\s*days?\s*ago/i);
  if (daysMatch) return parseInt(daysMatch[1], 10) <= days;

  const weeksMatch = lower.match(/(\d+)\s*weeks?\s*ago/i);
  if (weeksMatch) return parseInt(weeksMatch[1], 10) * 7 <= days;

  if (/\d+\s*(month|year)s?\s*ago/i.test(lower)) return false;

  const parsed = new Date(dateStr);
  if (!Number.isNaN(parsed.getTime())) {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return parsed.getTime() >= cutoff;
  }
  return false;
}
