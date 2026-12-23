import type { Relationship, StoryEvent } from './model';

export type RelationshipTone = 'kinship' | 'alliance' | 'conflict' | 'neutral';
export type RelationshipBundle = { id: string; source: string; target: string; label: string; tone: RelationshipTone; relations: Relationship[] };

export function relationshipTone(label: string): RelationshipTone {
  if (/仇|杀|殴|冲突|逼问|毒|对立|报复|陷害/.test(label)) return 'conflict';
  if (/夫妻|兄弟|叔嫂|父|母|亲|妻|夫|姻/.test(label)) return 'kinship';
  if (/合谋|同盟|盟友|合作|相助|朋友|结义|搭救/.test(label)) return 'alliance';
  return 'neutral';
}

function shortRelationship(label: string): string {
  const phrase = label.trim().replace(/（[^）]*）/g, '').split(/[，。；;、/]/)[0].trim();
  return phrase.length > 8 ? `${phrase.slice(0, 7)}…` : phrase || '关系待确认';
}

// A bundle changes only the drawing: individual facts, directions and evidence stay intact.
export function relationshipBundles(relations: Relationship[]): RelationshipBundle[] {
  const byPair = new Map<string, RelationshipBundle>();
  for (const relation of relations) {
    const [source, target] = [relation.source, relation.target].sort();
    const id = `pair:${encodeURIComponent(source)}:${encodeURIComponent(target)}`;
    let bundle = byPair.get(id);
    if (!bundle) {
      bundle = { id, source, target, label: '', tone: 'neutral', relations: [] };
      byPair.set(id, bundle);
    }
    bundle.relations.push(relation);
  }
  for (const bundle of byPair.values()) {
    const latest = bundle.relations.reduce((best, relation) => relation.chapter >= best.chapter ? relation : best);
    bundle.label = `${shortRelationship(latest.label)}${bundle.relations.length > 1 ? ` · +${bundle.relations.length - 1}` : ''}`;
    bundle.tone = relationshipTone(latest.label);
  }
  return [...byPair.values()];
}

export function chapterDigest(events: StoryEvent[]): string {
  if (!events.length) return '尚未整理事件';
  const titles = [...new Set(events.map(e => e.title.trim()).filter(Boolean))];
  const chosen = titles.length <= 2 ? titles : [titles[0], titles[Math.floor((titles.length - 1) / 2)], titles.at(-1)!];
  return chosen.map(title => title.length > 16 ? `${title.slice(0, 15)}…` : title).join(' · ');
}
