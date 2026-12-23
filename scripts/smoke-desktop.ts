import { _electron as electron, type ElectronApplication } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { epubFixture, mobiFixture, updbFixture } from '../tests/ebook-fixtures';

const root = path.resolve('test-results');
await mkdir(root, { recursive: true });
const userData = await mkdtemp(path.join(root, 'desktop-'));
const fixture = path.join(userData, '测试小说.txt');
await writeFile(fixture, '第一章 山中来客\n顾青在山道上遇见了江遥。顾青替江遥指明去书院的路。\n第二章 同行\n江遥决定和顾青一起下山。', 'utf8');
const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => key !== 'ELECTRON_RUN_AS_NODE' && value !== undefined)) as Record<string, string>;
env.XUJIAN_DATA_DIR = userData;
let app: ElectronApplication | undefined;
const errors: string[] = [], passed: string[] = [];
let authorizedRequest = false;
let longCalls = 0;
const longRanges: { start: number; end: number }[] = [];
const typoSource = '顾青在山道上遇见了江瑶，两个人决定一起去书院求学。';
const server = createServer(async (req, res) => {
  authorizedRequest = req.headers.authorization === 'Bearer local-smoke-key';
  let raw = ''; for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const context = body.messages[1].content.startsWith('Connection test.') ? { chapter: 0 } : JSON.parse(body.messages[1].content);
  if (context.title?.includes('长章审查')) {
    longCalls++; res.setHeader('Content-Type', 'application/json');
    if (longCalls === 1) { res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{' } }] })); return; }
    longRanges.push(context.range);
    const suggestions = context.range.start === 0 ? [{ type: 'invalid-row' }, { type: 'character', name: '江遥', aliases: ['江瑶'], bio: '准备前往书院求学的来客。', chapter: 1, quote: typoSource.replace('瑶', '遥'), kind: 'explicit' }] : context.range.end === context.range.total ? [{ type: 'event', title: '长章最后的相遇', summary: '来客抵达书院。', participants: ['江遥'], chapter: 1, quote: '江瑶终于抵达书院门口，在章末遇见了等待多年的先生。', kind: 'explicit' }] : [];
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ answer: '该正文范围已审查，请核对姓名错字。', suggestions }) } }], usage: { total_tokens: 22 } })); return;
  }
  const suggestions = context.chapter === 1 ? [
    { type: 'character', name: '顾青', group: '山中', bio: '在山道为来客指路。', aliases: [], chapter: 1, quote: '顾青在山道上遇见了江遥。', kind: 'explicit' },
    { type: 'character', name: '江遥', group: '行旅者', bio: '去往书院的来客。', aliases: [], chapter: 1, quote: '顾青替江遥指明去书院的路。', kind: 'explicit' },
    { type: 'relationship', source: '顾青', target: '江遥', label: '相遇', directed: false, chapter: 1, start: 1, end: null, quote: '顾青在山道上遇见了江遥。', kind: 'explicit' },
    { type: 'event', title: '山道相遇', summary: '顾青替江遥指路。', participants: ['顾青', '江遥'], chapter: 1, storyTime: 1, quote: '顾青替江遥指明去书院的路。', kind: 'explicit' },
  ] : [];
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: `已整理第 ${context.chapter} 章。`, suggestions }) }, finish_reason: 'stop' }], usage: { total_tokens: 88 } }));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const port = (server.address() as { port: number }).port;
try {
  const packaged = process.env.XUJIAN_PACKAGED === '1';
  app = await electron.launch({ executablePath: path.resolve(packaged ? process.env.XUJIAN_EXE || 'release-v0.2/win-unpacked/叙间.exe' : 'node_modules/electron/dist/electron.exe'), args: packaged ? [] : [path.resolve('.')], env, timeout: 30000 });
  app.process().stderr?.on('data', chunk => { const message = String(chunk); if (/Error|error/.test(message) && !/cache|gpu|SSL|ExperimentalWarning/i.test(message)) console.log(message.trim()); });
  const page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.getByText('人物之间，故事生长。').waitFor();
  await page.locator('.graph-canvas canvas').first().waitFor();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert(/\d+ 个节点/.test(await page.locator('.canvas-top p').innerText()));
  await page.screenshot({ path: path.join(root, '01-desktop-overview.png') });
  passed.push('桌面启动、SQLite 初始化、图谱渲染');

  await page.waitForTimeout(550);
  const engine = page.locator('.graph-engine');
  const readViewport = () => engine.evaluate((element: any) => { const c = element._cyreg.cy; return { zoom: c.zoom(), pan: c.pan() }; });
  const beforeWheel = await readViewport(), box = (await engine.boundingBox())!;
  const anchor = { x: box.width * .3, y: box.height * .4 };
  await page.mouse.move(box.x + anchor.x, box.y + anchor.y);
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(65); const duringWheel = await readViewport();
  await page.waitForTimeout(900); const afterWheel = await readViewport();
  assert(afterWheel.zoom > beforeWheel.zoom); assert(duringWheel.zoom <= afterWheel.zoom);
  const modelX = (anchor.x - beforeWheel.pan.x) / beforeWheel.zoom;
  assert(Math.abs(modelX * afterWheel.zoom + afterWheel.pan.x - anchor.x) < 2);
  const nodePoint = await engine.evaluate((element: any) => { const n = element._cyreg.cy.nodes()[0]; return { ...n.renderedPosition(), id: n.id(), width: n.width() }; });
  await page.mouse.move(box.x + nodePoint.x, box.y + nodePoint.y); await page.waitForTimeout(550);
  assert(await engine.evaluate((element: any, id) => element._cyreg.cy.getElementById(id).width(), nodePoint.id) > nodePoint.width);
  await page.mouse.click(box.x + nodePoint.x, box.y + nodePoint.y);
  await page.waitForTimeout(180);
  assert(await page.locator('.graph-effects').evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((n, i) => i % 4 === 3 && n > 0)));
  await page.getByTitle('关闭生动动效').click();
  assert.equal(await page.locator('.graph-canvas').getAttribute('data-motion'), 'off');
  await page.getByTitle('开启生动动效').click();
  passed.push('滚轮渐进缩放、鼠标锚点、节点悬停弹性、光环与动效开关');

  for (const [extension, bytes] of [['epub', epubFixture()], ['mobi', mobiFixture(true)], ['prc', mobiFixture(true, true)], ['updb', updbFixture()]] as const) {
    const filename = path.join(userData, `电子书.${extension}`); await writeFile(filename, bytes);
    await app.evaluate(({ dialog }, filename) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] }); }, filename);
    await page.getByRole('button', { name: '导入小说', exact: true }).first().click();
    const preview = page.getByRole('dialog', { name: '导入小说', exact: true }); await preview.waitFor();
    assert.equal(await page.locator('.import-preview nav button').count(), 2);
    assert((await page.getByLabel('章节正文').inputValue()).includes('顾青在山道'));
    await preview.getByRole('button', { name: '取消', exact: true }).click();
  }
  passed.push('EPUB / MOBI / PRC / UPDB 原生选择、后台解析与章节预览');

  await page.getByTitle('收起时间轴').click(); assert.equal(await page.locator('.timeline-panel').count(), 0);
  await page.getByTitle('展开时间轴').click();
  await page.getByTitle('收起探索面板').click(); assert.equal(await page.locator('.inspector-panel').count(), 0);
  await page.getByTitle('展开探索面板').click();
  await page.getByLabel('阅读进度', { exact: true }).fill('2');
  await page.waitForFunction(() => document.querySelector('.reading-number strong')?.textContent === '02');
  await page.getByLabel('搜索人物或事件').fill('阿舟');
  await page.locator('.person-result').filter({ hasText: '林舟' }).click();
  assert(await page.locator('.character-title').innerText().then(t => t.includes('林舟')));
  await page.getByLabel('阅读进度', { exact: true }).fill('6');
  passed.push('左右栏收起、阅读进度过滤、别名搜索和人物详情');

  await page.getByRole('button', { name: '人物', exact: true }).click();
  await page.getByRole('textbox', { name: '姓名', exact: true }).fill('测试角色');
  await page.getByLabel('设定内容').fill('这是一位用于验证保存恢复的角色。');
  await page.getByRole('button', { name: '创建人物', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal((await page.evaluate(() => window.atlas!.load())).project.characters.length, 9);
  await page.getByTitle('撤销 Ctrl+Z').click();
  await page.waitForFunction(async () => (await window.atlas!.load()).project.characters.length === 8);
  await page.getByTitle('重做 Ctrl+Shift+Z').click();
  await page.waitForFunction(async () => (await window.atlas!.load()).project.characters.length === 9);
  passed.push('手动创建人物、撤销和重做');

  await page.locator('.project-button').click();
  await page.getByLabel('新作品名称').fill('桌面闭环测试');
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await app.evaluate(({ dialog }, filename) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] }); }, fixture);
  await page.getByRole('button', { name: '导入小说', exact: true }).first().click();
  await page.getByRole('dialog', { name: '导入小说', exact: true }).waitFor();
  assert.equal(await page.locator('.import-preview nav button').count(), 2);
  await page.getByRole('button', { name: '确认导入' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal((await page.evaluate(() => window.atlas!.load())).project.chapters.length, 2);
  passed.push('新建项目、原生选择文件、分章预览与导入');

  await page.getByTitle('API 设置', { exact: true }).first().click();
  await page.getByRole('textbox', { name: 'API 基础地址' }).fill(`http://127.0.0.1:${port}/v1`);
  await page.getByRole('textbox', { name: '模型名称' }).fill('local-ui-test');
  await page.getByLabel('API 密钥').fill('local-smoke-key');
  await page.getByRole('button', { name: '测试连接', exact: true }).click();
  await page.locator('.api-test-result').filter({ hasText: '连接成功，鉴权与 JSON 输出正常' }).waitFor();
  await page.getByRole('button', { name: '保存 API 配置' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.locator('.inspector-tabs').getByRole('button', { name: /AI 助手/ }).click();
  await page.getByRole('button', { name: '梳理时间轴', exact: true }).click();
  await page.getByRole('button', { name: '开始整理', exact: true }).click();
  await page.getByRole('button', { name: '应用 4 条建议' }).waitFor({ timeout: 20000 });
  await page.locator('.ai-coverage summary').click(); await page.locator('.ai-coverage').getByText('第 2 章').waitFor();
  await page.locator('.ai-item').first().getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByLabel('候选姓名').fill('顾清');
  await page.getByRole('button', { name: '保存候选校对', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert((await page.locator('.ai-item').nth(2).innerText()).includes('顾清'));
  assert.equal((await page.evaluate(() => window.atlas!.load())).project.characters.length, 0);
  await page.screenshot({ path: path.join(root, '02-api-review.png') });
  await page.getByRole('button', { name: '应用 4 条建议' }).click();
  await page.waitForFunction(async () => (await window.atlas!.load()).project.characters.length === 2);
  const after = await page.evaluate(() => window.atlas!.load());
  assert.equal(after.project.relationships.length, 1); assert.equal(after.project.events.length, 1);
  assert.equal(authorizedRequest, true); assert.equal(after.settings.hasKey, true);
  assert.equal(after.project.characters[0].name, '顾清');
  passed.push('API 测试连接、整章覆盖进度、候选姓名校对及引用同步、校对后成图');

  const exportPath = path.join(userData, 'backup.xujian.json');
  await app.evaluate(({ dialog }, filename) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename }); }, exportPath);
  await page.getByTitle('导出全书项目备份').click();
  await page.getByRole('status').filter({ hasText: '已导出' }).waitFor();
  const exported = JSON.parse(await readFile(exportPath, 'utf8')); assert.equal(exported.characters.length, 2); assert(!JSON.stringify(exported).includes('local-smoke-key'));
  passed.push('项目备份导出与内容验证');

  await page.reload(); await page.getByText('人物之间，故事生长。').waitFor();
  assert.equal((await page.evaluate(() => window.atlas!.load())).project.characters.length, 2);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 720));
  await page.waitForFunction(() => window.innerWidth <= 1024);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.screenshot({ path: path.join(root, '03-small-window.png') });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  passed.push('重载保存恢复、1024×720 最小窗口');

  await page.locator('.project-button').click(); await page.getByLabel('新作品名称').fill('长章与错字测试');
  await page.getByRole('button', { name: '新建', exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const longPath = path.join(userData, '长章.txt');
  const longBody = typoSource + '\n' + Array.from({ length: 1100 }, (_, i) => `顾青与江瑶继续走过第${i}段山路，沿途观察村庄和山林，商量去书院求学的计划。`).join('\n') + '\n江瑶终于抵达书院门口，在章末遇见了等待多年的先生。';
  assert(longBody.length > 40000); await writeFile(longPath, `第一章 长章审查\n${longBody}`);
  await app.evaluate(({ dialog }, filename) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] }); }, longPath);
  await page.getByRole('button', { name: '导入小说', exact: true }).first().click(); await page.getByRole('dialog', { name: '导入小说', exact: true }).waitFor();
  assert.equal(await page.locator('.import-preview nav button').count(), 1); await page.getByRole('button', { name: '确认导入' }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.locator('.inspector-tabs').getByRole('button', { name: /AI 助手/ }).click();
  await page.getByRole('button', { name: '整章成图', exact: true }).click(); await page.getByRole('button', { name: '开始整理', exact: true }).click();
  await page.locator('.ai-result-head .badge').filter({ hasText: '待校对' }).waitFor({ timeout: 60000 });
  const reviewed = (await page.evaluate(() => window.atlas!.load())).jobs[0];
  assert.equal(reviewed.coverage![0].processed, longBody.length); assert.equal(reviewed.rejected, 1); assert.equal(reviewed.suggestions[0].quoteMatch, 'approximate');
  assert.equal(reviewed.suggestions[0].quote, typoSource); assert.equal(await page.getByLabel('选择候选 1', { exact: true }).isChecked(), false);
  assert.equal(await page.getByRole('button', { name: '应用 1 条建议', exact: true }).isDisabled(), true);
  const uniqueRanges = [...new Map(longRanges.map(r => [`${r.start}:${r.end}`, r])).values()].sort((a, b) => a.start - b.start);
  assert.equal(uniqueRanges.map(r => longBody.slice(r.start, r.end)).join(''), longBody);
  await page.getByLabel('选择候选 1', { exact: true }).check();
  await page.screenshot({ path: path.join(root, '04-full-chapter-review.png') });
  await page.getByRole('button', { name: '应用 2 条建议', exact: true }).click();
  await page.waitForFunction(async () => (await window.atlas!.load()).project.events.length === 1);
  const longProject = (await page.evaluate(() => window.atlas!.load())).project;
  assert.equal(longProject.chapters.length, 1); assert.equal(longProject.characters[0].name, '江遥'); assert.equal(longProject.events[0].title, '长章最后的相遇'); assert.equal(longProject.characters[0].facts[0].evidence!.quote, typoSource);
  await page.getByTitle('撤销 Ctrl+Z').click(); await page.waitForFunction(async () => (await window.atlas!.load()).project.characters.length === 0);
  passed.push('4 万字以上整章覆盖、自动缩段、坏候选隔离、错字默认待核对、章末事件入图与撤销');
  assert.deepEqual(errors, []);
  await writeFile(path.join(root, 'desktop-report.json'), JSON.stringify({ passed, errors, screenshots: ['01-desktop-overview.png', '02-api-review.png', '03-small-window.png', '04-full-chapter-review.png'] }, null, 2));
  console.log(JSON.stringify({ passed, errors }, null, 2));
} catch (error) {
  if (app) { const pages = app.windows(); if (pages[0]) await pages[0].screenshot({ path: path.join(root, 'failure.png') }).catch(() => {}); }
  console.error('Desktop smoke failed:', error, errors); process.exitCode = 1;
} finally { await app?.close(); server.close(); }
