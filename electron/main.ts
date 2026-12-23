import { app, BrowserWindow, ipcMain, dialog, safeStorage, Menu } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { Worker } from 'node:worker_threads';
import { Store } from './store';
import { AnalysisService, ApiInputSchema, endpointUrl } from './analysis';
import type { ApiSettings, ApiInput, Bootstrap, Mutation, AnalysisRequest } from '../core/model';
import { probeApi, canonicalModel } from './provider';

const dataDirectory = process.env.XUJIAN_DATA_DIR || (!app.isPackaged ? path.join(app.getAppPath(), '.runtime') : app.getPath('userData'));
mkdirSync(dataDirectory, { recursive: true });
app.setPath('userData', dataDirectory);
let store: Store, win: BrowserWindow | null = null, analysis: AnalysisService;
const defaults: ApiSettings = { endpoint: '', model: '', hasKey: false, maxTokens: 4096 };
function settings(): ApiSettings { return { ...defaults, ...JSON.parse(store.getMeta('api-settings') || '{}'), hasKey: !!store.getMeta('api-key') }; }
async function apiKey() {
  const encrypted = store.getMeta('api-key');
  if (!encrypted) return '';
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统凭据加密服务不可用，无法读取密钥。');
  return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
}
function bootstrap(): Bootstrap { const project = store.get(); return { project, projects: store.list(), jobs: store.reviewJobs(project), settings: settings(), ...store.historyState(), desktop: true }; }
function register(name: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(`atlas:${name}`, async (event, ...args) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('不受信任的窗口请求');
    return fn(...args);
  });
}
async function atomicWrite(target: string, contents: string | Buffer) {
  const temp = `${target}.${Date.now()}.tmp`;
  await fs.writeFile(temp, contents); await fs.rename(temp, target);
}
function registerIPC() {
  register('load', bootstrap);
  register('mutate', (command: Mutation, revision: number) => { z.number().int().parse(revision); store.mutate(command, revision); return bootstrap(); });
  register('history', (direction: 'undo' | 'redo', revision: number) => { z.enum(['undo', 'redo']).parse(direction); store.history(direction, revision); return bootstrap(); });
  register('newProject', (title: string, demo: boolean) => { z.string().trim().min(1).max(120).parse(title); z.boolean().parse(demo); store.create(title, demo); return bootstrap(); });
  register('switchProject', (id: string) => { store.switch(z.string().parse(id)); return bootstrap(); });
  register('pickText', async () => {
    const picked = await dialog.showOpenDialog(win!, { title: '导入小说', filters: [{ name: '小说与电子书', extensions: ['txt', 'md', 'markdown', 'epub', 'mobi', 'prc', 'updb', 'pdb', 'azw3'] }, { name: 'EPUB 电子书', extensions: ['epub'] }, { name: 'Kindle / Palm 电子书', extensions: ['mobi', 'prc', 'updb', 'pdb', 'azw3'] }], properties: ['openFile'] });
    if (picked.canceled) return null;
    const source = picked.filePaths[0], cacheRoot = path.resolve(dataDirectory, 'import-cache');
    await fs.mkdir(cacheRoot, { recursive: true });
    const scratch = await fs.mkdtemp(path.join(cacheRoot, 'book-'));
    let worker: Worker | undefined;
    try {
      return await new Promise((resolve, reject) => {
        worker = new Worker(path.join(__dirname, 'import-worker.cjs'), { workerData: { source, scratch }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
        const timer = setTimeout(() => reject(new Error('电子书解析超时，请检查文件是否损坏或过大。')), 30000);
        worker.once('message', result => { clearTimeout(timer); result.error ? reject(new Error(result.error)) : resolve(result.book); });
        worker.once('error', error => { clearTimeout(timer); reject(error); });
        worker.once('exit', () => { clearTimeout(timer); reject(new Error('电子书解析进程已停止，文件可能过大或损坏。')); });
      });
    } finally {
      await worker?.terminate();
      // Delete only the newly-created scratch child, never the input book or app directory.
      if (path.resolve(scratch).startsWith(cacheRoot + path.sep) && path.basename(scratch).startsWith('book-')) await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  });
  register('exportProject', async () => {
    const p = store.get();
    const result = await dialog.showSaveDialog(win!, { title: '导出完整项目备份（包含全书数据）', defaultPath: `${p.title.replace(/[<>:"/\\|?*]/g, '_')}.xujian.json`, filters: [{ name: '叙间项目', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return false;
    await atomicWrite(result.filePath, JSON.stringify(p, null, 2)); return true;
  });
  register('importProject', async () => {
    const result = await dialog.showOpenDialog(win!, { title: '打开项目备份', filters: [{ name: '叙间项目', extensions: ['json'] }], properties: ['openFile'] });
    if (result.canceled) return null;
    if ((await fs.stat(result.filePaths[0])).size > 60_000_000) throw new Error('项目包过大。');
    store.import(JSON.parse(await fs.readFile(result.filePaths[0], 'utf8'))); return bootstrap();
  });
  register('savePng', async (data: string) => {
    if (typeof data !== 'string' || !data.startsWith('data:image/png;base64,') || data.length > 40_000_000) throw new Error('图像数据无效');
    const result = await dialog.showSaveDialog(win!, { title: '导出当前图谱', defaultPath: '人物关系图.png', filters: [{ name: 'PNG 图片', extensions: ['png'] }] });
    if (result.canceled || !result.filePath) return false;
    await atomicWrite(result.filePath, Buffer.from(data.split(',')[1], 'base64')); return true;
  });
  register('saveSettings', (input: ApiInput) => {
    const value = ApiInputSchema.parse(input); endpointUrl(value.endpoint);
    let encrypted = store.getMeta('api-key') || '';
    if (value.clearKey || !settings().endpoint || endpointUrl(value.endpoint) !== endpointUrl(settings().endpoint)) encrypted = '';
    if (value.apiKey?.trim()) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密服务不可用，密钥未保存。');
      encrypted = safeStorage.encryptString(value.apiKey.trim()).toString('base64');
    }
    store.setMeta('api-key', encrypted);
    store.setMeta('api-settings', JSON.stringify({ endpoint: value.endpoint.trim(), model: canonicalModel(value.endpoint, value.model.trim()), maxTokens: value.maxTokens, contextTokens: value.contextTokens || 16384 }));
    return settings();
  });
  register('testApi', async (input: ApiInput) => {
    const value = ApiInputSchema.parse(input);
    const key = value.apiKey?.trim() || (!value.clearKey && settings().endpoint && endpointUrl(value.endpoint) === endpointUrl(settings().endpoint) ? await apiKey() : '');
    return probeApi(value, key);
  });
  register('startAnalysis', (input: AnalysisRequest) => analysis.start(input));
  register('retryAnalysis', (id: string) => analysis.retry(z.string().parse(id)));
  register('cancelAnalysis', (id: string) => analysis.cancel(z.string().parse(id)));
  register('reviseSuggestion', (id: string, index: number, value: any) => analysis.revise(z.string().parse(id), z.number().int().min(0).parse(index), value));
  register('repairDependencies', (id: string) => analysis.repair(z.string().parse(id)));
  register('applySuggestions', (id: string, indices: number[], revision: number) => { z.array(z.number().int().min(0)).max(10000).parse(indices); store.apply(id, indices, revision); return bootstrap(); });
}

async function createWindow() {
  win = new BrowserWindow({ width: 1460, height: 940, minWidth: 1024, minHeight: 720, title: '叙间 · 人物关系工作台', backgroundColor: '#f7f8f6', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  await win.loadFile(path.join(__dirname, '../dist/index.html'));
  win.on('closed', () => { win = null; });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    store = new Store(path.join(dataDirectory, 'atlas.sqlite'));
    analysis = new AnalysisService(store, settings, apiKey, job => { if (win && !win.isDestroyed()) win.webContents.send('atlas:job', job); });
    registerIPC(); await createWindow();
  }).catch(error => { dialog.showErrorBox('叙间启动失败', error.message); app.quit(); });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => analysis?.cancelAll());
  app.on('will-quit', () => store?.close());
}
