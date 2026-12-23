import test from 'node:test';
import assert from 'node:assert/strict';
import { demoProject, emptyProject } from '../core/demo';
import { projectAt, mutateProject, parseNovel, validateProject, applySuggestions, type Job } from '../core/model';

test('阅读进度同时过滤人物、别名、设定、关系与事件', () => {
  const p = demoProject();
  p.characters[0].aliases.push({ name: '后文身份', chapter: 6 });
  p.characters[0].facts.push({ id: 'later', label: '身份', value: '后文秘密', chapter: 6, kind: 'explicit', evidence: null });
  const q = projectAt(p, { chapter: 2, storyTime: null });
  assert.equal(q.characters.length, 4);
  assert(!JSON.stringify(q.characters).includes('后文'));
  assert(q.relationships.every(r => r.chapter <= 2));
  assert.equal(q.events.length, 2);
  assert(q.chapters.every(c => c.order <= 2));
});
test('故事时间的关系区间开始包含、结束不包含', () => {
  const p = demoProject();
  const query = (time: number) => projectAt(p, { chapter: 6, storyTime: time }).relationships.filter(r => r.source === 'lin' && r.target === 'lu').map(r => r.label);
  assert.deepEqual(query(3), ['旧友']); assert.deepEqual(query(4), ['生隙']); assert.deepEqual(query(6), ['和解']);
  assert(!projectAt(p, { chapter: 2, storyTime: 6 }).relationships.some(r => r.label === '和解'));
});
test('章节解析支持中文标题、Markdown 和 CRLF；追加不覆盖旧文本', () => {
  const chapters = parseNovel('\uFEFF# 第一章 相遇\r\n甲遇到乙。\r\n## 第二章 出发\r\n两人同行。');
  assert.equal(chapters.length, 2); assert.equal(chapters[0].text, '甲遇到乙。');
  const p = demoProject(), changed = mutateProject(p, { type: 'import', chapters, title: 'novel.txt' }, p.revision);
  assert.equal(changed.chapters.length, 8); assert.equal(changed.chapters[6].order, 7); assert.equal(p.chapters.length, 6);
  assert.throws(() => parseNovel('  \n '), /没有/);
});
test('拒绝悬空关系、无效区间、版本冲突及使用中的阶段删除', () => {
  const p = demoProject();
  assert.throws(() => mutateProject(p, { type: 'rename', title: '新名称' }, 99), /已更新/);
  assert.throws(() => mutateProject(p, { type: 'relationship', value: { ...p.relationships[0], target: 'missing' } }, 0), /不存在/);
  assert.throws(() => mutateProject(p, { type: 'relationship', value: { ...p.relationships[0], start: 3, end: 2 } }, 0), /结束阶段/);
  assert.throws(() => mutateProject(p, { type: 'stages', value: p.stages.slice(0, 3) }, 0), /引用/);
});
test('删除人物同时清理连线和事件引用，原对象不被修改', () => {
  const p = demoProject(), q = mutateProject(p, { type: 'remove', entity: 'character', id: 'lin' }, 0);
  assert(!q.relationships.some(r => r.source === 'lin' || r.target === 'lin'));
  assert(q.events.every(e => !e.participants.includes('lin')));
  assert(p.characters.some(c => c.id === 'lin')); validateProject(q);
});
function job(p = emptyProject()): Job { return { id: 'j', projectId: p.id, baseRevision: p.revision, status: 'completed', task: '测试', from: 1, to: 1, mode: 'creative', completed: 1, total: 1, answer: '', suggestions: [], warnings: [], createdAt: new Date().toISOString(), tokens: 0 }; }
test('模型新增人物和依赖事件在一个事务模型中提交，缺失依赖被拒绝', () => {
  const p = emptyProject(), j = job(p);
  j.suggestions = [{ type: 'character', name: '甲', bio: '旅行者', chapter: 1, quote: '', kind: 'creative' }, { type: 'event', title: '出发', participants: ['甲'], chapter: 1, quote: '', kind: 'creative' }];
  assert.throws(() => applySuggestions(p, j, [1]), /不存在/);
  assert.equal(p.characters.length, 0);
  const next = applySuggestions(p, j, [0, 1]); assert.equal(next.characters.length, 1); assert.equal(next.events[0].participants[0], next.characters[0].id);
});
test('API 不覆盖锁定人物；旧版本、跨项目和已应用建议被拒绝', () => {
  const p = demoProject(), j = job(p); p.characters[0].locked = true;
  j.suggestions = [{ type: 'profile', characterId: 'lin', bio: '新设定', chapter: 1, quote: '', kind: 'creative' }];
  assert.throws(() => applySuggestions(p, j, [0]), /锁定/);
  assert.throws(() => applySuggestions({ ...p, revision: 2 }, j, [0]), /已有修改/);
  assert.throws(() => applySuggestions(p, { ...j, projectId: 'other' }, [0]), /另一个/);
  assert.throws(() => applySuggestions(p, { ...j, status: 'applied' }, [0]), /已经应用/);
});
