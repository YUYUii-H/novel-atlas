import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchWithRetry } from '../electron/analysis';

async function serve(statuses: number[]) {
  let calls = 0;
  const server = createServer((_, res) => { const status = statuses[Math.min(calls++, statuses.length - 1)]; res.writeHead(status); res.end('{}'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, calls: () => calls, close: () => server.close() };
}

test('限流和网关错误自动退避重试，500 不重复计费，取消立即停止', async () => {
  const transient = await serve([503, 429, 200]); const notes: string[] = [];
  const ok = await fetchWithRetry(transient.url, () => ({}), new AbortController().signal, m => notes.push(m), 3, 5);
  assert.equal(ok.status, 200); assert.equal(transient.calls(), 3); assert.equal(notes.length, 2); assert.match(notes[0], /HTTP 503/);
  transient.close();

  const fatal = await serve([500, 200]);
  const failed = await fetchWithRetry(fatal.url, () => ({}), new AbortController().signal, () => {}, 3, 5);
  assert.equal(failed.status, 500); assert.equal(fatal.calls(), 1);
  fatal.close();

  const busy = await serve([503]); const controller = new AbortController();
  const pending = fetchWithRetry(busy.url, () => ({}), controller.signal, () => controller.abort(), 3, 5000);
  await assert.rejects(pending, /已取消/); assert.equal(busy.calls(), 1);
  busy.close();
});
