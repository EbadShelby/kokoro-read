import type { SavedDocument } from '../../shared/types';

export function getDocumentChapterCount(doc: SavedDocument): number {
  if (doc.chapters.length > 0) return doc.chapters.length;
  return doc.chapterCountHint ?? 1;
}

export function getDocumentTotalWords(doc: SavedDocument): number {
  if (doc.chapters.length > 0) {
    return doc.chapters.reduce((sum, ch) => sum + ch.totalWords, 0);
  }
  return doc.totalWordsHint ?? 0;
}

/**
 * Computes overall reading progress percentage (0..100).
 * For multi-chapter EPUBs, aggregates words read across all prior chapters plus
 * the current chapter so progress advances smoothly across the entire book.
 */
export function getDocumentProgressPercent(doc: SavedDocument): number {
  const totalWords = getDocumentTotalWords(doc);
  if (totalWords <= 0) return 0;

  const chapterCounts =
    doc.chapters.length > 0
      ? doc.chapters.map((ch) => ch.totalWords)
      : (doc.chapterWordCountsHint ?? [totalWords]);

  const chIdx = Math.min(
    Math.max(0, doc.currentChapterIndex),
    Math.max(0, chapterCounts.length - 1),
  );

  let wordsBefore = 0;
  for (let i = 0; i < chIdx; i++) {
    wordsBefore += chapterCounts[i] ?? 0;
  }

  const currentChWords = chapterCounts[chIdx] ?? 0;
  const wordsInCurrent = Math.min(Math.max(0, doc.currentWordIndex), currentChWords);
  const completed = wordsBefore + wordsInCurrent;

  return Math.min(100, Math.round((completed / totalWords) * 100));
}
