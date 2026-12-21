import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { ALL_CLUSTER_IDS } from './config/clusters';
import { runPipeline } from './pipeline';
import { ClusterId } from './types';

function loadEnvFiles(): void {
  const root = process.cwd();
  // .env.local 优先于 .env，系统已注入的环境变量优先级最高
  for (const name of ['.env.local', '.env']) {
    const filePath = path.join(root, name);
    if (fs.existsSync(filePath)) {
      dotenv.config({ path: filePath, override: false });
    }
  }
}

function parseCliArgs(argv: string[]) {
  let clusterId: ClusterId | undefined;
  let dryRun = false;
  let skipSearch = false;
  let targetCount: number | undefined;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--no-search') {
      skipSearch = true;
    } else if (arg.startsWith('--cluster=')) {
      const val = arg.slice('--cluster='.length).trim() as ClusterId;
      if (!ALL_CLUSTER_IDS.includes(val)) {
        throw new Error(
          `无效的 --cluster 参数 "${val}"。可选值：${ALL_CLUSTER_IDS.join(', ')}`
        );
      }
      clusterId = val;
    } else if (arg.startsWith('--limit=')) {
      const n = parseInt(arg.slice('--limit='.length), 10);
      if (Number.isNaN(n) || n <= 0) {
        throw new Error(`无效的 --limit 参数: ${arg}`);
      }
      targetCount = n;
    }
  }

  return { clusterId, dryRun, skipSearch, targetCount };
}

async function main() {
  loadEnvFiles();
  const options = parseCliArgs(process.argv.slice(2));
  await runPipeline(options);
}

main().catch((err) => {
  console.error('[Fatal] 任务执行异常退出:', err);
  process.exit(1);
});
