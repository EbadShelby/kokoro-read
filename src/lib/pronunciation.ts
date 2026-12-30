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
  isSilent: boolean;
}

export interface PrepareTtsOptions {
  ignoreSymbols?: boolean;
}

const HAS_ALNUM_RE = /[\p{L}\p{N}]/u;
const HAS_DIGIT_RE = /\d/;
const CURRENCY_PREFIX_RE = /[$€£¥₱₩₹]/;
// Box drawing, block elements, geometric shapes, misc symbols, dingbats, decorative CJK brackets
const DECORATIVE_UNICODE_RE =
  /[\u2500-\u257F\u2580-\u259F\u25A0-\u25FF\u2600-\u26FF\u2700-\u27BF【】《》「」『』〔〕〈〉〖〗\[\]{}]/gu;

const TIME_FOLLOW_WORDS = new Set([
  'ago',
  'later',
  'left',
  'remaining',
  'cooldown',
  'timer',
  'countdown',
  'earlier',
]);

const SIMPLE_UNITS: Record<string, [singular: string, plural: string]> = {
  km: ['kilometer', 'kilometers'],
  cm: ['centimeter', 'centimeters'],
  mm: ['millimeter', 'millimeters'],
  kg: ['kilogram', 'kilograms'],
  mg: ['milligram', 'milligrams'],
  ml: ['milliliter', 'milliliters'],
  mL: ['milliliter', 'milliliters'],
  min: ['minute', 'minutes'],
  mins: ['minute', 'minutes'],
  sec: ['second', 'seconds'],
  secs: ['second', 'seconds'],
  hr: ['hour', 'hours'],
  hrs: ['hour', 'hours'],
  mph: ['mile per hour', 'miles per hour'],
  kph: ['kilometer per hour', 'kilometers per hour'],
};

const SLASH_UNITS: Record<string, [singular: string, plural: string]> = {
  'km/h': ['kilometer per hour', 'kilometers per hour'],
  'm/s': ['meter per second', 'meters per second'],
};

function stripOuterPunct(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '');
}

function unitWord(numStr: string, pair: [string, string]): string {
  return numStr === '1' ? pair[0] : pair[1];
}

/**
 * Expands compact measurement & time tokens (e.g. "12m" -> "12 meters",
 * "5km" -> "5 kilometers", "10m ago" -> "10 minutes ago", "2h30m" -> "2 hours 30 minutes")
 * so Kokoro-FastAPI does not misread lowercase meters as "million" ("12m" -> "12 million"),
 * while keeping currency ("$12m") and uppercase shorthand ("12M") untouched.
 */
export function normalizeUnitToken(
  token: string,
  prevRaw?: string,
  nextRaw?: string,
): string {
  const edgeMatch = token.match(
    /^([^a-zA-Z0-9]*)([0-9](?:[0-9.,\-–a-zA-Z/]*[a-zA-Z0-9])?)([^a-zA-Z0-9]*)$/,
  );
  if (!edgeMatch) return token;

  const [, leading, core, trailing] = edgeMatch;
  // Never rewrite currency values like "$12m", "€5m", "£2.5m"
  if (CURRENCY_PREFIX_RE.test(leading)) return token;

  // Compound time expressions like "2h30m", "5m30s", "1h20m15s"
  const compoundTime = core.match(
    /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/,
  );
  if (compoundTime) {
    const [, h, m, s] = compoundTime;
    const partCount = (h ? 1 : 0) + (m ? 1 : 0) + (s ? 1 : 0);
    if (partCount >= 2) {
      const parts: string[] = [];
      if (h) parts.push(`${h} ${unitWord(h, ['hour', 'hours'])}`);
      if (m) parts.push(`${m} ${unitWord(m, ['minute', 'minutes'])}`);
      if (s) parts.push(`${s} ${unitWord(s, ['second', 'seconds'])}`);
      return `${leading}${parts.join(' ')}${trailing}`;
    }
  }

  // Slash rate units ("120km/h", "10m/s")
  const slashMatch = core.match(
    /^(\d+(?:,\d{3})*(?:\.\d+)?(?:[-–]\d+(?:,\d{3})*(?:\.\d+)?)?)(km\/h|m\/s)$/,
  );
  if (slashMatch) {
    const [, num, unit] = slashMatch;
    const pair = SLASH_UNITS[unit];
    if (pair) {
      return `${leading}${num} ${unitWord(num, pair)}${trailing}`;
    }
  }

  // Simple numeric + unit suffix
  const unitMatch = core.match(
    /^(\d+(?:,\d{3})*(?:\.\d+)?(?:[-–]\d+(?:,\d{3})*(?:\.\d+)?)?)([a-zA-Z]+)$/,
  );
  if (!unitMatch) return token;

  const [, num, unit] = unitMatch;
  const prevClean = stripOuterPunct(prevRaw);
  const nextClean = stripOuterPunct(nextRaw);
  const nextLower = nextClean.toLowerCase();

  // Lowercase "m": minutes in explicit time context ("2h 15m", "5m 30s", "10m ago"),
  // otherwise meters ("12m" -> "12 meters", "1m" -> "1 meter"). Uppercase "12M" stays untouched.
  if (unit === 'm') {
    const prevIsHours = /^\d+(?:\.\d+)?(?:h|hr|hrs)$/i.test(prevClean) || /^hours?$/i.test(prevClean);
    const nextIsSeconds = /^\d+(?:\.\d+)?(?:s|sec|secs)$/i.test(nextClean) || /^seconds?$/i.test(nextClean);
    const isTimeContext =
      prevIsHours || nextIsSeconds || TIME_FOLLOW_WORDS.has(nextLower);
    const pair: [string, string] = isTimeContext
      ? ['minute', 'minutes']
      : ['meter', 'meters'];
    return `${leading}${num} ${unitWord(num, pair)}${trailing}`;
  }

  // Lowercase "h" only in clear time context ("2h 30m", "2h ago"), not "2H sword"
  if (unit === 'h') {
    const nextIsMinutes =
      /^\d+(?:\.\d+)?(?:m|min|mins)$/i.test(nextClean) || /^minutes?$/i.test(nextClean);
    if (nextIsMinutes || TIME_FOLLOW_WORDS.has(nextLower)) {
      return `${leading}${num} ${unitWord(num, ['hour', 'hours'])}${trailing}`;
    }
    return token;
  }

  // Lowercase "s" only when paired right after minutes ("5m 30s"), never breaking "1990s" or "20s"
  if (unit === 's') {
    const prevIsMinutes =
      /^\d+(?:\.\d+)?(?:m|min|mins)$/i.test(prevClean) || /^minutes?$/i.test(prevClean);
    if (prevIsMinutes) {
      return `${leading}${num} ${unitWord(num, ['second', 'seconds'])}${trailing}`;
    }
    return token;
  }

  const pair = SIMPLE_UNITS[unit];
  if (pair) {
    return `${leading}${num} ${unitWord(num, pair)}${trailing}`;
  }

  return token;
}

const PROTECTED_REPEATED_TOKENS = new Set([
  'iii',
  'viii',
  'xiii',
  'xviii',
  'xxiii',
  'www',
  'ieee',
  'aaa',
  'bbb',
  'ccc',
  'sss',
  'zzz',
]);

// Common stretched exclamations / vocal sounds where 2+ repeated letters cause
// Kokoro / espeak-ng to spell them out letter-by-letter ("a, h, h, h, h").
const STRETCHED_INTERJECTIONS: Array<[RegExp, string]> = [
  [/^a+h+$/i, 'ah'],
  [/^h+a+$/i, 'ha'],
  [/^o+h+$/i, 'oh'],
  [/^u+h+$/i, 'uh'],
  [/^u+m+$/i, 'um'],
  [/^e+h+$/i, 'eh'],
  [/^h+m+$/i, 'hmm'],
  [/^s+h+$/i, 'shh'],
  [/^u+g+h+$/i, 'ugh'],
  [/^a+r+g+h+$/i, 'argh'],
  [/^g+r+$/i, 'grr'],
  [/^b+r+$/i, 'brr'],
  [/^o+w+$/i, 'ow'],
  [/^a+w+$/i, 'aw'],
  [/^e+w+$/i, 'ew'],
  [/^w+a+h+$/i, 'wah'],
  [/^g+a+h+$/i, 'gah'],
  [/^g+u+h+$/i, 'guh'],
  [/^k+y+a+h*$/i, 'kya'],
  [/^n+o+$/i, 'no'],
  [/^s+o+$/i, 'so'],
  [/^w+h+o+a+$/i, 'whoa'],
  [/^w+o+w+$/i, 'wow'],
  [/^h+e+y+$/i, 'hey'],
  [/^y+a+y+$/i, 'yay'],
  [/^y+e+a+h+$/i, 'yeah'],
  [/^y+e+s+$/i, 'yes'],
  [/^w+h+y+$/i, 'why'],
];

// Double-vowel/consonant stems that should collapse 3+ repeats down to 2 letters (e.g. "goooood" -> "good")
const DOUBLE_LETTER_WORDS = new Set([
  'good',
  'cool',
  'boom',
  'soon',
  'look',
  'room',
  'doom',
  'food',
  'mood',
  'fool',
  'pool',
  'tool',
  'too',
  'boo',
  'woo',
  'zoo',
  'oof',
  'oops',
  'see',
  'free',
  'tree',
  'sleep',
  'keep',
  'need',
  'feel',
  'deep',
  'sweet',
  'well',
  'hell',
  'kill',
  'still',
  'all',
  'really',
  'sorry',
  'happy',
  'funny',
  'boss',
  'miss',
  'kiss',
  'less',
  'off',
  'hmm',
  'shh',
  'grr',
  'brr',
]);

function preserveSentenceCase(original: string, normalizedLower: string): string {
  // Never output ALL-CAPS for stretched words, otherwise G2P spells them as acronyms ("A H H")
  const first = original[0];
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return normalizedLower[0].toUpperCase() + normalizedLower.slice(1);
  }
  return normalizedLower;
}

/**
 * Normalizes stretched vocalizations & shouts (e.g. "ahhhhhh!", "AHHHHH!", "haaaa",
 * "nooooo!", "waaaait!") into natural spoken forms so Kokoro reads them smoothly
 * instead of spelling them out letter-by-letter ("a, h, h, h, h").
 */
export function normalizeElongatedWord(token: string): string {
  const match = token.match(/^([^a-zA-Z]*)([a-zA-Z]+)([^a-zA-Z]*)$/);
  if (!match) return token;

  const [, leading, core, trailing] = match;
  // Collapse excessive exclamation/question marks for cleaner prosody ("!!!" -> "!")
  const cleanTrailing = trailing.replace(/!{2,}/g, '!').replace(/\?{2,}/g, '?');
  const lower = core.toLowerCase();

  if (PROTECTED_REPEATED_TOKENS.has(lower)) {
    return `${leading}${core}${cleanTrailing}`;
  }

  // Laughs like "haaaahaaa" or "HAHAHAAAA"
  if (/^(h+a+){2,}$/i.test(lower) && /([a-z])\1{1,}/i.test(lower)) {
    const haCount = Math.min(3, (lower.match(/h+a+/g) || []).length);
    const laugh = 'ha'.repeat(Math.max(2, haCount));
    return `${leading}${preserveSentenceCase(core, laugh)}${cleanTrailing}`;
  }

  // Known stretched interjections (length >= 3 with at least one repeated letter, e.g. "ahh", "AHHHH", "haaaa", "nooo")
  if (lower.length >= 3 && /([a-z])\1/i.test(lower)) {
    for (const [re, spoken] of STRETCHED_INTERJECTIONS) {
      if (re.test(lower)) {
        return `${leading}${preserveSentenceCase(core, spoken)}${cleanTrailing}`;
      }
    }
  }

  // General words with 3+ identical consecutive letters ("waaaait!", "STOOOOP!", "goooood", "ruuuun")
  if (/([a-z])\1{2,}/i.test(lower)) {
    const collapsedToTwo = lower.replace(/([a-z])\1{2,}/g, '$1$1');
    const collapsedToOne = lower.replace(/([a-z])\1{2,}/g, '$1');
    const chosen = DOUBLE_LETTER_WORDS.has(collapsedToTwo)
      ? collapsedToTwo
      : collapsedToOne;
    return `${leading}${preserveSentenceCase(core, chosen)}${cleanTrailing}`;
  }

  return `${leading}${core}${cleanTrailing}`;
}

/**
 * Strips decorative symbols (status window dividers like ===, ---, ***, ~~~,
 * box borders, vertical pipes, stray asterisks/underscores) while keeping
 * natural punctuation, currency ($4.50), abbreviations (#1, Tom & Jerry),
 * stat modifiers (+15, -5), and simple math (2 + 2 = 4).
 */
export function cleanTokenForSpeech(
  raw: string,
  prevRaw?: string,
  nextRaw?: string,
): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Pure symbol token (no letters or digits at all)
  if (!HAS_ALNUM_RE.test(trimmed)) {
    if (trimmed === '&') return '&';
    // Keep single math operators only when directly between numeric tokens ("2 + 2 = 4")
    if (
      /^[+\-=×÷<>]$/.test(trimmed) &&
      prevRaw &&
      nextRaw &&
      HAS_DIGIT_RE.test(prevRaw) &&
      HAS_DIGIT_RE.test(nextRaw)
    ) {
      return trimmed;
    }
    return '';
  }

  let s = trimmed
    // Strip Unicode borders, shapes, stars, dingbats, decorative brackets
    .replace(DECORATIVE_UNICODE_RE, '')
    // Strip decorative symbol runs (===, ~~~, ***, +++, backticks, carets, backslashes, ///, <<<, >>>)
    .replace(/={2,}/g, '')
    .replace(/\+{2,}/g, '')
    .replace(/~+/g, '')
    .replace(/\*+/g, '')
    .replace(/[`^\\]+/g, '')
    .replace(/\/{2,}/g, ' ')
    .replace(/<{2,}|>{2,}/g, '')
    // Repeated horizontal bars / ornamental dashes / bullets
    .replace(/[—–―]{2,}/g, ' ')
    .replace(/[•·・]{2,}/g, ' ')
    // Vertical pipes used in tables/status boxes
    .replace(/^\|+|\|+$/g, '')
    .replace(/\|+/g, ', ')
    // Underscores: strip decorative runs & edges, replace internal snake_case with space
    .replace(/_{2,}/g, ' ')
    .replace(/^_+|_+$/g, '')
    .replace(/(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}])/gu, ' ')
    // Repeated hyphens: strip at edges, treat internal "--" as soft pause/space
    .replace(/^-{2,}|-{2,}$/g, '')
    .replace(/-{2,}/g, ', ')
    // Hash symbols: keep "#1", strip decorative "###Title" or "#Status"
    .replace(/^#+(?!\d)/g, '')
    .replace(/#{2,}/g, '')
    // Collapse excessive dots ("him..........this" -> "him... this", "wait......." -> "wait...")
    .replace(/\.{4,}(?=[\p{L}\p{N}])/gu, '... ')
    .replace(/\.{4,}/g, '...')
    // Strip stray single leading/trailing decorative symbols (=, <, >, /)
    // while keeping signed numbers ("+15", "-5") and ranks ("S+", "100+")
    .replace(/^[=<>\/]+|[=<>\/]+$/g, '')
    .replace(/^\+(?!\d)/g, '')
    .replace(/^-(?!\d)/g, '')
    .replace(/-+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s || !HAS_ALNUM_RE.test(s)) return '';

  // Normalize stretched shouts ("ahhhhhh!", "haaaa") and compact units ("12m" -> "12 meters")
  return s
    .split(/\s+/)
    .map((part) => normalizeUnitToken(normalizeElongatedWord(part), prevRaw, nextRaw))
    .join(' ');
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
 * pronunciation rules and optional decorative-symbol filtering while preserving
 * punctuation, quotes, and possessives.
 */
export function prepareChunkForTts(
  chunk: TextChunk,
  rules: PronunciationRule[],
  options: PrepareTtsOptions = {},
): PreparedChunkTts {
  const ignoreSymbols = options.ignoreSymbols ?? true;
  const compiled = compileRules(rules);

  if (chunk.tokens.length === 0) {
    return {
      ttsText: '',
      expectedTokens: [],
      segments: [],
      hasReplacements: false,
      isSilent: true,
    };
  }

  if (compiled.length === 0 && !ignoreSymbols) {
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
      isSilent: chunk.ttsText.trim().length === 0,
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
      const originalText = chunk.tokens[i].text;
      const cleaned = ignoreSymbols
        ? cleanTokenForSpeech(
            originalText,
            i > 0 ? chunk.tokens[i - 1].text : undefined,
            i < chunk.tokens.length - 1 ? chunk.tokens[i + 1].text : undefined,
          )
        : originalText;

      if (cleaned !== originalText) {
        hasReplacements = true;
      }

      if (!cleaned) {
        segments.push({
          displayStart: i,
          displayEnd: i,
          expectedStart: -1,
          expectedEnd: -1,
        });
        i++;
        continue;
      }

      const splitParts = cleaned.split(/\s+/).filter(Boolean);
      const expectedStart = expectedTokens.length;
      for (const part of splitParts) {
        expectedTokens.push({
          globalIndex: expectedTokens.length,
          text: part,
          trailingSpace: ' ',
        });
      }
      const expectedEnd = expectedTokens.length - 1;
      segments.push({
        displayStart: i,
        displayEnd: i,
        expectedStart,
        expectedEnd,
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
      const rawCombined = `${prefix}${word}${suffix}`;
      const emitted = ignoreSymbols ? cleanTokenForSpeech(rawCombined) || word : rawCombined;
      for (const part of emitted.split(/\s+/).filter(Boolean)) {
        expectedTokens.push({
          globalIndex: expectedTokens.length,
          text: part,
          trailingSpace: ' ',
        });
      }
    });
    const expectedEnd = expectedTokens.length - 1;

    segments.push({
      displayStart: i,
      displayEnd: i + spanLen - 1,
      expectedStart: expectedEnd >= expectedStart ? expectedStart : -1,
      expectedEnd: expectedEnd >= expectedStart ? expectedEnd : -1,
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
    isSilent: ttsText.length === 0,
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
  if (prepared.isSilent || prepared.expectedTokens.length === 0) {
    return chunk.tokens.map((t) => ({
      globalIndex: t.globalIndex,
      start: 0,
      end: 0,
    }));
  }

  if (!prepared.hasReplacements) {
    return timingSource === 'kokoro' && rawTimestamps.length > 0
      ? alignChunkTimings(chunk.tokens, rawTimestamps, fallbackDurationSeconds)
      : estimateTimingsFromDuration(chunk.tokens, fallbackDurationSeconds);
  }

  const expectedAligned =
    timingSource === 'kokoro' && rawTimestamps.length > 0
      ? alignChunkTimings(prepared.expectedTokens, rawTimestamps, fallbackDurationSeconds)
      : estimateTimingsFromDuration(prepared.expectedTokens, fallbackDurationSeconds);

  const projected: Array<AlignedWordTiming | undefined> = new Array(chunk.tokens.length);

  for (const seg of prepared.segments) {
    if (seg.expectedStart < 0 || seg.expectedEnd < 0) {
      // Skipped decorative symbol token — filled monotonically below
      continue;
    }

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

  // Fill skipped decorative symbol tokens monotonically from neighboring spoken timings
  const firstAssigned = projected.find((t): t is AlignedWordTiming => Boolean(t));
  let lastEnd = 0;
  return chunk.tokens.map((token, idx) => {
    const existing = projected[idx];
    if (existing) {
      lastEnd = existing.end;
      return existing;
    }
    const anchor = idx === 0 && firstAssigned ? firstAssigned.start : lastEnd;
    return {
      globalIndex: token.globalIndex,
      start: lastEnd,
      end: Math.max(lastEnd, anchor),
    };
  });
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
