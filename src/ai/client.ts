import OpenAI from 'openai';

let cachedClient: OpenAI | null = null;

export function getDeepSeekClient(): OpenAI {
  if (!cachedClient) {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      throw new Error('缺少环境变量 DEEPSEEK_API_KEY，无法调用 DeepSeek 模型');
    }
    cachedClient = new OpenAI({
      apiKey,
      baseURL: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
    });
  }
  return cachedClient;
}

export function getDeepSeekModel(): string {
  return process.env.DEEPSEEK_MODEL || 'deepseek-chat';
}
