import type { ApiInput, ApiCheck } from '../core/model';

export function endpointUrl(base: string) {
  const u = new URL(base.trim());
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) throw new Error('远程 API 请使用 HTTPS；本机服务可使用 HTTP。');
  if (u.username || u.password || u.search || u.hash) throw new Error('API 地址不能包含密码、查询参数或片段。');
  u.pathname = u.pathname.replace(/\/$/, '');
  if (!u.pathname.endsWith('/chat/completions')) u.pathname += '/chat/completions';
  return u.toString();
}
export function canonicalModel(endpoint: string, model: string) {
  if (new URL(endpoint).hostname === 'api.deepseek.com' && ['deepseekv4.1falsh', 'deepseek-v4.1-flash', 'deepseekv4.1flash'].includes(model.toLowerCase())) return 'deepseek-flash';
  return model;
}
export function providerOptions(endpoint: string) {
  return new URL(endpoint).hostname === 'api.deepseek.com' ? { thinking: { type: 'disabled' }, response_format: { type: 'json_object' } } : {};
}
export function errorForStatus(status: number) {
  if (status === 400 || status === 422) return `API 拒绝请求（HTTP ${status}）。请核对模型 ID 与参数；DeepSeek V4.1 Flash 的 API 名称是 deepseek-flash。`;
  if (status === 401 || status === 403) return `API 鉴权失败（HTTP ${status}），请检查密钥与访问权限。`;
  if (status === 402) return 'API 余额不足（HTTP 402），请检查服务账户。';
  if (status === 404) return 'API 路径或模型不存在（HTTP 404），请核对基础地址和模型 ID。';
  if (status === 429) return 'API 限流或额度不足（HTTP 429），请稍后再试。';
  return `API 返回 HTTP ${status}，请检查服务状态。`;
}
export async function probeApi(input: ApiInput, key: string): Promise<ApiCheck> {
  const start = Date.now(), model = canonicalModel(input.endpoint, input.model);
  try {
    const response = await fetch(endpointUrl(input.endpoint), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000), headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: 'Return JSON only, no markdown.' }, { role: 'user', content: 'Connection test. Return {"answer":"ok","suggestions":[]}.' }], stream: false, max_tokens: 256, ...providerOptions(input.endpoint) }) });
    if (!response.ok) return { ok: false, status: response.status, message: errorForStatus(response.status), model, elapsedMs: Date.now() - start };
    const data = await response.json();
    let valid = false;
    try { const result = JSON.parse(data.choices?.[0]?.message?.content?.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); valid = typeof result.answer === 'string' && Array.isArray(result.suggestions); } catch {}
    return { ok: valid, status: response.status, message: valid ? '连接成功，鉴权与 JSON 输出正常。' : '连接成功，但未返回应用需要的 JSON 结构。请确认模型支持结构化输出。', model, elapsedMs: Date.now() - start, tokens: Number(data.usage?.total_tokens) || undefined };
  } catch (error) {
    return { ok: false, message: error instanceof Error && error.name === 'TimeoutError' ? '连接超时，请检查服务或网络后重试。' : '无法连接 API，请检查地址、网络或系统代理。', model, elapsedMs: Date.now() - start };
  }
}
