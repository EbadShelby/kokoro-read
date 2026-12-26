import type {
  ChapterContent,
  DisplayToken,
  DocumentBlock,
  DocumentBlockKind,
  TextChunk,
} from '../../shared/types';

export interface StyledRun {
  text: string;
  italic?: boolean;
  bold?: boolean;
}

export interface RawBlock {
  kind: DocumentBlockKind;
  runs: StyledRun[];
}

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'eg',
  'ie',
  'no',
  'vol',
  'ch',
  'fig',
  'inc',
  'ltd',
  'co',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
]);

const TARGET_CHUNK_CHARS = 150;
const MAX_CHUNK_CHARS = 240;
const SOFT_MAX_SENTENCE_CHARS = 275;
const MIN_SPLIT_TAIL_CHARS = 45;
const MIN_SPLIT_TAIL_WORDS = 5;

const NATURAL_CONJUNCTION_BREAKS = new Set([
  'and',
  'but',
  'or',
  'which',
  'that',
  'while',
  'when',
  'where',
  'because',
  'before',
  'after',
  'since',
  'until',
  'though',
  'although',
  'whereas',
  'besides',
]);

interface InternalWord {
  text: string;
  trailingSpace: string;
  italic?: boolean;
  bold?: boolean;
}

function tokenizeRuns(runs: StyledRun[]): InternalWord[] {
  const words: InternalWord[] = [];

  for (const run of runs) {
    // Normalize weird unicode whitespace while preserving normal spaces
    const cleaned = run.text.replace(/[\u00A0\u200B\uFEFF]/g, ' ');
    const regex = /(\S+)(\s*)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(cleaned)) !== null) {
      const tokenText = match[1];
      const trailingSpace = match[2] ? ' ' : '';

      // If previous run had no trailing space and this token starts with punctuation
      // (e.g., *word* followed immediately by "." or ","), attach or keep cleanly.
      if (
        words.length > 0 &&
        words[words.length - 1].trailingSpace === '' &&
        /^[,.;:!?'"”’)\]]+$/.test(tokenText)
      ) {
        words[words.length - 1].text += tokenText;
        words[words.length - 1].trailingSpace = trailingSpace;
        continue;
      }

      words.push({
        text: tokenText,
        trailingSpace,
        italic: run.italic,
        bold: run.bold,
      });
    }
  }

  // Ensure every word except the last has a clean single space unless intentionally joined
  for (let i = 0; i < words.length - 1; i++) {
    if (!words[i].trailingSpace) {
      words[i].trailingSpace = ' ';
    }
  }
  if (words.length > 0) {
    words[words.length - 1].trailingSpace = '';
  }

  return words;
}

function isSentenceEnd(wordText: string): boolean {
  // Strip trailing closing quotes/brackets/parens
  const stripped = wordText.replace(/["'”’)\]]+$/g, '');
  if (!stripped) return false;

  // Ellipsis by itself or mid-sentence pause should only break if followed by sentence-ending punctuation
  if (stripped.endsWith('...') || stripped.endsWith('…')) {
    return true;
  }

  if (!/[.!?]$/.test(stripped)) return false;

  if (stripped.endsWith('.')) {
    const core = stripped
      .replace(/^["'“‘(\[]+/g, '')
      .replace(/\.+$/g, '')
      .toLowerCase();
    // Don't split on single-letter initials ("J.") or known abbreviations ("Mr.", "Dr.")
    if (core.length === 1 && /[a-z]/i.test(core)) return false;
    if (ABBREVIATIONS.has(core.replace(/\./g, ''))) return false;
    // Don't split on decimal-like numbers ("3.") if very short? Actually "1." might be list item, keep safe
    if (/^\d+$/.test(core)) return false;
  }

  return true;
}

function splitWordsIntoSentences(words: InternalWord[]): InternalWord[][] {
  if (words.length === 0) return [];
  const sentences: InternalWord[][] = [];
  let current: InternalWord[] = [];

  for (let i = 0; i < words.length; i++) {
    current.push(words[i]);
    if (isSentenceEnd(words[i].text)) {
      sentences.push(current);
      current = [];
    }
  }

  if (current.length > 0) {
    sentences.push(current);
  }

  return sentences;
}

function measureWords(words: InternalWord[]): number {
  let len = 0;
  for (const w of words) {
    len += w.text.length + (w.trailingSpace ? 1 : 0);
  }
  return len;
}

function splitOverlongSentence(sentence: InternalWord[]): InternalWord[][] {
  if (measureWords(sentence) <= MAX_CHUNK_CHARS) return [sentence];

  const parts: InternalWord[][] = [];
  let remaining = sentence;

  while (measureWords(remaining) > MAX_CHUNK_CHARS) {
    const remLen = measureWords(remaining);
    const desiredParts = Math.max(2, Math.ceil(remLen / MAX_CHUNK_CHARS));
    const idealLen = Math.min(190, Math.max(90, Math.round(remLen / desiredParts)));

    // Precompute prefix lengths for O(n) balanced split evaluation
    const prefixLen = new Array<number>(remaining.length);
    let acc = 0;
    for (let i = 0; i < remaining.length; i++) {
      acc += remaining[i].text.length + (remaining[i].trailingSpace ? 1 : 0);
      prefixLen[i] = acc;
    }

    let bestClauseIdx = -1;
    let bestClauseDist = Infinity;
    let bestConjIdx = -1;
    let bestConjDist = Infinity;
    let bestFallbackIdx = -1;
    let bestFallbackDist = Infinity;

    for (let i = 0; i < remaining.length - 1; i++) {
      const leftLen = prefixLen[i];
      const rightLen = remLen - leftLen;
      const rightWords = remaining.length - 1 - i;

      if (leftLen > MAX_CHUNK_CHARS) break;
      // Never strand a tiny 1-4 word orphan tail like "began." at the end of a sentence
      if (rightWords < MIN_SPLIT_TAIL_WORDS || rightLen < MIN_SPLIT_TAIL_CHARS) {
        continue;
      }

      const dist = Math.abs(leftLen - idealLen);
      const cleanWord = remaining[i].text.replace(/["'”’)\]]+$/g, '');
      const hasClauseBreak = /[,;:—–]$/.test(cleanWord);

      if (leftLen >= 65 && hasClauseBreak && dist < bestClauseDist) {
        bestClauseDist = dist;
        bestClauseIdx = i;
      }

      const nextClean = remaining[i + 1].text
        .replace(/^["'“‘(\[]+/g, '')
        .toLowerCase();
      if (leftLen >= 75 && NATURAL_CONJUNCTION_BREAKS.has(nextClean) && dist < bestConjDist) {
        bestConjDist = dist;
        bestConjIdx = i;
      }

      if (leftLen >= 75 && dist < bestFallbackDist) {
        bestFallbackDist = dist;
        bestFallbackIdx = i;
      }
    }

    let splitIdx = -1;
    if (bestClauseIdx !== -1) {
      splitIdx = bestClauseIdx;
    } else if (bestConjIdx !== -1) {
      splitIdx = bestConjIdx;
    } else if (remLen > SOFT_MAX_SENTENCE_CHARS && bestFallbackIdx !== -1) {
      splitIdx = bestFallbackIdx;
    }

    if (splitIdx === -1) {
      // Better to keep a ~240-275 char sentence intact than chop off an awkward orphan word
      break;
    }

    parts.push(remaining.slice(0, splitIdx + 1));
    remaining = remaining.slice(splitIdx + 1);
  }

  if (remaining.length > 0) {
    parts.push(remaining);
  }
  return parts;
}

function groupSentencesIntoChunks(sentences: InternalWord[][]): InternalWord[][] {
  const normalized: InternalWord[][] = [];
  for (const sentence of sentences) {
    normalized.push(...splitOverlongSentence(sentence));
  }

  const grouped: InternalWord[][] = [];
  let buffer: InternalWord[] = [];
  let bufferLen = 0;

  for (const sentence of normalized) {
    const sentenceLen = measureWords(sentence);
    if (buffer.length > 0 && bufferLen + sentenceLen > TARGET_CHUNK_CHARS) {
      grouped.push(buffer);
      buffer = [...sentence];
      bufferLen = sentenceLen;
    } else {
      buffer.push(...sentence);
      bufferLen += sentenceLen;
    }
  }

  if (buffer.length > 0) {
    grouped.push(buffer);
  }

  return grouped;
}

function buildTtsText(tokens: DisplayToken[]): string {
  return tokens
    .map((t) => t.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildChapterFromBlocks(
  id: string,
  title: string,
  rawText: string,
  rawBlocks: RawBlock[],
): ChapterContent {
  const blocks: DocumentBlock[] = [];
  const chunks: TextChunk[] = [];
  let globalWordIndex = 0;

  for (const rawBlock of rawBlocks) {
    const words = tokenizeRuns(rawBlock.runs);
    if (words.length === 0) continue;

    const blockIndex = blocks.length;
    const isHeading = rawBlock.kind.startsWith('heading');

    // Keep headings intact as a single chunk; split long paragraphs into 1-2 sentence chunks
    const chunkWordGroups = isHeading
      ? [words]
      : groupSentencesIntoChunks(splitWordsIntoSentences(words));

    const chunkIds: number[] = [];

    for (let g = 0; g < chunkWordGroups.length; g++) {
      const group = chunkWordGroups[g];
      const isLastInBlock = g === chunkWordGroups.length - 1;
      const startWordIndex = globalWordIndex;

      const tokens: DisplayToken[] = group.map((w, idx) => {
        const isLastTokenInChunk = idx === group.length - 1;
        return {
          globalIndex: globalWordIndex++,
          text: w.text,
          trailingSpace: isLastTokenInChunk && isLastInBlock ? '' : ' ',
          ...(w.italic ? { italic: true } : {}),
          ...(w.bold ? { bold: true } : {}),
        };
      });

      const endWordIndex = globalWordIndex - 1;
      const chunkId = chunks.length;

      const pauseAfterMs = isLastInBlock ? (isHeading ? 600 : 340) : 0;

      chunks.push({
        id: chunkId,
        blockIndex,
        ttsText: buildTtsText(tokens),
        tokens,
        startWordIndex,
        endWordIndex,
        pauseAfterMs,
      });

      chunkIds.push(chunkId);
    }

    blocks.push({
      index: blockIndex,
      kind: rawBlock.kind,
      chunkIds,
    });
  }

  return {
    id,
    title,
    rawText,
    blocks,
    chunks,
    totalWords: globalWordIndex,
  };
}

/**
 * Automatically repairs already-saved chapters that contain awkward mid-sentence
 * orphan chunks (e.g. a 1-4 word tail like "began." split off by older chunking)
 * while preserving every word's globalIndex, styling, and untouched blocks' audio cache.
 */
export function rebalanceChapterOrphans(chapter: ChapterContent): ChapterContent {
  const chunkById = new Map<number, TextChunk>();
  for (const c of chapter.chunks) chunkById.set(c.id, c);

  let needsFix = false;
  for (const block of chapter.blocks) {
    if (block.chunkIds.length < 2) continue;
    for (let i = 0; i < block.chunkIds.length - 1; i++) {
      const a = chunkById.get(block.chunkIds[i]);
      const b = chunkById.get(block.chunkIds[i + 1]);
      if (!a || !b || a.tokens.length === 0 || b.tokens.length === 0) continue;
      const lastWordA = a.tokens[a.tokens.length - 1].text;
      if (
        !isSentenceEnd(lastWordA) &&
        (b.tokens.length < MIN_SPLIT_TAIL_WORDS || b.ttsText.length < MIN_SPLIT_TAIL_CHARS)
      ) {
        needsFix = true;
        break;
      }
    }
    if (needsFix) break;
  }

  if (!needsFix) return chapter;

  const nextBlocks: DocumentBlock[] = [];
  const nextChunks: TextChunk[] = [];

  for (const block of chapter.blocks) {
    const oldBlockChunks = block.chunkIds
      .map((cid) => chunkById.get(cid))
      .filter((c): c is TextChunk => Boolean(c));

    let blockHasOrphan = false;
    for (let i = 0; i < oldBlockChunks.length - 1; i++) {
      const a = oldBlockChunks[i];
      const b = oldBlockChunks[i + 1];
      const lastWordA = a.tokens[a.tokens.length - 1]?.text ?? '';
      if (
        !isSentenceEnd(lastWordA) &&
        (b.tokens.length < MIN_SPLIT_TAIL_WORDS || b.ttsText.length < MIN_SPLIT_TAIL_CHARS)
      ) {
        blockHasOrphan = true;
        break;
      }
    }

    const newChunkIds: number[] = [];

    if (!blockHasOrphan) {
      // Preserve normal blocks untouched so their cached audio stays 100% warm
      for (const oldChunk of oldBlockChunks) {
        const chunkId = nextChunks.length;
        nextChunks.push({ ...oldChunk, id: chunkId, blockIndex: block.index });
        newChunkIds.push(chunkId);
      }
    } else {
      const isHeading = block.kind.startsWith('heading');
      const allTokens = oldBlockChunks.flatMap((c) => c.tokens);
      const internalWords: InternalWord[] = allTokens.map((t, idx) => ({
        text: t.text,
        trailingSpace: idx === allTokens.length - 1 ? '' : t.trailingSpace || ' ',
        italic: t.italic,
        bold: t.bold,
      }));

      const groups = isHeading
        ? [internalWords]
        : groupSentencesIntoChunks(splitWordsIntoSentences(internalWords));

      let cursor = 0;
      for (let g = 0; g < groups.length; g++) {
        const group = groups[g];
        const isLastInBlock = g === groups.length - 1;
        const groupTokens = allTokens.slice(cursor, cursor + group.length);
        cursor += group.length;
        if (groupTokens.length === 0) continue;

        const chunkId = nextChunks.length;
        nextChunks.push({
          id: chunkId,
          blockIndex: block.index,
          ttsText: buildTtsText(groupTokens),
          tokens: groupTokens,
          startWordIndex: groupTokens[0].globalIndex,
          endWordIndex: groupTokens[groupTokens.length - 1].globalIndex,
          pauseAfterMs: isLastInBlock ? (isHeading ? 600 : 340) : 0,
        });
        newChunkIds.push(chunkId);
      }
    }

    nextBlocks.push({ ...block, chunkIds: newChunkIds });
  }

  return {
    ...chapter,
    blocks: nextBlocks,
    chunks: nextChunks,
  };
}
