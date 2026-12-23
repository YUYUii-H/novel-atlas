import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEbook, decodePalmDoc, htmlText } from '../electron/importers';
import { bodies, epubFixture, mobiFixture, updbFixture, palmFixture } from './ebook-fixtures';

test('EPUB follows spine rather than ZIP/manifest order; decodes Chinese paths and strips scripts', async () => {
  const book = await parseEbook('小说.epub', epubFixture(), '.');
  assert.equal(book.title, '山中来客'); assert.equal(book.chapters?.length, 2);
  assert.deepEqual(book.chapters?.map(c => c.text), bodies);
  assert.equal(book.chapters?.[0].title, '第一章 山中来客');
  assert(!book.text.includes('不应'));
});
test('MOBI and PRC support plain and PalmDOC-compressed Chinese text', async () => {
  for (const compressed of [false, true]) for (const palm of [false, true]) {
    const book = await parseEbook(palm ? '小说.prc' : '小说.mobi', mobiFixture(compressed, palm), '.');
    assert.deepEqual(book.chapters?.map(c => c.text), bodies);
    assert.equal(book.chapters?.[1].order, 2);
  }
});
test('UPDB preserves UTF-16 chapter names with ASCII count in its mixed-encoding header', async () => {
  const book = await parseEbook('小说.updb', updbFixture(), '.');
  assert.equal(book.title, '山中来客'); assert.equal(book.chapters?.[1].title, '同行');
  assert.deepEqual(book.chapters?.map(c => c.text), bodies);
});
test('legacy Haodoo PDB decodes Big5 text', async () => {
  const chinese = Buffer.from([0xa4, 0xa4, 0xa4, 0xe5]); // 中文 in Big5
  const header = Buffer.concat([chinese, Buffer.from([27]), Buffer.from('1'), Buffer.from([27]), chinese]);
  const book = await parseEbook('小说.pdb', palmFixture('BOOKMTIT', [header, chinese]), '.');
  assert.equal(book.title, '中文'); assert.equal(book.chapters?.[0].text, '中文');
});
test('PalmDOC decoder handles overlap, space pairs and rejects corrupt backreferences', () => {
  assert.equal(Buffer.from(decodePalmDoc(Buffer.from([97, 98, 99, 0x80, 0x1b]))).toString(), 'abcabcabc');
  assert.equal(Buffer.from(decodePalmDoc(Buffer.from([0xe1]))).toString(), ' a');
  assert.throws(() => decodePalmDoc(Buffer.from([0x80, 0x10])), /回溯/);
  assert.throws(() => decodePalmDoc(Buffer.from([3, 65])), /截断/);
});
test('encrypted and damaged ebooks fail explicitly instead of importing gibberish', async () => {
  await assert.rejects(parseEbook('drm.epub', epubFixture(true), '.'), /DRM/);
  await assert.rejects(parseEbook('drm.mobi', mobiFixture(false, false, true), '.'), /DRM/);
  const broken = updbFixture(); broken.writeUInt32BE(1, 78);
  await assert.rejects(parseEbook('broken.updb', broken, '.'), /偏移/);
  await assert.rejects(parseEbook('app.prc', palmFixture('applDATA', [Buffer.alloc(16)]), '.'), /Palm 应用/);
});
test('TXT UTF-16 and inert HTML retain readable text', async () => {
  const book = await parseEbook('中文.txt', Buffer.concat([Buffer.from([255, 254]), Buffer.from('第一章\n中文正文', 'utf16le')]), '.');
  assert.equal(book.chapters?.[0].text, '中文正文');
  assert.equal(htmlText('<h2>A &amp; B</h2><p>hello<br>world</p><style>bad</style>').text, 'A & B\n\nhello\nworld');
});
