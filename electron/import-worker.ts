import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseEbook } from './importers';
(async () => {
  if ((await fs.stat(workerData.source)).size > 60_000_000) throw new Error('文件超过 60 MB，请分卷导入。');
  return parseEbook(path.basename(workerData.source), await fs.readFile(workerData.source), workerData.scratch);
})().then(book => parentPort!.postMessage({ book })).catch(error => parentPort!.postMessage({ error: error instanceof Error ? error.message : '电子书解析失败' }));
