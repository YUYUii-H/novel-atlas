import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { parseNovel, applySuggestions, type Job } from '../core/model';
import { emptyProject } from '../core/demo';
import { planFor, requestBudget, mergeSuggestions } from '../core/analysis-plan';
import { locateEvidence } from '../core/evidence';
import { reviewProblems, withDependencies } from '../core/review';
import { AnalysisService, validateReply } from '../electron/analysis';
import { Store } from '../electron/store';

test('long chapters retain identity; plan covers the complete chapter without gaps', () => {
  const text = '这是一段很长的小说正文，人物走过山道继续赶路。\n'.repeat(2400) + '独特章末内容。';
  const chapters = parseNovel(`第一章 长夜\n${text}`); assert.equal(chapters.length, 1); assert(chapters[0].text.length > 40000);
  const p = emptyProject(); p.chapters = chapters; const plan = planFor(p, 1, 1, 1300);
  assert.equal(plan[0].start, 0); assert.equal(plan.at(-1)!.end, chapters[0].text.length);
  assert.equal(plan.map(c => chapters[0].text.slice(c.start, c.end)).join(''), chapters[0].text);
  assert(requestBudget({ endpoint: '', model: '', hasKey: false, maxTokens: 4096, contextTokens: 8192 }).segmentChars < 3600);
});
test('evidence handles punctuation and one typo, preserves source, rejects fabricated and ambiguous quotes', () => {
  const source = '顾青在山道上遇见了江瑶，两个人决定一起去书院求学。';
  const normalized = locateEvidence(source, '顾青在山道上遇见了江瑶, 两个人决定一起去书院求学。'); assert.equal(normalized?.method, 'normalized'); assert.equal(normalized?.quote, source);
  const approximate = locateEvidence(source, source.replace('江瑶', '江遥')); assert.equal(approximate?.method, 'approximate'); assert.equal(approximate?.quote, source);
  assert.equal(locateEvidence(source, '两个陌生的人在海上遭遇了风暴，决定回家。'), null);
  assert.equal(locateEvidence(source, '顾青遇到江遥'), null);
  assert.equal(locateEvidence(`${source}\n${source}`, source.replace('江瑶', '江遥')), null);
});
test('one malformed candidate does not discard the rest; typo quotes require review', () => {
  const p = emptyProject(), source = '顾青在山道上遇见了江瑶，两个人决定一起去书院求学。';
  const reply = validateReply(JSON.stringify({ answer: '人物有错字疑点', suggestions: [{ type: 'unknown', chapter: 1 }, { type: 'character', name: '江遥', chapter: 1, quote: source.replace('瑶', '遥'), kind: 'explicit' }] }), p, { from: 1, to: 1, mode: 'reading' }, source, 1);
  assert.equal(reply.suggestions.length, 1); assert.equal(reply.rejected, 1); assert.equal(reply.suggestions[0].quote, source); assert.equal(reply.suggestions[0].quoteMatch, 'approximate'); assert(reply.suggestions[0].reviewNotes?.length);
});
test('repeat pending characters produce valid profile references; dependency selection is explicit', () => {
  const p = emptyProject(), character = { type: 'character' as const, name: '顾青', bio: '旅行者', chapter: 1, quote: '', kind: 'creative' as const };
  const suggestions = mergeSuggestions(p, [character], [{ ...character, bio: '决定去书院' }, { type: 'event', title: '出发', participants: ['顾青'], chapter: 1, quote: '', kind: 'creative' }]);
  assert.equal(suggestions[1].type, 'profile'); assert.equal(suggestions[1].characterId, '顾青');
  assert(reviewProblems(p, suggestions, 2, [2]).length); assert.deepEqual(withDependencies(p, suggestions, [1, 2]), [0, 1, 2]);
  const job = { projectId: p.id, baseRevision: 0, status: 'completed', suggestions } as Job;
  const next = applySuggestions(p, job, [0, 1, 2]); assert.equal(next.characters[0].facts.length, 2); assert.equal(next.events.length, 1);
});

test('cancellation retains completed progress and starts no further requests', async () => {
  const store = new Store(':memory:'), p = store.create('取消测试'); p.chapters = parseNovel('第一章\n' + '人物沿着山道继续前进。'.repeat(800)); store.update(p);
  let calls = 0, finish!: (j: Job) => void;
  const server = createServer(async (req, res) => { for await (const _ of req) {} calls++; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: '{"answer":"已审查","suggestions":[]}' }, finish_reason: 'stop' }] })); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const done = new Promise<Job>(resolve => finish = resolve);
  const service = new AnalysisService(store, () => ({ endpoint: `http://127.0.0.1:${(server.address() as { port: number }).port}`, model: 'test', hasKey: false, maxTokens: 1024 }), async () => '', j => { if (j.completed === 1 && j.status === 'running') service.cancel(j.id); if (j.status !== 'running') finish(j); });
  try { service.start({ task: '整章审查', from: 1, to: 1, mode: 'reading' }); const cancelled = await done; assert.equal(cancelled.status, 'cancelled'); assert.equal(calls, 2); assert.equal(cancelled.completed, 1); assert(cancelled.coverage![0].processed < cancelled.coverage![0].total); }
  finally { service.cancelAll(); server.close(); store.close(); }
});

test('adaptive splitting covers chapter tail, carries memory, survives failure and resumes exact ranges', async () => {
  const store = new Store(':memory:'); const p = store.create('长章测试');
  p.chapters = parseNovel('第一章\n' + '顾青在山道上遇见了江遥，两个人决定一起去书院求学。\n'.repeat(460) + '两个人终于抵达书院门口，章末发生了最后一个重要事件。'); store.update(p);
  let calls = 0, memorySeen = false, forceFailure = false;
  const ranges: { start: number; end: number }[] = [];
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part; const body = JSON.parse(raw), content = JSON.parse(body.messages[1].content); calls++;
    res.setHeader('Content-Type', 'application/json');
    if (calls === 1) { res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{' } }], usage: { total_tokens: 10 } })); return; }
    if (calls === 2) { res.writeHead(400); res.end('{"error":"maximum context length exceeded"}'); return; }
    if (forceFailure) { forceFailure = false; res.writeHead(500); res.end('{}'); return; }
    ranges.push(content.range); memorySeen ||= content.memory.some((s: any) => s.name === '顾青' && s.bio);
    const suggestions = content.range.start === 0 ? [{ type: 'character', name: '顾青', bio: '去书院求学', chapter: 1, quote: content.text.slice(0, 25), kind: 'explicit' }] : content.range.end === content.range.total ? [{ type: 'event', title: '抵达书院', participants: ['顾青'], chapter: 1, quote: '两个人终于抵达书院门口，章末发生了最后一个重要事件。', kind: 'explicit' }] : [];
    if (ranges.length === 1) forceFailure = true;
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ answer: '已审查', suggestions }) } }], usage: { total_tokens: 10 } }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let done!: (job: Job) => void;
  const terminal = () => new Promise<Job>(resolve => { done = resolve; });
  const service = new AnalysisService(store, () => ({ endpoint, model: 'test', hasKey: false, maxTokens: 2048 }), async () => '', j => { if (j.status !== 'running') done(j); });
  try {
    const failedPromise = terminal(); const started = service.start({ task: '整章审查', from: 1, to: 1, mode: 'reading' });
    const failed = await failedPromise; assert.equal(failed.status, 'failed'); assert.equal(failed.completed, 1); assert(failed.coverage![0].processed > 0); assert(failed.chunks!.length > planFor(p, 1, 1).length);
    const retryPromise = terminal(); service.retry(started.id); const completed = await retryPromise;
    assert.equal(completed.status, 'completed', completed.error); assert(memorySeen); assert.equal(completed.coverage![0].processed, p.chapters[0].text.length);
    const successfulRanges = [...new Map(ranges.map(r => [`${r.start}:${r.end}`, r])).values()].sort((a, b) => a.start - b.start);
    assert.equal(successfulRanges.map(r => p.chapters[0].text.slice(r.start, r.end)).join(''), p.chapters[0].text);
    assert(completed.suggestions.some(s => s.title === '抵达书院')); assert.equal(completed.completed, completed.total);
    const revised = service.revise(started.id, 0, { ...completed.suggestions[0], name: '顾清' }); assert.equal(revised.suggestions.at(-1)!.participants![0], '顾清');
    store.apply(started.id, [0, 1], p.revision); assert.equal(store.get().events[0].participants[0], store.get().characters[0].id);
  } finally { service.cancelAll(); server.close(); store.close(); }
});

test('portrait analysis reads one character across chapters and writes labelled facts', async () => {
  const store = new Store(':memory:'), p = store.create('画像测试');
  p.chapters = parseNovel('第一章 山道\n顾青在山道上遇见了江遥。顾青说自己是赶考的旧友。\n第二章 书院\n顾青替江遥指明去书院的路，转身离开。');
  p.characters = [{ id: 'c1', name: '顾青', aliases: [], group: '', chapter: 1, facts: [], locked: false }];
  store.update(p);
  let focusSeen = '', sent: any = null;
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part;
    const body = JSON.parse(raw); sent = JSON.parse(body.messages[1].content); focusSeen = sent.focus?.name || '';
    assert.match(body.messages[0].content, /人物画像/);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ answer: '顾青是引路人。', sections: [
      { label: '身份', text: '赶考的旧友，为江遥指路。', chapter: 1, quote: '顾青说自己是赶考的旧友。', kind: 'explicit' },
      { label: '性格', text: '指完路便「转身离开」，不多停留。', chapter: 2, quote: '顾青替江遥指明去书院的路，转身离开。', kind: 'explicit' },
      { label: '疑点', text: '资料不足。', chapter: 9, quote: '原文中并不存在的句子' },
    ] }) } }], usage: { total_tokens: 12 } }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let done!: (job: Job) => void; const terminal = () => new Promise<Job>(resolve => { done = resolve; });
  const service = new AnalysisService(store, () => ({ endpoint, model: 'test', hasKey: false, maxTokens: 2048 }), async () => '', j => { if (j.status !== 'running') done(j); });
  try {
    const wait = terminal(); const started = service.start({ task: '人物画像', from: 1, to: 2, mode: 'reading', focus: 'c1' });
    assert.equal(started.focus, 'c1'); assert.equal(started.total, 1);
    const job = await wait;
    assert.equal(job.status, 'completed', job.error);
    assert.equal(focusSeen, '顾青');
    assert.deepEqual(sent.excerpts.map((e: any) => e.chapter), [1, 2]);
    assert.deepEqual(job.suggestions.map(s => s.factLabel), ['身份', '性格', '疑点']);
    assert.equal(job.suggestions[2].chapter, 2);
    assert.equal(job.suggestions[2].quote, '');
    assert(job.suggestions[2].reviewNotes?.length);
    assert(job.warnings.length);
    const next = applySuggestions(store.get(), job, [0, 1]);
    assert.deepEqual(next.characters[0].facts.map(f => f.label), ['身份', '性格']);
    assert.match(next.characters[0].facts[0].value, /赶考的旧友/);
  } finally { service.cancelAll(); server.close(); store.close(); }
});
