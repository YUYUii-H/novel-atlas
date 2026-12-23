import { z } from 'zod';

const text = z.string().max(12000);
const id = z.string().min(1).max(120);
const chapter = z.number().int().min(1).max(100000);
export const EvidenceSchema = z.object({ chapter, quote: text }).nullable();
export const FactSchema = z.object({ id, label: z.string().min(1).max(80), value: text, chapter, kind: z.enum(['explicit', 'inferred', 'creative']), evidence: EvidenceSchema });
export const CharacterSchema = z.object({
  id, name: z.string().trim().min(1).max(80), aliases: z.array(z.object({ name: z.string().min(1).max(80), chapter })).max(100),
  group: z.string().max(80), chapter, facts: z.array(FactSchema).max(2000), locked: z.boolean(),
});
export const RelationshipSchema = z.object({
  id, source: id, target: id, label: z.string().trim().min(1).max(80), directed: z.boolean(), chapter,
  start: z.number().int().min(1).nullable(), end: z.number().int().min(1).nullable(),
  note: text, evidence: EvidenceSchema,
});
export const EventSchema = z.object({
  id, title: z.string().trim().min(1).max(120), summary: text, participants: z.array(id).max(200),
  chapter, storyTime: z.number().int().min(1).nullable(), evidence: EvidenceSchema,
});
export const ChapterSchema = z.object({ id, title: z.string().min(1).max(180), order: chapter, text: z.string().max(500000) });
export const ProjectSchema = z.object({
  schemaVersion: z.literal(1), id, title: z.string().trim().min(1).max(120), revision: z.number().int().min(0),
  chapters: z.array(ChapterSchema).max(10000), characters: z.array(CharacterSchema).max(20000),
  relationships: z.array(RelationshipSchema).max(100000), events: z.array(EventSchema).max(50000),
  stages: z.array(z.object({ order: chapter, label: z.string().min(1).max(80) })).min(1).max(10000),
  positions: z.record(z.object({ x: z.number().finite(), y: z.number().finite() })), updatedAt: z.string(),
});
export type Project = z.infer<typeof ProjectSchema>;
export type Character = z.infer<typeof CharacterSchema>;
export type Relationship = z.infer<typeof RelationshipSchema>;
export type StoryEvent = z.infer<typeof EventSchema>;
export type Fact = z.infer<typeof FactSchema>;
export type Chapter = z.infer<typeof ChapterSchema>;
export type Scope = { chapter: number; storyTime: number | null };

export const SuggestionSchema = z.object({
  type: z.enum(['character', 'profile', 'relationship', 'event']),
  name: z.string().max(80).optional(), characterId: id.optional(),
  aliases: z.array(z.string().max(80)).max(100).optional(), group: z.string().max(80).optional(),
  bio: text.optional(), source: z.string().max(120).optional(), target: z.string().max(120).optional(),
  label: z.string().max(80).optional(), directed: z.boolean().optional(),
  title: z.string().max(120).optional(), summary: text.optional(), participants: z.array(z.string().max(120)).max(200).optional(), factLabel: z.string().max(80).optional(),
  chapter, storyTime: z.number().int().min(1).nullable().optional(),
  start: z.number().int().min(1).nullable().optional(), end: z.number().int().min(1).nullable().optional(),
  quote: text.default(''), kind: z.enum(['explicit', 'inferred', 'creative']).default('explicit'),
  quoteMatch: z.enum(['exact', 'normalized', 'approximate']).optional(), originalQuote: text.optional(),
  reviewNotes: z.array(z.string().max(600)).max(20).optional(),
});
export const ReplySchema = z.object({ answer: z.string().max(30000), suggestions: z.array(SuggestionSchema).max(100) });
export type Suggestion = z.infer<typeof SuggestionSchema>;
export type Job = {
  id: string; projectId: string; baseRevision: number; status: 'running' | 'completed' | 'failed' | 'cancelled' | 'applied';
  task: string; from: number; to: number; mode: 'reading' | 'creative'; completed: number; total: number;
  answer: string; suggestions: Suggestion[]; warnings: string[]; error?: string; createdAt: string; tokens: number;
  analysisVersion?: number; chunks?: AnalysisChunk[]; coverage?: ChapterCoverage[]; current?: string;
  rejected?: number; baseContentHash?: string; contentCompatible?: boolean; focus?: string;
};
export type AnalysisChunk = { chapter: number; title: string; start: number; end: number; depth: number };
export type ChapterCoverage = { chapter: number; title: string; processed: number; total: number };
export type ApiSettings = { endpoint: string; model: string; hasKey: boolean; maxTokens: number; contextTokens?: number };
export type ApiInput = { endpoint: string; model: string; apiKey?: string; maxTokens: number; clearKey?: boolean; contextTokens?: number };
export type ApiCheck = { ok: boolean; status?: number; message: string; model: string; elapsedMs: number; tokens?: number };
export type ImportedBook = { name: string; text: string; chapters?: Chapter[]; title?: string; format?: string; warnings?: string[] };
export type AnalysisRequest = { task: string; from: number; to: number; mode: 'reading' | 'creative'; focus?: string };
export type Mutation =
  | { type: 'character'; value: Character }
  | { type: 'relationship'; value: Relationship }
  | { type: 'event'; value: StoryEvent }
  | { type: 'remove'; entity: 'character' | 'relationship' | 'event'; id: string }
  | { type: 'positions'; value: Project['positions'] }
  | { type: 'import'; chapters: Chapter[]; title: string }
  | { type: 'rename'; title: string }
  | { type: 'stages'; value: Project['stages'] };
export type Bootstrap = { project: Project; projects: { id: string; title: string; updatedAt: string }[]; settings: ApiSettings; jobs: Job[]; canUndo: boolean; canRedo: boolean; desktop: boolean };
export interface AtlasBridge {
  load(): Promise<Bootstrap>;
  mutate(command: Mutation, revision: number): Promise<Bootstrap>;
  history(direction: 'undo' | 'redo', revision: number): Promise<Bootstrap>;
  newProject(title: string, demo: boolean): Promise<Bootstrap>;
  switchProject(id: string): Promise<Bootstrap>;
  pickText(): Promise<ImportedBook | null>;
  exportProject(): Promise<boolean>;
  importProject(): Promise<Bootstrap | null>;
  savePng(data: string): Promise<boolean>;
  saveSettings(input: ApiInput): Promise<ApiSettings>;
  testApi(input: ApiInput): Promise<ApiCheck>;
  startAnalysis(input: AnalysisRequest): Promise<Job>;
  cancelAnalysis(id: string): Promise<void>;
  retryAnalysis(id: string): Promise<Job>;
  applySuggestions(id: string, indices: number[], revision: number): Promise<Bootstrap>;
  reviseSuggestion(id: string, index: number, suggestion: Suggestion): Promise<Job>;
  repairDependencies(id: string): Promise<Job>;
  onJob(callback: (job: Job) => void): () => void;
}
export const uid = () => crypto.randomUUID();

export function validateProject(input: unknown): Project {
  const p = ProjectSchema.parse(input);
  const unique = (values: string[], label: string) => { if (new Set(values).size !== values.length) throw new Error(`${label}包含重复标识`); };
  unique(p.characters.map(c => c.id), '人物'); unique(p.relationships.map(r => r.id), '关系'); unique(p.events.map(e => e.id), '事件');
  unique(p.chapters.map(c => c.id), '章节'); unique(p.chapters.map(c => String(c.order)), '章节顺序');
  unique(p.stages.map(c => String(c.order)), '故事阶段');
  if (p.stages.some((s, i) => s.order !== i + 1)) throw new Error('故事阶段必须从 1 开始连续排序');
  const stageIds = new Set(p.stages.map(s => s.order));
  const ids = new Set(p.characters.map(c => c.id));
  for (const r of p.relationships) {
    if (!ids.has(r.source) || !ids.has(r.target)) throw new Error('关系引用了不存在的人物');
    if (r.source === r.target) throw new Error('关系的两端不能是同一个人物');
    if (r.start !== null && r.end !== null && r.end <= r.start) throw new Error('关系结束阶段必须晚于开始阶段');
    if ((r.start !== null && !stageIds.has(r.start)) || (r.end !== null && !stageIds.has(r.end))) throw new Error('仍有关系引用该故事阶段，请先修改关系再移除阶段。');
  }
  for (const e of p.events) if (e.participants.some(v => !ids.has(v))) throw new Error('事件引用了不存在的人物');
  for (const e of p.events) if (e.storyTime !== null && !stageIds.has(e.storyTime)) throw new Error('仍有事件引用该故事阶段，请先修改事件再移除阶段。');
  return p;
}

export function projectAt(p: Project, scope: Scope): Project {
  const characters = p.characters.filter(c => c.chapter <= scope.chapter).map(c => ({ ...c, aliases: c.aliases.filter(a => a.chapter <= scope.chapter), facts: c.facts.filter(f => f.chapter <= scope.chapter) }));
  const ids = new Set(characters.map(c => c.id));
  return { ...p, characters, chapters: p.chapters.filter(c => c.order <= scope.chapter),
    relationships: p.relationships.filter(r => r.chapter <= scope.chapter && ids.has(r.source) && ids.has(r.target) && (scope.storyTime === null || (r.start !== null && r.start <= scope.storyTime && (r.end === null || scope.storyTime < r.end)))),
    events: p.events.filter(e => e.chapter <= scope.chapter && (scope.storyTime === null || e.storyTime === scope.storyTime)).map(e => ({ ...e, participants: e.participants.filter(v => ids.has(v)) })),
  };
}

export function mutateProject(input: Project, command: Mutation, revision: number): Project {
  if (input.revision !== revision) throw new Error('内容已更新，请重新查看后再保存。');
  const p = structuredClone(input);
  function upsert<T extends { id: string }>(items: T[], item: T) { const i = items.findIndex(v => v.id === item.id); if (i < 0) items.push(item); else items[i] = item; }
  switch (command.type) {
    case 'character': upsert(p.characters, CharacterSchema.parse(command.value)); break;
    case 'relationship': upsert(p.relationships, RelationshipSchema.parse(command.value)); break;
    case 'event': upsert(p.events, EventSchema.parse(command.value)); break;
    case 'remove':
      if (command.entity === 'character') { p.characters = p.characters.filter(v => v.id !== command.id); p.relationships = p.relationships.filter(v => v.source !== command.id && v.target !== command.id); p.events.forEach(e => e.participants = e.participants.filter(v => v !== command.id)); delete p.positions[command.id]; }
      else if (command.entity === 'relationship') p.relationships = p.relationships.filter(v => v.id !== command.id);
      else p.events = p.events.filter(v => v.id !== command.id);
      break;
    case 'positions': p.positions = { ...p.positions, ...command.value }; break;
    case 'rename': p.title = command.title; break;
    case 'stages': p.stages = command.value; break;
    case 'import': {
      const offset = Math.max(0, ...p.chapters.map(c => c.order));
      p.chapters.push(...command.chapters.map((c, i) => ({ ...ChapterSchema.parse(c), id: uid(), order: offset + i + 1 })));
      if (p.title === '未命名作品') p.title = command.title.replace(/\.[^.]+$/, '');
      break;
    }
    default: throw new Error('未知的修改操作');
  }
  p.revision++; p.updatedAt = new Date().toISOString();
  return validateProject(p);
}

export function parseNovel(text: string): Chapter[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) throw new Error('文档没有可导入的正文。');
  if (normalized.length > 5_000_000) throw new Error('首版单次导入上限为 500 万字符，请分卷导入。');
  const parts: { title: string; text: string }[] = [];
  let current = { title: '序章', text: '' };
  for (const line of normalized.split('\n')) {
    if (/^\s*(?:#{1,3}\s+.{1,100}|第[零一二三四五六七八九十百千万两〇\d]+[章回节卷部].{0,80}|(?:序章|楔子|尾声|后记)\s*)$/.test(line)) {
      if (current.text.trim()) parts.push(current);
      current = { title: line.replace(/^\s*#+\s*/, '').trim(), text: '' };
    } else current.text += `${line}\n`;
  }
  if (current.text.trim()) parts.push(current);
  return parts.map((part, i) => {
    if (part.text.trim().length > 500000) throw new Error('单章超过 50 万字符，请在导入前按自然章节拆分。');
    return { id: uid(), title: part.title, order: i + 1, text: part.text.trim() };
  });
}

export function applySuggestions(project: Project, job: Job, indices: number[]): Project {
  if (job.projectId !== project.id) throw new Error('建议属于另一个项目。');
  if (job.status === 'applied') throw new Error('这组建议已经应用，请勿重复提交。');
  if (job.baseRevision !== project.revision) throw new Error('生成建议后项目已有修改。请重新分析，避免覆盖新内容。');
  if (!indices.length) throw new Error('请先选择要应用的建议。');
  const selected = [...new Set(indices)].map(i => { const s = job.suggestions[i]; if (!s) throw new Error('建议编号无效'); return s; });
  const p = structuredClone(project);
  const find = (name: string) => {
    const matches = p.characters.filter(c => c.id === name || c.name === name || c.aliases.some(a => a.name === name));
    if (matches.length !== 1) throw new Error(`人物“${name}”${matches.length ? '存在歧义' : '不存在'}，请同时选中其新增建议或先手动整理。`);
    return matches[0];
  };
  const evidence = (s: Suggestion) => s.quote ? { chapter: s.chapter, quote: s.quote } : null;
  for (const s of selected.filter(v => v.type === 'character')) {
    if (!s.name?.trim()) throw new Error('人物建议缺少姓名');
    if (p.characters.some(c => c.name === s.name)) throw new Error(`“${s.name}”已经存在，请取消该新增建议，使用人物设定整理。`);
    p.characters.push({ id: uid(), name: s.name, aliases: (s.aliases ?? []).map(name => ({ name, chapter: s.chapter })), group: s.group || '未分组', chapter: s.chapter, locked: false,
      facts: s.bio ? [{ id: uid(), label: '人物设定', value: s.bio, chapter: s.chapter, kind: s.kind, evidence: evidence(s) }] : [] });
  }
  for (const s of selected.filter(v => v.type !== 'character')) {
    if (s.type === 'profile') {
      const c = find(s.characterId || s.name || '');
      if (c.locked) throw new Error(`“${c.name}”的设定已锁定。请先手动解锁。`);
      if (!s.bio?.trim()) throw new Error('人物设定建议为空');
      c.chapter = Math.min(c.chapter, s.chapter);
      for (const name of s.aliases || []) {
        if (!name.trim() || name === c.name) continue;
        const alias = c.aliases.find(a => a.name === name);
        if (alias) alias.chapter = Math.min(alias.chapter, s.chapter);
        else c.aliases.push({ name, chapter: s.chapter });
      }
      if (!c.facts.some(f => f.chapter === s.chapter && f.value === s.bio && f.kind === s.kind && f.evidence?.quote === s.quote)) c.facts.push({ id: uid(), label: s.factLabel?.trim() || '设定补充', value: s.bio, chapter: s.chapter, kind: s.kind, evidence: evidence(s) });
    } else if (s.type === 'relationship') {
      const source = find(s.source || '').id, target = find(s.target || '').id;
      if (!s.label?.trim()) throw new Error('关系建议缺少类型');
      const labelKey = (label: string) => ['夫妻', '夫妻（盖老/老公）'].includes(label.trim()) ? '夫妻' : label.trim();
      const directed = s.directed ?? false, start = s.start ?? null, end = s.end ?? null;
      const duplicate = p.relationships.find(r => r.chapter === s.chapter && r.directed === directed && r.start === start && r.end === end && labelKey(r.label) === labelKey(s.label!) && (r.source === source && r.target === target || !directed && r.source === target && r.target === source));
      if (!duplicate) p.relationships.push({ id: uid(), source, target, label: s.label, directed, chapter: s.chapter, start, end, note: s.summary || '', evidence: evidence(s) });
      else if (s.quote && s.quote !== duplicate.evidence?.quote && !duplicate.note.includes(s.quote)) {
        const extra = `\n补充原文依据：${s.quote}`;
        if (duplicate.note.length + extra.length <= 12000) duplicate.note += extra;
      }
    } else {
      if (!s.title?.trim()) throw new Error('事件建议缺少标题');
      const participants = (s.participants ?? []).map(n => find(n).id);
      if (!p.events.some(e => e.title === s.title && e.chapter === s.chapter)) p.events.push({ id: uid(), title: s.title, summary: s.summary || '', participants, chapter: s.chapter, storyTime: s.storyTime ?? null, evidence: evidence(s) });
    }
  }
  p.revision++; p.updatedAt = new Date().toISOString();
  return validateProject(p);
}
