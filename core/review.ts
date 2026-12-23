import type { Project, Suggestion } from './model';
export const references = (s: Suggestion | undefined) => !s ? [] : s.type === 'relationship' ? [s.source || '', s.target || ''] : s.type === 'event' ? s.participants || [] : s.type === 'profile' ? [s.characterId || s.name || ''] : [];
export function referenceMatches(p: Project, suggestions: Suggestion[], ref: string) {
  const existing = p.characters.filter(c => c.id === ref || c.name === ref || c.aliases.some(a => a.name === ref));
  const pending = suggestions.flatMap((s, i) => s.type === 'character' && (s.name === ref || s.aliases?.includes(ref)) ? [i] : []);
  return { existing, pending, count: existing.length + pending.length };
}
export function reviewProblems(p: Project, suggestions: Suggestion[], index: number, selected?: number[]) {
  const s = suggestions[index], problems: string[] = [];
  if (!s) return [];
  if (s.type === 'character' && s.name) {
    const matches = referenceMatches(p, suggestions, s.name);
    if (matches.existing.length || matches.pending.some(i => i !== index)) problems.push(`人物“${s.name}”已有同名或别名匹配，请校对身份后修改姓名。`);
  }
  for (const ref of references(s)) {
    const matches = referenceMatches(p, suggestions, ref);
    if (!ref || !matches.count) problems.push(`人物“${ref || '未填写'}”不存在，请编辑引用或补充人物。`);
    else if (matches.count > 1) problems.push(`人物“${ref}”有多个匹配，请用已有 ID 或唯一姓名。`);
    else if (selected && matches.pending.length && !selected.includes(matches.pending[0])) problems.push(`请同时选中人物“${ref}”的新增建议。`);
    if (s.type === 'profile' && matches.existing[0]?.locked) problems.push(`人物“${ref}”已锁定。`);
  }
  if (s.type === 'relationship' && s.source === s.target) problems.push('关系两端不能是同一个人物。');
  if (s.start != null && s.end != null && s.end <= s.start) problems.push('结束阶段必须晚于开始阶段。');
  return [...new Set(problems)];
}
export function withDependencies(p: Project, suggestions: Suggestion[], indices: number[]) {
  const selected = new Set(indices);
  for (const index of indices) for (const ref of references(suggestions[index])) {
    const matches = referenceMatches(p, suggestions, ref);
    if (matches.count === 1 && matches.pending.length) selected.add(matches.pending[0]);
  }
  return [...selected].sort((a, b) => a - b);
}
