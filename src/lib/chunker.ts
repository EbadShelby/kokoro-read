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

const TARGET_CHUNK_CHARS = 240;
const MAX_CHUNK_CHARS = 360;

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
  let current: InternalWord[] = [];
  let currentLen = 0;

  for (let i = 0; i < sentence.length; i++) {
    const word = sentence[i];
    current.push(word);
    currentLen += word.text.length + 1;

    const hasClauseBreak = /[,;:—–]$/.test(word.text.replace(/["'”’)\]]+$/g, ''));
    const shouldBreak =
      (currentLen >= TARGET_CHUNK_CHARS && hasClauseBreak) ||
      currentLen >= MAX_CHUNK_CHARS;

    if (shouldBreak && i < sentence.length - 1) {
      parts.push(current);
      current = [];
      currentLen = 0;
    }
  }

  if (current.length > 0) {
    parts.push(current);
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
