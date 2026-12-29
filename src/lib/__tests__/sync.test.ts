import { describe, expect, it } from 'vitest';
import type { SavedDocument, SyncStateResponse } from '../../../shared/types';
import { getDocumentProgressPercent } from '../progress';
import { findMatchingServerSummary, reconcileLibraryWithServer } from '../sync';

function makeLocalDoc(overrides: Partial<SavedDocument> = {}): SavedDocument {
  return {
    id: 'doc-1',
    title: 'Sample Book',
    sourceType: 'epub',
    contentHash: 'hash-book-1',
    createdAt: 1000,
    updatedAt: 2000,
    currentChapterIndex: 0,
    currentWordIndex: 50,
    chapters: [
      {
        id: 'ch-0',
        title: 'Ch 1',
        rawText: 'One',
        blocks: [],
        chunks: [],
        totalWords: 100,
      },
      {
        id: 'ch-1',
        title: 'Ch 2',
        rawText: 'Two',
        blocks: [],
        chunks: [],
        totalWords: 100,
      },
    ],
    ...overrides,
  };
}

describe('cross-device library reconciliation & summary progress', () => {
  it('merges server-only books, pushes local-only books, respects tombstones, and picks newer progress', () => {
    const localDocs: SavedDocument[] = [
      // Exists on server with newer progress (Ch 1 word 50 at ts 5000)
      makeLocalDoc({ id: 'shared-1', updatedAt: 2000, currentChapterIndex: 0, currentWordIndex: 20 }),
      // Local-only book that needs upload
      makeLocalDoc({ id: 'local-only', title: 'Local Read', contentHash: 'hash-local', updatedAt: 3000 }),
      // Deleted on another device at ts 4000
      makeLocalDoc({ id: 'deleted-remote', title: 'Old Read', contentHash: 'hash-old', updatedAt: 1500 }),
    ];

    const serverState: SyncStateResponse = {
      preferences: null,
      preferencesUpdatedAt: 0,
      documents: [
        {
          id: 'shared-1',
          title: 'Sample Book',
          sourceType: 'epub',
          contentHash: 'hash-book-1',
          createdAt: 1000,
          updatedAt: 5000,
          currentChapterIndex: 1,
          currentWordIndex: 50,
          totalWords: 200,
          chapterCount: 2,
          chapterWordCounts: [100, 100],
          bookmarks: [],
        },
        {
          id: 'laptop-only',
          title: 'Uploaded on Laptop',
          sourceType: 'epub',
          contentHash: 'hash-laptop',
          createdAt: 4000,
          updatedAt: 6000,
          currentChapterIndex: 1,
          currentWordIndex: 100,
          totalWords: 400,
          chapterCount: 2,
          chapterWordCounts: [200, 200],
          bookmarks: [],
        },
      ],
      deletedIds: {
        'deleted-remote': 4000,
      },
    };

    const plan = reconcileLibraryWithServer(localDocs, serverState);

    expect(plan.idsToDeleteLocally).toEqual(['deleted-remote']);
    expect(plan.docsToUpload.map((d) => d.id)).toEqual(['local-only']);
    expect(plan.progressUpdatesLocally).toEqual([
      { id: 'shared-1', chapterIndex: 1, wordIndex: 50, updatedAt: 5000 },
    ]);

    const laptopStub = plan.mergedDocs.find((d) => d.id === 'laptop-only');
    expect(laptopStub?.isSummaryOnly).toBe(true);
    // 200 words from Ch 1 + 100 words in Ch 2 = 300 / 400 = 75%
    expect(getDocumentProgressPercent(laptopStub!)).toBe(75);
  });

  it('finds matching server summary by ID or contentHash for live reader sync', () => {
    const summaries: SyncStateResponse['documents'] = [
      {
        id: 'canonical-id',
        title: 'Book',
        sourceType: 'epub',
        contentHash: 'hash-match',
        createdAt: 1000,
        updatedAt: 9000,
        currentChapterIndex: 1,
        currentWordIndex: 75,
        totalWords: 200,
        chapterCount: 2,
        chapterWordCounts: [100, 100],
        bookmarks: [],
      },
    ];

    const byId = findMatchingServerSummary(
      makeLocalDoc({ id: 'canonical-id', contentHash: 'other-hash' }),
      summaries,
    );
    expect(byId?.currentWordIndex).toBe(75);

    const byHash = findMatchingServerSummary(
      makeLocalDoc({ id: 'different-local-id', contentHash: 'hash-match' }),
      summaries,
    );
    expect(byHash?.id).toBe('canonical-id');
  });
});
