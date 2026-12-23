import { projectAt, type AnalysisChunk, type ApiSettings, type Job, type Project, type Suggestion } from './model';
import { identityAlias } from './identity';

export function requestBudget(settings: ApiSettings) {
  const context = settings.contextTokens || 16384;
  const outputTokens = Math.min(settings.maxTokens, Math.max(512, Math.floor(context * .3)));
  // Conservative character estimate; service feedback still triggers adaptive splitting.
  const payloadChars = Math.max(800, Math.floor((context - outputTokens - 2300) / 2));
  return { outputTokens, payloadChars, segmentChars: Math.max(320, Math.min(3600, Math.floor(payloadChars * .6))) };
}
export function splitPoint(text: string, start: number, end: number, target: number) {
  const upper = Math.min(end, start + target); if (upper === end) return end;
  const lower = start + Math.floor(target * .55), section = text.slice(lower, upper);
  const paragraph = section.lastIndexOf('\n'); if (paragraph >= 0) return lower + paragraph + 1;
  for (let i = upper - 1; i >= lower; i--) if (/[。！？.!?]/.test(text[i])) return i + 1;
  return upper;
}
export function planFor(p: Project, from: number, to: number, size = 3600): AnalysisChunk[] {
  const plan: AnalysisChunk[] = [];
  for (const c of p.chapters.filter(c => c.order >= from && c.order <= to)) {
    for (let start = 0; start < c.text.length;) { const end = splitPoint(c.text, start, c.text.length, size); plan.push({ chapter: c.order, title: c.title, start, end, depth: 0 }); start = end; }
  }
  return plan;
}
export function coverageFor(p: Project, job: Job) {
  return p.chapters.filter(c => c.order >= job.from && c.order <= job.to).map(c => ({ chapter: c.order, title: c.title, total: c.text.length, processed: (job.chunks || []).slice(0, job.completed).filter(v => v.chapter === c.order).reduce((sum, v) => sum + v.end - v.start, 0) }));
}
export function mergeSuggestions(p: Project, current: Suggestion[], incoming: Suggestion[]) {
  const result = structuredClone(current);
  for (const raw of incoming) {
    const s = structuredClone(raw);
    if (s.type === 'character' && s.name) {
      const matches = p.characters.filter(c => (c.name === s.name && (identityAlias(s.name!) || c.chapter === s.chapter)) || (identityAlias(s.name!) && c.aliases.some(a => a.name === s.name)));
      const existing = matches.length === 1 ? matches[0] : undefined;
      const pending = result.find(c => c.type === 'character' && ((c.name === s.name && (identityAlias(s.name!) || c.chapter === s.chapter)) || (identityAlias(s.name!) && c.aliases?.includes(s.name!))));
      if (existing || pending) {
        if (pending) pending.aliases = [...new Set([...(pending.aliases || []), ...(s.aliases || [])])];
        if (!s.bio || (pending?.bio === s.bio && pending.chapter <= s.chapter) || (existing?.chapter! <= s.chapter && existing?.facts.some(f => f.value === s.bio && f.chapter <= s.chapter) && (s.aliases || []).every(name => existing.aliases.some(a => a.name === name && a.chapter <= s.chapter)))) continue;
        s.type = 'profile'; s.characterId = existing?.id || pending?.name; s.name = existing?.name || pending?.name;
      }
    }
    const fingerprint = (v: Suggestion) => JSON.stringify([v.type, v.chapter, v.name, v.characterId, v.bio, v.source, v.target, v.label, v.title, v.summary, v.participants, v.start, v.end, v.storyTime]);
    if (!result.some(v => fingerprint(v) === fingerprint(s))) result.push(s);
  }
  return result;
}
export function contentFor(p: Project, job: Job, chunk: AnalysisChunk, payloadChars: number) {
  const chapter = p.chapters.find(c => c.order === chunk.chapter), text = chapter?.text.slice(chunk.start, chunk.end) || '';
  const context = projectAt(p, { chapter: chunk.chapter, storyTime: null });
  const relevant = context.characters.sort((a, b) => Number(text.includes(b.name) || job.task.includes(b.name)) - Number(text.includes(a.name) || job.task.includes(a.name)));
  const content: Record<string, any> = { mode: job.mode, request: job.task, chapter: chunk.chapter, title: chunk.title, range: { start: chunk.start, end: chunk.end, total: chapter?.text.length || 0 }, text,
    contextBefore: chapter?.text.slice(Math.max(0, chunk.start - Math.min(220, Math.floor(payloadChars * .04))), chunk.start) || '', contextAfter: chapter?.text.slice(chunk.end, chunk.end + Math.min(220, Math.floor(payloadChars * .04))) || '',
    known: [], memory: [], knownEvents: [], knownRelationships: [], stages: p.stages.slice(0, 10) };
  const tryAdd = (key: string, value: unknown) => { content[key].push(value); if (JSON.stringify(content).length > payloadChars) { content[key].pop(); return false; } return true; };
  const baseLength = JSON.stringify(content).length;
  for (const c of relevant.slice(0, 80)) { if (JSON.stringify(content).length - baseLength > (payloadChars - baseLength) * .4) break; if (!tryAdd('known', { id: c.id, name: c.name, aliases: c.aliases.filter(a => identityAlias(a.name)).slice(0, 5).map(a => a.name), facts: c.facts.slice(-2).map(f => f.value.slice(0, 120)) })) break; }
  // Carry identities before recent facts, then events and relationships, with a strict budget.
  const identities = job.suggestions.filter(s => s.type === 'character').sort((a, b) => Number(text.includes(b.name || '')) - Number(text.includes(a.name || ''))).slice(0, 60);
  const memory = [...identities.slice(0, 12), ...job.suggestions.filter(s => s.type !== 'character').slice(-24).reverse(), ...identities.slice(12)];
  for (const s of memory) {
    const compact = { type: s.type, name: s.name, aliases: s.aliases?.filter(identityAlias).slice(0, 5), characterId: s.characterId, bio: s.bio?.slice(0, 140), source: s.source, target: s.target, label: s.label, title: s.title, summary: s.summary?.slice(0, 140), participants: s.participants, chapter: s.chapter };
    if (!tryAdd('memory', compact)) break;
  }
  for (const e of context.events.slice(-12)) if (!tryAdd('knownEvents', { title: e.title, chapter: e.chapter, summary: e.summary.slice(0, 120), participants: e.participants, storyTime: e.storyTime })) break;
  for (const r of context.relationships.slice(-20)) if (!tryAdd('knownRelationships', { source: r.source, target: r.target, label: r.label, chapter: r.chapter })) break;
  return content;
}
