import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../electron/store';

test('SQLite 编辑跨重启保存，撤销重做仍然有效，修订号保持递增', () => {
  const root = path.resolve('test-results'); mkdirSync(root, { recursive: true });
  const filename = path.join(mkdtempSync(path.join(root, 'store-')), 'test.sqlite');
  let store = new Store(filename); const original = store.get();
  store.mutate({ type: 'rename', title: '我的小说' }, original.revision); store.close();
  store = new Store(filename); assert.equal(store.get().title, '我的小说');
  const undone = store.history('undo', 1); assert.equal(undone.title, original.title); assert.equal(undone.revision, 2);
  const redone = store.history('redo', 2); assert.equal(redone.title, '我的小说'); assert.equal(redone.revision, 3);
  store.history('undo', 3); store.mutate({ type: 'rename', title: '新分支' }, 4); assert.equal(store.historyState().canRedo, false); store.close();
});
test('无效写入不会破坏项目，项目导入生成独立 ID', () => {
  const store = new Store(':memory:'), p = store.get();
  assert.throws(() => store.mutate({ type: 'rename', title: '' }, 0)); assert.equal(store.get().revision, 0);
  const q = store.import(p); assert.notEqual(q.id, p.id); assert.equal(store.list().length, 2); store.close();
});
