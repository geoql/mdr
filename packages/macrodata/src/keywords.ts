/**
 * Exact-word scoring (BM25), so search also finds names, ids and versions that
 * an embedding model does not understand.
 */

const WORD = /[\p{L}\p{N}_]+(?:[-./#@:]+[\p{L}\p{N}_]+)*/gu;
const WORD_PART = /[\p{L}\p{N}]+/gu;

// The usual BM25 constants: how fast repeats stop counting, and how much length matters.
const K1 = 1.2;
const B = 0.75;

/** Lowercase words. A joined name such as `daily-planner.ts` also gives its parts. */
function toWords(text: string): string[] {
  return (text.toLowerCase().match(WORD) ?? []).flatMap((word) => {
    const parts = word.match(WORD_PART) ?? [];
    return parts.length > 1 ? [word, ...parts] : [word];
  });
}

/** Score each text from 0 (no query word) to 1. Rare words count more. */
export function keywordScores(query: string, texts: string[]): number[] {
  const docs = texts.map((text) => {
    const words = toWords(text);
    const counts = new Map<string, number>();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    return { counts, length: words.length };
  });
  const averageLength = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length;

  const weights = [...new Set(toWords(query))].map((word) => {
    const found = docs.filter((doc) => doc.counts.has(word)).length;
    return { word, weight: Math.log(1 + (docs.length - found + 0.5) / (found + 0.5)) };
  });
  const best = weights.reduce((sum, { weight }) => sum + weight, 0) * (K1 + 1);

  return docs.map(({ counts, length }) => {
    let score = 0;
    for (const { word, weight } of weights) {
      const count = counts.get(word);
      if (!count) continue;
      score += (weight * count * (K1 + 1)) / (count + K1 * (1 - B + (B * length) / averageLength));
    }
    return score && score / best;
  });
}
