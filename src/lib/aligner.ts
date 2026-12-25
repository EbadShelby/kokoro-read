import type {
  AlignedWordTiming,
  DisplayToken,
  KokoroWordTimestamp,
} from '../../shared/types';

const NUMBER_WORDS: Record<string, string[]> = {
  '0': ['zero', 'oh'],
  '1': ['one', 'first'],
  '2': ['two', 'second'],
  '3': ['three', 'third'],
  '4': ['four', 'fourth'],
  '5': ['five', 'fifth'],
  '6': ['six', 'sixth'],
  '7': ['seven', 'seventh'],
  '8': ['eight', 'eighth'],
  '9': ['nine', 'ninth'],
  '10': ['ten', 'tenth'],
  '11': ['eleven', 'eleventh'],
  '12': ['twelve', 'twelfth'],
  '13': ['thirteen'],
  '14': ['fourteen'],
  '15': ['fifteen'],
  '16': ['sixteen'],
  '17': ['seventeen'],
  '18': ['eighteen'],
  '19': ['nineteen'],
  '20': ['twenty'],
  '30': ['thirty'],
  '40': ['forty'],
  '50': ['fifty'],
  '60': ['sixty'],
  '70': ['seventy'],
  '80': ['eighty'],
  '90': ['ninety'],
  '100': ['hundred', 'one'],
  '1000': ['thousand', 'one'],
};

const SYMBOL_WORDS: Record<string, string[]> = {
  '$': ['dollar', 'dollars'],
  '€': ['euro', 'euros'],
  '£': ['pound', 'pounds'],
  '%': ['percent'],
  '&': ['and'],
  '+': ['plus'],
  '@': ['at'],
};

function normalizeCore(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
}

function stripNonAlnum(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function splitCompoundParts(raw: string): string[] {
  const core = normalizeCore(raw);
  if (!core) return [];
  // Split on hyphens, dashes, slashes ("jet-black", "and/or")
  return core
    .split(/[-—–/]+/)
    .map((p) => normalizeCore(p))
    .filter(Boolean);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function pairScore(displayRaw: string, spokenRaw: string): number {
  const dCore = normalizeCore(displayRaw);
  const sCore = normalizeCore(spokenRaw);

  if (!dCore || !sCore) return -2.0;
  if (dCore === sCore) return 4.0;

  const dPlain = stripNonAlnum(displayRaw);
  const sPlain = stripNonAlnum(spokenRaw);
  if (dPlain && dPlain === sPlain) return 3.6;

  // Check digit-to-word match ("1" -> "one", "1st" -> "first")
  const digitsMatch = dCore.match(/^\d+/);
  if (digitsMatch) {
    const hints = NUMBER_WORDS[digitsMatch[0]];
    if (hints?.includes(sPlain)) return 3.2;
  }

  // Check symbol match ("&" -> "and", "%" -> "percent")
  for (const [sym, words] of Object.entries(SYMBOL_WORDS)) {
    if (displayRaw.includes(sym) && words.includes(sPlain)) return 3.0;
  }

  // Contraction or stem prefix match ("I'm" vs "im", "mr." vs "mister")
  if (
    (dPlain === 'mr' && sPlain === 'mister') ||
    (dPlain === 'mrs' && sPlain === 'missus') ||
    (dPlain === 'dr' && sPlain === 'doctor') ||
    (dPlain === 'st' && (sPlain === 'saint' || sPlain === 'street'))
  ) {
    return 3.2;
  }

  const maxLen = Math.max(dPlain.length, sPlain.length);
  if (maxLen === 0) return -2.0;

  const dist = levenshtein(dPlain, sPlain);
  const sim = 1 - dist / maxLen;
  if (sim >= 0.75) return 2.4 * sim;
  if (sim >= 0.5) return 1.0 * sim;
  return -1.4;
}

function canExpandDisplayToken(displayRaw: string): boolean {
  return /[-—–/$€£%&+0-9'’.]/.test(displayRaw);
}

function multiMatchScore(displayRaw: string, spokenSlice: string[]): number {
  const parts = splitCompoundParts(displayRaw);

  // Exact compound match: "jet-black" <-> ["jet", "black"]
  if (parts.length > 1 && parts.length === spokenSlice.length) {
    let sum = 0;
    for (let k = 0; k < parts.length; k++) {
      sum += pairScore(parts[k], spokenSlice[k]);
    }
    return sum / parts.length + 0.5;
  }

  // Contraction expansion: "I'm" -> ["I", "am"], "He'd" -> ["He", "d"], "don't" -> ["do", "not"]
  const joinedSpoken = spokenSlice.map(stripNonAlnum).join('');
  const dPlain = stripNonAlnum(displayRaw);
  if (dPlain && joinedSpoken === dPlain) {
    return 3.8;
  }

  // Numeric/currency/symbol expansion: "$4.50" -> ["four", "dollars", "and", "fifty", "cents"]
  if (/[0-9$€£%&+]/.test(displayRaw)) {
    const numberish = new Set([
      'zero',
      'oh',
      'one',
      'two',
      'three',
      'four',
      'five',
      'six',
      'seven',
      'eight',
      'nine',
      'ten',
      'eleven',
      'twelve',
      'thirteen',
      'fourteen',
      'fifteen',
      'sixteen',
      'seventeen',
      'eighteen',
      'nineteen',
      'twenty',
      'thirty',
      'forty',
      'fifty',
      'sixty',
      'seventy',
      'eighty',
      'ninety',
      'hundred',
      'thousand',
      'million',
      'billion',
      'point',
      'and',
      'dollar',
      'dollars',
      'cent',
      'cents',
      'euro',
      'euros',
      'pound',
      'pounds',
      'percent',
      'first',
      'second',
      'third',
      'fourth',
      'fifth',
      'sixth',
      'seventh',
      'eighth',
      'ninth',
      'tenth',
    ]);
    let hits = 0;
    for (const s of spokenSlice) {
      if (numberish.has(stripNonAlnum(s))) hits++;
    }
    if (hits === spokenSlice.length) {
      return 3.1;
    }
    if (hits >= Math.ceil(spokenSlice.length * 0.6)) {
      return 1.8;
    }
  }

  return -2.5;
}

/**
 * Fallback proportional timing estimator when native timestamps are unavailable.
 */
export function estimateTimingsFromDuration(
  tokens: DisplayToken[],
  durationSeconds: number,
): AlignedWordTiming[] {
  if (tokens.length === 0) return [];
  const safeDuration = Math.max(0.1, durationSeconds);

  const weights = tokens.map((t) => {
    const base = Math.max(1.5, stripNonAlnum(t.text).length);
    const hasPausePunct = /[,;:—–]$/.test(t.text) ? 2.2 : 0;
    const hasEndPunct = /[.!?]["'”’)\]]*$/.test(t.text) ? 4.0 : 0;
    return base + hasPausePunct + hasEndPunct;
  });

  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || tokens.length;
  let cursor = 0;

  return tokens.map((token, idx) => {
    const slice = (weights[idx] / totalWeight) * safeDuration;
    const start = cursor;
    const end = idx === tokens.length - 1 ? safeDuration : cursor + slice;
    cursor = end;
    return {
      globalIndex: token.globalIndex,
      start,
      end,
    };
  });
}

/**
 * Globally optimal per-chunk monotonic sequence aligner mapping Kokoro's spoken
 * word timestamps back onto the original formatted display tokens.
 */
export function alignChunkTimings(
  tokens: DisplayToken[],
  rawTimestamps: KokoroWordTimestamp[],
  fallbackDurationSeconds = 0,
): AlignedWordTiming[] {
  if (tokens.length === 0) return [];

  // Filter out pure punctuation/empty markers Kokoro may emit
  const spoken = rawTimestamps.filter((ts) => normalizeCore(ts.word).length > 0);

  if (spoken.length === 0) {
    const lastEnd =
      rawTimestamps.length > 0
        ? rawTimestamps[rawTimestamps.length - 1].end
        : fallbackDurationSeconds || tokens.length * 0.35;
    return estimateTimingsFromDuration(tokens, lastEnd);
  }

  const D = tokens.length;
  const S = spoken.length;
  const NEG_INF = -1e9;

  // dp[i][j] = best alignment score for display[0..i-1] and spoken[0..j-1]
  const dp: number[][] = Array.from({ length: D + 1 }, () =>
    new Array<number>(S + 1).fill(NEG_INF),
  );
  // Backpointers: { pi, pj, matched }
  type BackPtr = { pi: number; pj: number; matched: boolean } | null;
  const back: BackPtr[][] = Array.from({ length: D + 1 }, () =>
    new Array<BackPtr>(S + 1).fill(null),
  );

  dp[0][0] = 0;

  const SKIP_SPOKEN_PENALTY = -0.9;
  const MAX_EXPANSION = 6;

  for (let i = 0; i <= D; i++) {
    for (let j = 0; j <= S; j++) {
      const cur = dp[i][j];
      if (cur <= NEG_INF / 2) continue;

      // 1. Skip display token i (punctuation/unspoken token)
      if (i < D) {
        const isPurePunct = normalizeCore(tokens[i].text).length === 0;
        const penalty = isPurePunct ? -0.05 : -1.35;
        if (cur + penalty > dp[i + 1][j]) {
          dp[i + 1][j] = cur + penalty;
          back[i + 1][j] = { pi: i, pj: j, matched: false };
        }
      }

      // 2. Skip spoken token j
      if (j < S) {
        if (cur + SKIP_SPOKEN_PENALTY > dp[i][j + 1]) {
          dp[i][j + 1] = cur + SKIP_SPOKEN_PENALTY;
          back[i][j + 1] = { pi: i, pj: j, matched: false };
        }
      }

      // 3. 1-to-1 match display[i] <-> spoken[j]
      if (i < D && j < S) {
        const score = pairScore(tokens[i].text, spoken[j].word);
        if (cur + score > dp[i + 1][j + 1]) {
          dp[i + 1][j + 1] = cur + score;
          back[i + 1][j + 1] = { pi: i, pj: j, matched: true };
        }

        // 4. 1-to-K expansion display[i] <-> spoken[j..j+k-1]
        if (canExpandDisplayToken(tokens[i].text)) {
          const maxK = Math.min(MAX_EXPANSION, S - j);
          for (let k = 2; k <= maxK; k++) {
            const slice = spoken.slice(j, j + k).map((s) => s.word);
            const mScore = multiMatchScore(tokens[i].text, slice);
            if (mScore > 0 && cur + mScore > dp[i + 1][j + k]) {
              dp[i + 1][j + k] = cur + mScore;
              back[i + 1][j + k] = { pi: i, pj: j, matched: true };
            }
          }
        }
      }
    }
  }

  // Reconstruct matched intervals per display token
  const anchored: Array<{ start: number; end: number } | null> = new Array(D).fill(null);
  let ci = D;
  let cj = S;

  while (ci > 0 || cj > 0) {
    const ptr = back[ci][cj];
    if (!ptr) break;
    if (ptr.matched && ptr.pi === ci - 1 && ptr.pj < cj) {
      const firstSpoken = spoken[ptr.pj];
      const lastSpoken = spoken[cj - 1];
      anchored[ptr.pi] = {
        start: firstSpoken.start,
        end: Math.max(firstSpoken.start, lastSpoken.end),
      };
    }
    ci = ptr.pi;
    cj = ptr.pj;
  }

  // Fill any unanchored display tokens via smooth proportional interpolation
  const chunkEndTime = Math.max(
    fallbackDurationSeconds,
    spoken[spoken.length - 1]?.end ?? 0,
  );

  const result: AlignedWordTiming[] = new Array(D);
  let idx = 0;
  while (idx < D) {
    if (anchored[idx]) {
      result[idx] = {
        globalIndex: tokens[idx].globalIndex,
        start: anchored[idx]!.start,
        end: anchored[idx]!.end,
      };
      idx++;
      continue;
    }

    // Find contiguous run of unanchored display tokens [runStart .. runEnd]
    const runStart = idx;
    while (idx < D && !anchored[idx]) idx++;
    const runEnd = idx - 1;

    const prevEnd = runStart > 0 ? result[runStart - 1].end : 0;
    const nextStart =
      idx < D ? Math.max(prevEnd, anchored[idx]!.start) : Math.max(prevEnd, chunkEndTime);

    const spanDuration = Math.max(0, nextStart - prevEnd);
    const runCount = runEnd - runStart + 1;
    const weights = [];
    let totalW = 0;
    for (let k = runStart; k <= runEnd; k++) {
      const w = Math.max(1, tokens[k].text.length);
      weights.push(w);
      totalW += w;
    }

    let cursor = prevEnd;
    for (let k = 0; k < runCount; k++) {
      const wFrac = totalW > 0 ? weights[k] / totalW : 1 / runCount;
      const start = cursor;
      const end = k === runCount - 1 ? nextStart : cursor + spanDuration * wFrac;
      cursor = end;
      result[runStart + k] = {
        globalIndex: tokens[runStart + k].globalIndex,
        start,
        end,
      };
    }
  }

  // Guarantee monotonicity across the entire chunk
  for (let i = 0; i < result.length; i++) {
    if (i > 0 && result[i].start < result[i - 1].start) {
      result[i].start = result[i - 1].start;
    }
    if (result[i].end < result[i].start) {
      result[i].end = result[i].start;
    }
  }

  return result;
}
