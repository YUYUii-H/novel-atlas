import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { canonicalModel, providerOptions, probeApi } from '../electron/provider';

test('DeepSeek spelling correction and JSON options stay scoped to the official host', () => {
  assert.equal(canonicalModel('https://api.deepseek.com/', 'deepseekv4.1falsh'), 'deepseek-flash');
  assert.equal(canonicalModel('https://other.example/', 'deepseekv4.1falsh'), 'deepseekv4.1falsh');
  assert.equal(canonicalModel('https://api.deepseek.com/', 'custom-model'), 'custom-model');
  assert.deepEqual(providerOptions('https://api.deepseek.com'), { thinking: { type: 'disabled' }, response_format: { type: 'json_object' } });
  assert.deepEqual(providerOptions('https://other.example'), {});
});
test('connection probe verifies JSON, classifies HTTP errors, never exposes response secrets', async () => {
  let status = 200, content = '{"answer":"ok","suggestions":[]}', sent: any;
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part; sent = JSON.parse(raw);
    assert.equal(req.headers.authorization, 'Bearer test-key');
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(status === 200 ? JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 17 } }) : '{"error":"secret-error-data"}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const input = { endpoint: `http://127.0.0.1:${(server.address() as { port: number }).port}`, model: 'test-model', maxTokens: 4096 };
  try {
    const success = await probeApi(input, 'test-key'); assert(success.ok); assert.equal(success.tokens, 17); assert.equal(sent.max_tokens, 256); assert(sent.messages[1].content.startsWith('Connection test.'));
    content = 'unstructured prose'; assert.equal((await probeApi(input, 'test-key')).ok, false);
    for (const code of [400, 401, 402, 404, 429, 500]) { status = code; const result = await probeApi(input, 'test-key'); assert.equal(result.ok, false); assert.equal(result.status, code); assert(!result.message.includes('secret-error-data')); }
  } finally { server.close(); }
});
