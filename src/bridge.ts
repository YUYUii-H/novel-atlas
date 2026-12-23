import { demoProject, emptyProject } from '../core/demo';
import { type AtlasBridge, type Bootstrap, type Project, mutateProject, validateProject, uid } from '../core/model';
declare global { interface Window { atlas?: AtlasBridge } }

// Browser preview is deliberately offline. API calls and credentials belong to the desktop process.
const STORAGE = 'xujian-browser-preview-v1';
let projects: Project[];
try { projects = JSON.parse(localStorage.getItem(STORAGE) || 'null')?.map(validateProject) || [demoProject()]; } catch { projects = [demoProject()]; }
let active = projects[0].id, past: Project[] = [], future: Project[] = [];
const persist = () => localStorage.setItem(STORAGE, JSON.stringify(projects));
const current = () => projects.find(p => p.id === active)!;
const state = (): Bootstrap => ({ project: structuredClone(current()), projects: projects.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })), settings: { endpoint: '', model: '', hasKey: false, maxTokens: 4096 }, jobs: [], canUndo: !!past.length, canRedo: !!future.length, desktop: false });
function download(name: string, data: Blob | string) { const url = typeof data === 'string' ? data : URL.createObjectURL(data); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); if (typeof data !== 'string') setTimeout(() => URL.revokeObjectURL(url), 1000); }
function pick(accept: string): Promise<File | null> { return new Promise(resolve => { const input = document.createElement('input'); input.type = 'file'; input.accept = accept; input.onchange = () => resolve(input.files?.[0] || null); input.oncancel = () => resolve(null); input.click(); }); }
const desktopOnly = async (): Promise<never> => { throw new Error('API 助手请在桌面版使用。浏览器预览仅提供本地编辑。'); };
const preview: AtlasBridge = {
  load: async () => state(),
  mutate: async (command, revision) => { const before = current(), after = mutateProject(before, command, revision); projects = projects.map(p => p.id === active ? after : p); try { persist(); } catch (e) { projects = projects.map(p => p.id === active ? before : p); throw e; } past.push(before); future = []; return state(); },
  history: async (direction, revision) => { const before = current(); if (before.revision !== revision) throw new Error('版本已变化'); const from = direction === 'undo' ? past : future, to = direction === 'undo' ? future : past; const next = from.pop(); if (next) { to.push(before); projects = projects.map(p => p.id === active ? { ...next, revision: before.revision + 1 } : p); persist(); } return state(); },
  newProject: async (title, demo) => { const p = demo ? demoProject() : emptyProject(title); projects.push(p); active = p.id; past = []; future = []; persist(); return state(); },
  switchProject: async id => { if (!projects.some(p => p.id === id)) throw new Error('项目不存在'); active = id; past = []; future = []; return state(); },
  pickText: async () => { const f = await pick('.txt,.md,.markdown'); return f ? { name: f.name, text: await f.text() } : null; },
  exportProject: async () => { download(`${current().title}.xujian.json`, new Blob([JSON.stringify(current(), null, 2)], { type: 'application/json' })); return true; },
  importProject: async () => { const f = await pick('.json'); if (!f) return null; const p = validateProject(JSON.parse(await f.text())); p.id = uid(); projects.push(p); active = p.id; past = []; future = []; persist(); return state(); },
  savePng: async data => { download('人物关系图.png', data); return true; },
  saveSettings: desktopOnly, testApi: desktopOnly, startAnalysis: desktopOnly, cancelAnalysis: desktopOnly, retryAnalysis: desktopOnly, applySuggestions: desktopOnly, reviseSuggestion: desktopOnly, repairDependencies: desktopOnly,
  onJob: () => () => {},
};
export const bridge: AtlasBridge = window.atlas || preview;
