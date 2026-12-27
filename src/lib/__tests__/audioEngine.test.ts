import { describe, expect, it } from 'vitest';
import type { TextChunk } from '../../../shared/types';
import { computeContiguousBufferedEndWord } from '../audioEngine';

function makeChunk(id: number, startWordIndex: number, endWordIndex: number, ttsText = 'Sample text.'): TextChunk {
  return {
    id,
    blockIndex: 0,
    ttsText,
    startWordIndex,
    endWordIndex,
    pauseAfterMs: 0,
    tokens: [],
  };
}

describe('computeContiguousBufferedEndWord', () => {
  const chunks: TextChunk[] = [
    makeChunk(0, 0, 9),
    makeChunk(1, 10, 19),
    makeChunk(2, 20, 22, '==='), // silent divider
    makeChunk(3, 23, 34),
    makeChunk(4, 35, 49),
    makeChunk(5, 50, 64),
  ];

  it('returns null when the active chunk is not yet buffered', () => {
    const cached = new Set<number>([1, 3]);
    expect(
      computeContiguousBufferedEndWord(
        chunks,
        0,
        (c) => cached.has(c.id),
        (c) => c.id === 2,
      ),
    ).toBeNull();
  });

  it('extends contiguously across cached chunks and silent dividers, stopping at the first gap', () => {
    // Chunks 0, 1, 3 are buffered (2 is silent); 4 is missing; 5 is cached but disconnected
    const cached = new Set<number>([0, 1, 3, 5]);
    expect(
      computeContiguousBufferedEndWord(
        chunks,
        0,
        (c) => cached.has(c.id),
        (c) => c.id === 2,
      ),
    ).toBe(34);
  });

  it('computes runway starting from a mid-chapter jump even if earlier chunks are uncached', () => {
    const cached = new Set<number>([3, 4]);
    expect(
      computeContiguousBufferedEndWord(
        chunks,
        3,
        (c) => cached.has(c.id),
        (c) => c.id === 2,
      ),
    ).toBe(49);
  });

  it('does not count leading silent chunks as buffered before the first cached spoken chunk', () => {
    const cached = new Set<number>();
    expect(
      computeContiguousBufferedEndWord(
        chunks,
        2,
        (c) => cached.has(c.id),
        (c) => c.id === 2,
      ),
    ).toBeNull();
  });

  it('reaches the final word when every remaining chunk is buffered', () => {
    const cached = new Set<number>([0, 1, 3, 4, 5]);
    expect(
      computeContiguousBufferedEndWord(
        chunks,
        0,
        (c) => cached.has(c.id),
        (c) => c.id === 2,
      ),
    ).toBe(64);
  });

  it('handles empty chunks and out-of-range indices safely', () => {
    expect(
      computeContiguousBufferedEndWord([], 0, () => true, () => false),
    ).toBeNull();
    expect(
      computeContiguousBufferedEndWord(chunks, -1, () => true, () => false),
    ).toBeNull();
    expect(
      computeContiguousBufferedEndWord(chunks, 99, () => true, () => false),
    ).toBeNull();
  });
});
