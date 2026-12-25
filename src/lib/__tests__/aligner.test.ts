import { describe, expect, it } from 'vitest';
import { alignChunkTimings, estimateTimingsFromDuration } from '../aligner';
import type { DisplayToken, KokoroWordTimestamp } from '../../../shared/types';

function makeTokens(words: string[]): DisplayToken[] {
  return words.map((text, idx) => ({
    globalIndex: idx,
    text,
    trailingSpace: idx === words.length - 1 ? '' : ' ',
  }));
}

describe('alignChunkTimings', () => {
  it('aligns standard quoted dialogue and punctuation cleanly', () => {
    const tokens = makeTokens(['"Ah,', "I'm", 'ready."']);
    const spoken: KokoroWordTimestamp[] = [
      { word: 'Ah', start: 0.05, end: 0.25 },
      { word: "I'm", start: 0.3, end: 0.55 },
      { word: 'ready', start: 0.55, end: 0.95 },
    ];

    const aligned = alignChunkTimings(tokens, spoken);
    expect(aligned).toEqual([
      { globalIndex: 0, start: 0.05, end: 0.25 },
      { globalIndex: 1, start: 0.3, end: 0.55 },
      { globalIndex: 2, start: 0.55, end: 0.95 },
    ]);
  });

  it('merges hyphenated compounds like "jet-black" without desyncing subsequent words', () => {
    const tokens = makeTokens(['Two', 'jet-black', 'ravens', 'flew.']);
    const spoken: KokoroWordTimestamp[] = [
      { word: 'Two', start: 0.0, end: 0.2 },
      { word: 'jet', start: 0.2, end: 0.4 },
      { word: 'black', start: 0.4, end: 0.65 },
      { word: 'ravens', start: 0.65, end: 1.0 },
      { word: 'flew', start: 1.0, end: 1.3 },
    ];

    const aligned = alignChunkTimings(tokens, spoken);
    expect(aligned[1]).toEqual({ globalIndex: 1, start: 0.2, end: 0.65 });
    expect(aligned[2]).toEqual({ globalIndex: 2, start: 0.65, end: 1.0 });
    expect(aligned[3]).toEqual({ globalIndex: 3, start: 1.0, end: 1.3 });
  });

  it('aligns normalized numbers and currency ("Chapter 1:", "$4.50") without drift', () => {
    const tokens = makeTokens(['Chapter', '1:', 'Bring', '$4.50', 'now.']);
    const spoken: KokoroWordTimestamp[] = [
      { word: 'Chapter', start: 0.0, end: 0.3 },
      { word: 'one', start: 0.3, end: 0.5 },
      { word: 'Bring', start: 0.6, end: 0.85 },
      { word: 'four', start: 0.85, end: 1.05 },
      { word: 'dollars', start: 1.05, end: 1.35 },
      { word: 'and', start: 1.35, end: 1.45 },
      { word: 'fifty', start: 1.45, end: 1.75 },
      { word: 'cents', start: 1.75, end: 2.0 },
      { word: 'now', start: 2.0, end: 2.3 },
    ];

    const aligned = alignChunkTimings(tokens, spoken);
    expect(aligned[1]).toEqual({ globalIndex: 1, start: 0.3, end: 0.5 });
    expect(aligned[2]).toEqual({ globalIndex: 2, start: 0.6, end: 0.85 });
    expect(aligned[3]).toEqual({ globalIndex: 3, start: 0.85, end: 2.0 });
    expect(aligned[4]).toEqual({ globalIndex: 4, start: 2.0, end: 2.3 });
  });

  it('interpolates pure punctuation tokens cleanly and stays monotonic', () => {
    const tokens = makeTokens(['Wait', '—', 'stop!']);
    const spoken: KokoroWordTimestamp[] = [
      { word: 'Wait', start: 0.0, end: 0.4 },
      { word: 'stop', start: 0.7, end: 1.1 },
    ];

    const aligned = alignChunkTimings(tokens, spoken);
    expect(aligned[0]).toEqual({ globalIndex: 0, start: 0.0, end: 0.4 });
    expect(aligned[1]).toEqual({ globalIndex: 1, start: 0.4, end: 0.7 });
    expect(aligned[2]).toEqual({ globalIndex: 2, start: 0.7, end: 1.1 });
  });

  it('falls back smoothly to duration-based estimation when timestamps are empty', () => {
    const tokens = makeTokens(['Short', 'extraordinary', 'end.']);
    const estimated = estimateTimingsFromDuration(tokens, 3.0);
    expect(estimated).toHaveLength(3);
    expect(estimated[0].start).toBe(0);
    expect(estimated[2].end).toBeCloseTo(3.0, 5);
    expect(estimated[1].end - estimated[1].start).toBeGreaterThan(
      estimated[0].end - estimated[0].start,
    );
  });
});
