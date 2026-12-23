import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AnalysisService, validateReply, endpointUrl } from '../electron/analysis';
import { Store } from '../electron/store';
import { demoProject } from '../core/demo';
import type { Job } from '../core/model';

test('API 地址归一化，拒绝不安全远程地址与内嵌凭据', () => {
  assert.equal(endpointUrl('https://example.com/v1/'), 'https://example.com/v1/chat/completions');
  assert.equal(endpointUrl('http://127.0.0.1:9000/v1'), 'http://127.0.0.1:9000/v1/chat/completions');
  assert.throws(() => endpointUrl('http://example.com/v1'));
  assert.throws(() => endpointUrl('https://secret@example.com/v1'));
});
test('范围和原文证据校验拒绝编造内容与后文章节', () => {
  const p = demoProject(), text = p.chapters[0].text;
  const reply = validateReply(JSON.stringify({ answer: '分析', suggestions: [
    { type: 'character', name: '人物一', chapter: 1, quote: text.slice(0, 8), kind: 'explicit' },
    { type: 'event', title: '不存在', chapter: 1, quote: '完全伪造的原文', kind: 'explicit' },
    { type: 'event', title: '后文', chapter: 6, quote: text.slice(0, 8), kind: 'explicit' },
  ] }), p, { from: 1, to: 1, mode: 'reading' }, text, 1);
  assert.equal(reply.suggestions.length, 1); assert.equal(reply.warnings.length, 2);
  assert.throws(() => validateReply('hello', p, { from: 1, to: 1, mode: 'reading' }, text, 1), /JSON/);
});
test('使用本机模拟 API 验证请求、候选隔离、应用与撤销', async () => {
  const store = new Store(':memory:');
  let captured: any;
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    captured = JSON.parse(body); const context = JSON.parse(captured.messages[1].content);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: '雨夜来到雁城。', suggestions: [{ type: 'profile', characterId: 'lin', bio: '随身携带旧地图。', chapter: 1, quote: context.text.slice(0, 20), kind: 'explicit' }] }) }, finish_reason: 'stop' }], usage: { total_tokens: 123 } }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  let finish!: (job: Job) => void;
  const done = new Promise<Job>(resolve => finish = resolve);
  const service = new AnalysisService(store, () => ({ endpoint: `http://127.0.0.1:${port}/v1`, model: 'local-test', hasKey: false, maxTokens: 1024 }), async () => '', j => { if (j.status !== 'running') finish(j); });
  try {
    service.start({ task: '整理人物', from: 1, to: 1, mode: 'reading' });
    const job = await done;
    assert.equal(job.status, 'completed', job.error); assert.equal(captured.model, 'local-test');
    assert.equal(store.get().revision, 0); assert.equal(job.suggestions.length, 1); assert.equal(job.tokens, 123);
    store.apply(job.id, [0], 0); assert.equal(store.get().characters[0].facts.length, 2);
    assert.throws(() => store.apply(job.id, [0], 1), /已经应用/);
    store.history('undo', 1); assert.equal(store.get().characters[0].facts.length, 1);
  } finally { server.close(); store.close(); }
});
