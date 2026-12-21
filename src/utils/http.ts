import { ProxyAgent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from 'undici';

let cachedProxyUrl: string | undefined;
let cachedProxyAgent: ProxyAgent | undefined;

function getProxyAgent(): ProxyAgent | undefined {
  const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
  if (!proxyUrl) return undefined;
  if (proxyUrl !== cachedProxyUrl) {
    cachedProxyUrl = proxyUrl;
    cachedProxyAgent = new ProxyAgent(proxyUrl);
  }
  return cachedProxyAgent;
}

export interface FetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** 网络瞬断/超时时的自动重试次数（默认 1 次，POST 建议传 0） */
  retries?: number;
  /** 推送本机或内网 GTB 服务时传 true，强制绕过代理直连 */
  bypassProxy?: boolean;
}

export const DEFAULT_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

/**
 * 统一 HTTP 请求封装：支持超时中止、网络瞬断自动重试、可选海外代理、以及向 GTB 内网直连时自动绕过代理
 */
export async function httpFetch(url: string, options: FetchOptions = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 15000,
    retries = method.toUpperCase() === 'GET' ? 1 : 0,
    bypassProxy = false,
  } = options;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const init: UndiciRequestInit = {
      method,
      headers,
      body,
      signal: controller.signal,
      redirect: 'follow',
    };

    if (!bypassProxy) {
      const agent = getProxyAgent();
      if (agent) {
        init.dispatcher = agent;
      }
    }

    try {
      return await undiciFetch(url, init);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await sleep(600);
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
