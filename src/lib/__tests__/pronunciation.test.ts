import { describe, expect, it } from 'vitest';
import type { KokoroWordTimestamp, PronunciationRule } from '../../../shared/types';
import { createDocumentFromPaste } from '../parseDocument';
import {
  alignPreparedChunkTimings,
  applyDisplayRulesToChapter,
  prepareChunkForTts,
} from '../pronunciation';

describe('pronunciation rules & alignment projection', () => {
  it('swaps flipped multi-word names like "Kai Yang" -> "Yang Kai" and aligns highlights cleanly', () => {
    const doc = createDocumentFromPaste(
      'A new day begins, and Kai Yang woke up.',
    );
    const chunk = doc.chapters[0].chunks[0];
    const rules: PronunciationRule[] = [
      { id: '1', from: 'Kai Yang', to: 'Yang Kai', enabled: true },
    ];

    const prepared = prepareChunkForTts(chunk, rules);
    expect(prepared.ttsText).toBe('A new day begins, and Yang Kai woke up.');

    // Kokoro speaks "Yang Kai" instead of "Kai Yang"
    const kokoroTimestamps: KokoroWordTimestamp[] = [
      { word: 'A', start: 0.0, end: 0.1 },
      { word: 'new', start: 0.1, end: 0.3 },
      { word: 'day', start: 0.3, end: 0.5 },
      { word: 'begins', start: 0.5, end: 0.9 },
      { word: 'and', start: 0.9, end: 1.1 },
      { word: 'Yang', start: 1.1, end: 1.45 },
      { word: 'Kai', start: 1.45, end: 1.8 },
      { word: 'woke', start: 1.8, end: 2.1 },
      { word: 'up', start: 2.1, end: 2.35 },
    ];

    const aligned = alignPreparedChunkTimings(
      chunk,
      prepared,
      kokoroTimestamps,
      'kokoro',
      2.4,
    );

    // Original display tokens: 5="Kai", 6="Yang", 7="woke"
    expect(aligned[5]).toEqual({ globalIndex: 5, start: 1.1, end: 1.45 });
    expect(aligned[6]).toEqual({ globalIndex: 6, start: 1.45, end: 1.8 });
    expect(aligned[7]).toEqual({ globalIndex: 7, start: 1.8, end: 2.1 });
  });

  it('preserves possessives and quotes and never corrupts partial word matches', () => {
    const doc = createDocumentFromPaste(
      '"Kai Yang\'s quick Qi surged," he said.',
    );
    const chunk = doc.chapters[0].chunks[0];
    const rules: PronunciationRule[] = [
      { id: '1', from: 'Kai Yang', to: 'Yang Kai', enabled: true },
      { id: '2', from: 'Qi', to: 'Chee', enabled: true },
    ];

    const prepared = prepareChunkForTts(chunk, rules);
    expect(prepared.ttsText).toBe('"Yang Kai\'s quick Chee surged," he said.');
  });

  it('maps 1 display word expanded to multiple phonetic words cleanly back onto 1 word span', () => {
    const doc = createDocumentFromPaste('Hail Aetherion now.');
    const chunk = doc.chapters[0].chunks[0];
    const rules: PronunciationRule[] = [
      { id: '1', from: 'Aetherion', to: 'Eh theer ee on', enabled: true },
    ];

    const prepared = prepareChunkForTts(chunk, rules);
    expect(prepared.ttsText).toBe('Hail Eh theer ee on now.');

    const kokoroTimestamps: KokoroWordTimestamp[] = [
      { word: 'Hail', start: 0.0, end: 0.3 },
      { word: 'Eh', start: 0.3, end: 0.45 },
      { word: 'theer', start: 0.45, end: 0.7 },
      { word: 'ee', start: 0.7, end: 0.85 },
      { word: 'on', start: 0.85, end: 1.1 },
      { word: 'now', start: 1.1, end: 1.4 },
    ];

    const aligned = alignPreparedChunkTimings(
      chunk,
      prepared,
      kokoroTimestamps,
      'kokoro',
      1.4,
    );

    expect(aligned[0]).toEqual({ globalIndex: 0, start: 0.0, end: 0.3 });
    expect(aligned[1]).toEqual({ globalIndex: 1, start: 0.3, end: 1.1 });
    expect(aligned[2]).toEqual({ globalIndex: 2, start: 1.1, end: 1.4 });
  });

  it('replaces on-screen chapter text non-destructively only when replaceDisplay is true', () => {
    const doc = createDocumentFromPaste('Kai Yang gathered his Qi.');
    const original = doc.chapters[0];

    const audioOnlyRules: PronunciationRule[] = [
      { id: '1', from: 'Qi', to: 'Chee', replaceDisplay: false, enabled: true },
    ];
    expect(applyDisplayRulesToChapter(original, audioOnlyRules, false)).toBe(original);

    const displayRules: PronunciationRule[] = [
      { id: '1', from: 'Kai Yang', to: 'Yang Kai', replaceDisplay: true, enabled: true },
      { id: '2', from: 'Qi', to: 'Chee', replaceDisplay: false, enabled: true },
    ];
    const transformed = applyDisplayRulesToChapter(original, displayRules, false);
    expect(transformed.chunks[0].ttsText).toBe('Yang Kai gathered his Qi.');
    expect(original.rawText).toBe('Kai Yang gathered his Qi.');
  });

  it('ignores status window dividers and decorative symbols while keeping highlights aligned', () => {
    const doc = createDocumentFromPaste(
      '================\n\n======== STATUS WINDOW ========\n\n| HP: 100/100 | STR: +15 | Rank: S+ |\n\n【System】 *Fireball* unlocked~~~',
    );
    const chunks = doc.chapters[0].chunks;

    // 1. Pure divider chunk is marked silent (never sent to Kokoro)
    const divider = prepareChunkForTts(chunks[0], []);
    expect(divider.isSilent).toBe(true);
    expect(divider.ttsText).toBe('');

    // 2. Mixed divider + words speaks only the words and projects highlights onto all 4 display tokens
    const header = prepareChunkForTts(chunks[1], []);
    expect(header.isSilent).toBe(false);
    expect(header.ttsText).toBe('STATUS WINDOW');

    const headerTimings = alignPreparedChunkTimings(
      chunks[1],
      header,
      [
        { word: 'STATUS', start: 0.1, end: 0.5 },
        { word: 'WINDOW', start: 0.5, end: 0.9 },
      ],
      'kokoro',
      0.9,
    );
    expect(headerTimings).toHaveLength(chunks[1].tokens.length);
    expect(headerTimings[1].start).toBe(0.1);
    expect(headerTimings[2].end).toBe(0.9);
    expect(headerTimings[3].start).toBeGreaterThanOrEqual(headerTimings[2].end);

    // 3. Pipe-separated stats keep +15, 100/100, and S+ while dropping pipes
    const stats = prepareChunkForTts(chunks[2], []);
    expect(stats.ttsText).toBe('HP: 100/100 STR: +15 Rank: S+');

    // 4. Ornamental brackets, asterisks, and trailing tildes stripped cleanly
    const notif = prepareChunkForTts(chunks[3], []);
    expect(notif.ttsText).toBe('System Fireball unlocked');
  });

  it('preserves real math, currency, #1, &, and collapses excessive dots while honoring ignoreSymbols=false', () => {
    const doc = createDocumentFromPaste(
      'Bring $4.50 for #1 (Tom & Jerry) since 2 + 2 = 4 and him..........this!',
    );
    const chunk = doc.chapters[0].chunks[0];

    const cleaned = prepareChunkForTts(chunk, [], { ignoreSymbols: true });
    expect(cleaned.ttsText).toBe(
      'Bring $4.50 for #1 (Tom & Jerry) since 2 + 2 = 4 and him... this!',
    );

    const rawDoc = createDocumentFromPaste('======== STATUS ========');
    const rawChunk = rawDoc.chapters[0].chunks[0];
    const untouched = prepareChunkForTts(rawChunk, [], { ignoreSymbols: false });
    expect(untouched.ttsText).toBe('======== STATUS ========');
  });

  it('normalizes stretched sounds and shouts without breaking ranks, Roman numerals, or normal words', () => {
    const doc = createDocumentFromPaste(
      '"AHHHHH!" "ahhhhhh!" "Ahhhh!" haaaa NOOOOO!!! waaaait goooood stoooop hmmmm shhhhh',
    );
    const prepared = prepareChunkForTts(doc.chapters[0].chunks[0], []);
    expect(prepared.ttsText).toBe(
      '"Ah!" "ah!" "Ah!" ha No! wait good stop hmm shh',
    );

    const safeDoc = createDocumentFromPaste(
      'King Henry III reached SSS rank and did not stoop to good sleep.',
    );
    const safePrepared = prepareChunkForTts(safeDoc.chapters[0].chunks[0], []);
    expect(safePrepared.ttsText).toBe(
      'King Henry III reached SSS rank and did not stoop to good sleep.',
    );
  });

  it('normalizes lowercase metric/time units without breaking currency, uppercase millions, or decades', () => {
    const distanceDoc = createDocumentFromPaste(
      'He jumped 12m over a 1m wall, ran 5km at 10m/s, and lifted 70kg.',
    );
    const distChunk = distanceDoc.chapters[0].chunks[0];
    const distPrepared = prepareChunkForTts(distChunk, []);
    expect(distPrepared.ttsText).toBe(
      'He jumped 12 meters over a 1 meter wall, ran 5 kilometers at 10 meters per second, and lifted 70 kilograms.',
    );

    // Highlight projection maps "12 meters" cleanly back onto the single "12m" display token
    const aligned = alignPreparedChunkTimings(
      distChunk,
      distPrepared,
      [
        { word: 'He', start: 0.0, end: 0.1 },
        { word: 'jumped', start: 0.1, end: 0.3 },
        { word: '12', start: 0.3, end: 0.5 },
        { word: 'meters', start: 0.5, end: 0.8 },
        { word: 'over', start: 0.8, end: 1.0 },
        { word: 'a', start: 1.0, end: 1.1 },
        { word: '1', start: 1.1, end: 1.2 },
        { word: 'meter', start: 1.2, end: 1.4 },
        { word: 'wall', start: 1.4, end: 1.7 },
        { word: 'ran', start: 1.7, end: 1.9 },
        { word: '5', start: 1.9, end: 2.0 },
        { word: 'kilometers', start: 2.0, end: 2.4 },
        { word: 'at', start: 2.4, end: 2.5 },
        { word: '10', start: 2.5, end: 2.7 },
        { word: 'meters', start: 2.7, end: 2.9 },
        { word: 'per', start: 2.9, end: 3.0 },
        { word: 'second', start: 3.0, end: 3.3 },
        { word: 'and', start: 3.3, end: 3.4 },
        { word: 'lifted', start: 3.4, end: 3.7 },
        { word: '70', start: 3.7, end: 3.9 },
        { word: 'kilograms', start: 3.9, end: 4.3 },
      ],
      'kokoro',
      4.3,
    );
    // Token 2 is "12m", token 3 is "over"
    expect(aligned[2]).toEqual({ globalIndex: 2, start: 0.3, end: 0.8 });
    expect(aligned[3]).toEqual({ globalIndex: 3, start: 0.8, end: 1.0 });

    const timeDoc = createDocumentFromPaste(
      'It ended 10m ago after 2h 15m and 5m 30s (or 1h20m).',
    );
    expect(prepareChunkForTts(timeDoc.chapters[0].chunks[0], []).ttsText).toBe(
      'It ended 10 minutes ago after 2 hours 15 minutes and 5 minutes 30 seconds (or 1 hour 20 minutes).',
    );

    const safeUnitsDoc = createDocumentFromPaste(
      'She paid $12m and earned 15M views in the 1990s with a 2H sword and 5G.',
    );
    expect(prepareChunkForTts(safeUnitsDoc.chapters[0].chunks[0], []).ttsText).toBe(
      'She paid $12m and earned 15M views in the 1990s with a 2H sword and 5G.',
    );
  });
});
