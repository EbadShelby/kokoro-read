import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SavedDocument } from '../../shared/types.js';
import { LocalSyncStore } from '../store.js';

function makeDoc(id: string, title: string, contentHash = 'hash-1'): SavedDocument {
  return {
    id,
    title,
    sourceType: 'epub',
    contentHash,
    createdAt: 1000,
    updatedAt: 1000,
    currentChapterIndex: 0,
    currentWordIndex: 0,
    chapters: [
      {
        id: 'ch-0',
        title: 'Chapter 1',
        rawText: 'Hello world.',
        blocks: [],
        chunks: [],
        totalWords: 100,
      },
      {
        id: 'ch-1',
        title: 'Chapter 2',
        rawText: 'Second chapter.',
        blocks: [],
        chunks: [],
        totalWords: 200,
      },
    ],
  };
}

describe('LocalSyncStore', () => {
  let tmpDir: string;
  let store: LocalSyncStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kokoro-sync-test-'));
    store = new LocalSyncStore(tmpDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('persists documents, progress, bookmarks, and deduplicates by contentHash', async () => {
    await store.upsertDocument(makeDoc('doc-a', 'Novel One', 'same-hash'));
    await store.updateProgress('doc-a', 1, 45, 2000);
    await store.updateBookmarks(
      'doc-a',
      [
        {
          id: 'bm-1',
          chapterIndex: 1,
          chapterTitle: 'Chapter 2',
          wordIndex: 45,
          snippet: 'Second chapter.',
          createdAt: 2100,
        },
      ],
      2100,
    );

    const fetched = await store.getDocument('doc-a');
    expect(fetched).not.toBeNull();
    expect(fetched?.currentChapterIndex).toBe(1);
    expect(fetched?.currentWordIndex).toBe(45);
    expect(fetched?.bookmarks).toHaveLength(1);

    // Re-uploading identical content under a new ID replaces the old duplicate cleanly
    await store.upsertDocument(makeDoc('doc-b', 'Novel One', 'same-hash'));
    const state = await store.getState();
    expect(state.documents.map((d) => d.id)).toEqual(['doc-b']);
    expect(state.deletedIds['doc-a']).toBeTypeOf('number');
  });

  it('records tombstones on delete and rejects unsafe path traversal IDs', async () => {
    await store.upsertDocument(makeDoc('doc-del', 'Delete Me', 'h-del'));
    expect(await store.deleteDocument('doc-del')).toBe(true);

    const state = await store.getState();
    expect(state.documents).toHaveLength(0);
    expect(state.deletedIds['doc-del']).toBeTypeOf('number');

    await expect(store.getDocument('../etc/passwd')).rejects.toThrow(
      'Invalid document ID',
    );
  });

  it('handles live cross-device progress despite clock drift while ignoring out-of-order same-client packets', async () => {
    await store.upsertDocument(makeDoc('doc-sync', 'Synced Novel', 'h-sync'));

    // Device A (clock 10 minutes fast) sends live progress at Ch 0, word 40
    const fastClock = Date.now() + 10 * 60 * 1000;
    const afterA = await store.updateProgress('doc-sync', 0, 40, fastClock, {
      live: true,
      clientId: 'laptop-1',
    });
    expect(afterA?.currentWordIndex).toBe(40);

    // Delayed out-of-order packet from the SAME laptop session is rejected
    const staleSameClient = await store.updateProgress(
      'doc-sync',
      0,
      10,
      fastClock - 5000,
      { live: true, clientId: 'laptop-1' },
    );
    expect(staleSameClient?.currentWordIndex).toBe(40);

    // Device B (phone with a slower clock) switches over and sends live progress at Ch 1, word 88
    const slowClock = Date.now() - 5 * 60 * 1000;
    const afterB = await store.updateProgress('doc-sync', 1, 88, slowClock, {
      live: true,
      clientId: 'phone-1',
    });
    expect(afterB?.currentChapterIndex).toBe(1);
    expect(afterB?.currentWordIndex).toBe(88);
    expect(afterB!.updatedAt).toBeGreaterThan(afterA!.updatedAt);

    // Non-live offline reconciliation with a stale timestamp still cannot overwrite Ch 1, word 88
    const staleReconcile = await store.updateProgress('doc-sync', 0, 5, 1500, {
      live: false,
    });
    expect(staleReconcile?.currentChapterIndex).toBe(1);
    expect(staleReconcile?.currentWordIndex).toBe(88);
  });
});
