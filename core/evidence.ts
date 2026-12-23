// Preserve a mapping to the unmodified source, including punctuation and whitespace.
function normalized(value: string) {
  let text = ''; const starts: number[] = [], ends: number[] = [];
  for (let i = 0; i < value.length;) {
    const point = String.fromCodePoint(value.codePointAt(i)!); const begin = i; i += point.length;
    for (const character of point.normalize('NFKC').toLowerCase()) {
      if (/[\s\p{P}\p{Z}\u200b\ufeff]/u.test(character)) continue;
      text += character; for (let n = 0; n < character.length; n++) { starts.push(begin); ends.push(i); }
    }
  }
  return { text, starts, ends };
}
export type EvidenceMatch = { quote: string; method: 'exact' | 'normalized' | 'approximate'; start: number; end: number };
export function locateEvidence(source: string, quote: string): EvidenceMatch | null {
  if (!quote.trim()) return null;
  const exact = source.indexOf(quote);
  if (exact >= 0) return { quote, method: 'exact', start: exact, end: exact + quote.length };
  const s = normalized(source), q = normalized(quote).text;
  if (!q || q.length > 600) return null;
  const at = s.text.indexOf(q);
  const match = (start: number, length: number, method: EvidenceMatch['method']) => {
    let end = s.ends[start + length - 1];
    if (/\p{P}$/u.test(quote.trim())) for (let n = 0; n < 8 && end < source.length && /\p{P}/u.test(source[end]); n++) end++;
    return { quote: source.slice(s.starts[start], end), method, start: s.starts[start], end };
  };
  if (at >= 0) return s.text.indexOf(q, at + 1) < 0 ? match(at, q.length, 'normalized') : null;
  // One substitution/insertion/deletion only, >= 16 normalized characters. No fuzzy name merging.
  if (q.length < 16) return null;
  const candidates = new Set<number>(), half = Math.floor(q.length / 2);
  for (const [seed, offset] of [[q.slice(0, half), 0], [q.slice(half), half]] as const) {
    for (let position = s.text.indexOf(seed), hits = 0; position >= 0 && hits < 100; position = s.text.indexOf(seed, position + 1), hits++) {
      for (let adjustment = -1; adjustment <= 1; adjustment++) { const start = position - offset + adjustment; if (start >= 0) candidates.add(start); }
    }
  }
  const hits: { start: number; length: number }[] = [];
  for (const start of candidates) for (const length of [q.length, q.length - 1, q.length + 1]) {
    const candidate = s.text.slice(start, start + length); if (candidate.length !== length) continue;
    let i = 0, j = 0, edits = 0;
    while (i < q.length && j < candidate.length) {
      if (q[i] === candidate[j]) { i++; j++; continue; }
      if (++edits > 1) break;
      if (q.length >= candidate.length) i++; if (candidate.length >= q.length) j++;
    }
    edits += q.length - i + candidate.length - j;
    if (edits <= 1) hits.push({ start, length });
  }
  // Adjacent length variants at the same occurrence are equivalent; distant occurrences are ambiguous.
  if (!hits.length || hits.some(h => Math.abs(h.start - hits[0].start) > 1)) return null;
  hits.sort((a, b) => Math.abs(a.length - q.length) - Math.abs(b.length - q.length));
  return match(hits[0].start, hits[0].length, 'approximate');
}
