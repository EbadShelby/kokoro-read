import type {
  AlignedWordTiming,
  ChapterContent,
  DisplayToken,
  KokoroWordTimestamp,
  PronunciationRule,
  TextChunk,
} from '../../shared/types';
import { alignChunkTimings, estimateTimingsFromDuration } from './aligner';
import { buildChapterFromBlocks } from './chunker';
import { parseTextOrMarkdownToBlocks } from './parseDocument';

interface CompiledRule {
  rule: PronunciationRule;
  fromWords: string[];
  toWords: string[];
}

interface TokenEdgeParts {
  leading: string;
  core: string;
  possessive: string;
  trailing: string;
}

interface AlignmentSegment {
  displayStart: number;
  displayEnd: number;
  expectedStart: number;
  expectedEnd: number;
}

export interface PreparedChunkTts {
  ttsText: string;
  expectedTokens: DisplayToken[];
  segments: AlignmentSegment[];
  hasReplacements: boolean;
}

function splitEdgePunctuation(raw: string): TokenEdgeParts {
  const leadingMatch = raw.match(/^([^a-zA-Z0-9]*)/);
  const leading = leadingMatch ? leadingMatch[1] : '';
  let rest = raw.slice(leading.length);

  const trailingMatch = rest.match(/([^a-zA-Z0-9]*)$/);
  const trailing = trailingMatch ? trailingMatch[1] : '';
  rest = rest.slice(0, rest.length - trailing.length);

  // Separate possessive suffix ('s or ’s) so "Kai Yang's" matches rule "Kai Yang" -> "Yang Kai's"
  let possessive = '';
  const possMatch = rest.match(/(['’]s)$/i);
  if (possMatch && rest.length > possMatch[1].length) {
    possessive = possMatch[1];
    rest = rest.slice(0, rest.length - possessive.length);
  }

  return { leading, core: rest, possessive, trailing };
}

function compileRules(rules: PronunciationRule[]): CompiledRule[] {
  const active = rules
    .filter((r) => r.enabled && r.from.trim().length > 0 && r.to.trim().length > 0)
    .map((rule) => ({
      rule,
      fromWords: rule.from.trim().split(/\s+/).filter(Boolean),
      toWords: rule.to.trim().split(/\s+/).filter(Boolean),
    }))
    .filter((c) => c.fromWords.length > 0 && c.toWords.length > 0);

  // Match longer multi-word phrases first (e.g. "Kai Yang" before "Kai")
  active.sort(
    (a, b) =>
      b.fromWords.length - a.fromWords.length ||
      b.rule.from.length - a.rule.from.length,
  );
  return active;
}

function wordsEqual(a: string, b: string, caseSensitive: boolean): boolean {
  return caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase();
}

/**
 * Prepares a chunk's spoken text and expected-token alignment map using active
 * pronunciation rules while preserving punctuation, quotes, and possessives.
 */
export function prepareChunkForTts(
  chunk: TextChunk,
  rules: PronunciationRule[],
): PreparedChunkTts {
  const compiled = compileRules(rules);
  if (compiled.length === 0 || chunk.tokens.length === 0) {
    return {
      ttsText: chunk.ttsText,
      expectedTokens: chunk.tokens,
      segments: chunk.tokens.map((_, i) => ({
        displayStart: i,
        displayEnd: i,
        expectedStart: i,
        expectedEnd: i,
      })),
      hasReplacements: false,
    };
  }

  const parsedTokens = chunk.tokens.map((t) => splitEdgePunctuation(t.text));
  const expectedTokens: DisplayToken[] = [];
  const segments: AlignmentSegment[] = [];
  let hasReplacements = false;

  let i = 0;
  while (i < chunk.tokens.length) {
    let matched: CompiledRule | null = null;

    for (const candidate of compiled) {
      const len = candidate.fromWords.length;
      if (i + len > chunk.tokens.length) continue;

      let allMatch = true;
      for (let k = 0; k < len; k++) {
        const part = parsedTokens[i + k];
        // Internal tokens in a multi-word phrase shouldn't have stray trailing punctuation like "," or "."
        if (k < len - 1 && (part.trailing || part.possessive)) {
          allMatch = false;
          break;
        }
        if (k > 0 && part.leading) {
          allMatch = false;
          break;
        }
        if (
          !wordsEqual(
            part.core,
            candidate.fromWords[k],
            Boolean(candidate.rule.caseSensitive),
          )
        ) {
          allMatch = false;
          break;
        }
      }

      if (allMatch) {
        matched = candidate;
        break;
      }
    }

    if (!matched) {
      const expIdx = expectedTokens.length;
      expectedTokens.push({
        globalIndex: expIdx,
        text: chunk.tokens[i].text,
        trailingSpace: ' ',
      });
      segments.push({
        displayStart: i,
        displayEnd: i,
        expectedStart: expIdx,
        expectedEnd: expIdx,
      });
      i++;
      continue;
    }

    hasReplacements = true;
    const spanLen = matched.fromWords.length;
    const firstParts = parsedTokens[i];
    const lastParts = parsedTokens[i + spanLen - 1];

    const expectedStart = expectedTokens.length;
    matched.toWords.forEach((word, wIdx) => {
      const prefix = wIdx === 0 ? firstParts.leading : '';
      const suffix =
        wIdx === matched.toWords.length - 1
          ? `${lastParts.possessive}${lastParts.trailing}`
          : '';
      expectedTokens.push({
        globalIndex: expectedTokens.length,
        text: `${prefix}${word}${suffix}`,
        trailingSpace: ' ',
      });
    });
    const expectedEnd = expectedTokens.length - 1;

    segments.push({
      displayStart: i,
      displayEnd: i + spanLen - 1,
      expectedStart,
      expectedEnd,
    });

    i += spanLen;
  }

  const ttsText = expectedTokens
    .map((t) => t.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    ttsText,
    expectedTokens,
    segments,
    hasReplacements,
  };
}

/**
 * Aligns Kokoro's returned timestamps against the rule-transformed spoken text
 * and projects them cleanly back onto the chunk's original display tokens.
 */
export function alignPreparedChunkTimings(
  chunk: TextChunk,
  prepared: PreparedChunkTts,
  rawTimestamps: KokoroWordTimestamp[],
  timingSource: 'kokoro' | 'estimated',
  fallbackDurationSeconds: number,
): AlignedWordTiming[] {
  if (!prepared.hasReplacements) {
    return timingSource === 'kokoro' && rawTimestamps.length > 0
      ? alignChunkTimings(chunk.tokens, rawTimestamps, fallbackDurationSeconds)
      : estimateTimingsFromDuration(chunk.tokens, fallbackDurationSeconds);
  }

  const expectedAligned =
    timingSource === 'kokoro' && rawTimestamps.length > 0
      ? alignChunkTimings(prepared.expectedTokens, rawTimestamps, fallbackDurationSeconds)
      : estimateTimingsFromDuration(prepared.expectedTokens, fallbackDurationSeconds);

  const projected: AlignedWordTiming[] = new Array(chunk.tokens.length);

  for (const seg of prepared.segments) {
    const dCount = seg.displayEnd - seg.displayStart + 1;
    const eCount = seg.expectedEnd - seg.expectedStart + 1;

    if (dCount === eCount) {
      // Exact 1-to-1 projection (including 2-word swaps like "Kai Yang" -> "Yang Kai")
      for (let k = 0; k < dCount; k++) {
        const dIdx = seg.displayStart + k;
        const eTiming = expectedAligned[seg.expectedStart + k];
        projected[dIdx] = {
          globalIndex: chunk.tokens[dIdx].globalIndex,
          start: eTiming?.start ?? 0,
          end: eTiming?.end ?? 0,
        };
      }
      continue;
    }

    const spanStart = expectedAligned[seg.expectedStart]?.start ?? 0;
    const spanEnd = Math.max(
      spanStart,
      expectedAligned[seg.expectedEnd]?.end ?? spanStart,
    );

    if (dCount === 1) {
      // 1 display word expanded to multiple spoken words (e.g. "Aetherion" -> "Eh theer ee on")
      projected[seg.displayStart] = {
        globalIndex: chunk.tokens[seg.displayStart].globalIndex,
        start: spanStart,
        end: spanEnd,
      };
      continue;
    }

    // Multiple display words mapped to different number of spoken words: distribute proportionally
    const spanDur = Math.max(0, spanEnd - spanStart);
    const weights: number[] = [];
    let totalW = 0;
    for (let d = seg.displayStart; d <= seg.displayEnd; d++) {
      const w = Math.max(1, chunk.tokens[d].text.length);
      weights.push(w);
      totalW += w;
    }

    let cursor = spanStart;
    for (let k = 0; k < dCount; k++) {
      const dIdx = seg.displayStart + k;
      const start = cursor;
      const end =
        k === dCount - 1 ? spanEnd : cursor + spanDur * (weights[k] / (totalW || dCount));
      cursor = end;
      projected[dIdx] = {
        globalIndex: chunk.tokens[dIdx].globalIndex,
        start,
        end,
      };
    }
  }

  return projected;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Applies only rules marked `replaceDisplay: true` to raw text non-destructively
 * so flipped names like "Kai Yang" -> "Yang Kai" are also fixed visually on screen.
 */
export function applyDisplayTextRules(
  rawText: string,
  rules: PronunciationRule[],
): string {
  const displayRules = rules
    .filter(
      (r) =>
        r.enabled &&
        r.replaceDisplay &&
        r.from.trim().length > 0 &&
        r.to.trim().length > 0,
    )
    .sort((a, b) => b.from.trim().length - a.from.trim().length);

  if (displayRules.length === 0) return rawText;

  let text = rawText;
  for (const rule of displayRules) {
    const escaped = escapeRegExp(rule.from.trim()).replace(/\s+/g, '\\s+');
    const flags = rule.caseSensitive ? 'g' : 'gi';
    const regex = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, flags);
    text = text.replace(regex, rule.to.trim());
  }
  return text;
}

/**
 * Non-destructively transforms a chapter for display if any active rules have
 * `replaceDisplay: true`. Returns the original chapter reference untouched otherwise.
 */
export function applyDisplayRulesToChapter(
  chapter: ChapterContent,
  rules: PronunciationRule[],
  treatAsMarkdown: boolean,
): ChapterContent {
  const hasDisplayRules = rules.some(
    (r) => r.enabled && r.replaceDisplay && r.from.trim() && r.to.trim(),
  );
  if (!hasDisplayRules) return chapter;

  const transformedRaw = applyDisplayTextRules(chapter.rawText, rules);
  const transformedTitle = applyDisplayTextRules(chapter.title, rules);
  if (transformedRaw === chapter.rawText && transformedTitle === chapter.title) {
    return chapter;
  }

  const { blocks } = parseTextOrMarkdownToBlocks(transformedRaw, treatAsMarkdown);
  return buildChapterFromBlocks(chapter.id, transformedTitle, transformedRaw, blocks);
}

export function serializePronunciationRules(rules: PronunciationRule[]): string {
  return rules
    .filter((r) => r.enabled && r.from.trim() && r.to.trim())
    .map(
      (r) =>
        `${r.from.trim()}=>${r.to.trim()}:${r.caseSensitive ? '1' : '0'}:${
          r.replaceDisplay ? '1' : '0'
        }`,
    )
    .join('|');
}
