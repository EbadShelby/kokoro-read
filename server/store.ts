import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DocumentBookmark,
  ReaderPreferences,
  SavedDocument,
  SyncDocumentSummary,
  SyncStateResponse,
} from '../shared/types.js';

const MAX_SAVED_DOCS = 200;
const DELETED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

interface PersistedPreferences {
  updatedAt: number;
  preferences: ReaderPreferences;
}

interface PersistedIndex {
  documents: SyncDocumentSummary[];
  deletedIds: Record<string, number>;
}

function summarizeDocument(doc: SavedDocument): SyncDocumentSummary {
  const chapterWordCounts =
    doc.chapters.length > 0
      ? doc.chapters.map((ch) => ch.totalWords || 0)
      : (doc.chapterWordCountsHint ?? []);
  const totalWords =
    chapterWordCounts.reduce((acc, w) => acc + w, 0) || doc.totalWordsHint || 0;

  return {
    id: doc.id,
    title: doc.title,
    sourceType: doc.sourceType,
    ...(doc.fileName ? { fileName: doc.fileName } : {}),
    ...(doc.contentHash ? { contentHash: doc.contentHash } : {}),
    createdAt: doc.createdAt || Date.now(),
    updatedAt: doc.updatedAt || Date.now(),
    currentChapterIndex: Math.max(0, doc.currentChapterIndex || 0),
    currentWordIndex: Math.max(0, doc.currentWordIndex || 0),
    totalWords,
    chapterCount: doc.chapters.length || doc.chapterCountHint || 1,
    chapterWordCounts,
    bookmarks: Array.isArray(doc.bookmarks) ? doc.bookmarks : [],
  };
}

export class LocalSyncStore {
  private readonly dataDir: string;
  private readonly docsDir: string;
  private readonly indexPath: string;
  private readonly prefsPath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private lastLiveClient = new Map<string, { clientId: string; ts: number }>();

  constructor(dataDir?: string) {
    this.dataDir = path.resolve(dataDir || process.env.DATA_DIR || './data');
    this.docsDir = path.join(this.dataDir, 'docs');
    this.indexPath = path.join(this.dataDir, 'index.json');
    this.prefsPath = path.join(this.dataDir, 'preferences.json');
  }

  private assertSafeId(id: string): string {
    if (!SAFE_ID_RE.test(id)) {
      throw new Error('Invalid document ID');
    }
    return id;
  }

  private docPath(id: string): string {
    return path.join(this.docsDir, `${this.assertSafeId(id)}.json`);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async ensureDirs(): Promise<void> {
    await fs.mkdir(this.docsDir, { recursive: true });
  }

  private async atomicWriteJson(filePath: string, data: unknown): Promise<void> {
    await this.ensureDirs();
    const tmpPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(data), 'utf8');
    await fs.rename(tmpPath, filePath);
  }

  private async readIndex(): Promise<PersistedIndex> {
    try {
      const raw = await fs.readFile(this.indexPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedIndex>;
      const now = Date.now();
      const deletedIds: Record<string, number> = {};
      if (parsed.deletedIds && typeof parsed.deletedIds === 'object') {
        for (const [id, ts] of Object.entries(parsed.deletedIds)) {
          if (typeof ts === 'number' && now - ts < DELETED_TTL_MS) {
            deletedIds[id] = ts;
          }
        }
      }
      const documents = Array.isArray(parsed.documents) ? parsed.documents : [];
      documents.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return { documents, deletedIds };
    } catch {
      return { documents: [], deletedIds: {} };
    }
  }

  private async readPreferencesFile(): Promise<PersistedPreferences | null> {
    try {
      const raw = await fs.readFile(this.prefsPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedPreferences>;
      if (parsed.preferences && typeof parsed.updatedAt === 'number') {
        return {
          updatedAt: parsed.updatedAt,
          preferences: parsed.preferences,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  public async getState(): Promise<SyncStateResponse> {
    const [index, prefs] = await Promise.all([
      this.readIndex(),
      this.readPreferencesFile(),
    ]);
    return {
      preferences: prefs?.preferences ?? null,
      preferencesUpdatedAt: prefs?.updatedAt ?? 0,
      documents: index.documents,
      deletedIds: index.deletedIds,
    };
  }

  public async savePreferences(
    preferences: ReaderPreferences,
    updatedAt = Date.now(),
    options?: { live?: boolean },
  ): Promise<PersistedPreferences> {
    return this.enqueue(async () => {
      const existing = await this.readPreferencesFile();
      if (!options?.live && existing && existing.updatedAt > updatedAt) {
        return existing;
      }
      const effectiveUpdatedAt = options?.live
        ? Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1)
        : updatedAt;
      const payload: PersistedPreferences = {
        updatedAt: effectiveUpdatedAt,
        preferences,
      };
      await this.atomicWriteJson(this.prefsPath, payload);
      return payload;
    });
  }

  public async getDocument(id: string): Promise<SavedDocument | null> {
    const safeId = this.assertSafeId(id);
    try {
      const [raw, index] = await Promise.all([
        fs.readFile(this.docPath(safeId), 'utf8'),
        this.readIndex(),
      ]);
      const doc = JSON.parse(raw) as SavedDocument;
      const summary = index.documents.find((d) => d.id === safeId);
      if (summary) {
        return {
          ...doc,
          currentChapterIndex: summary.currentChapterIndex,
          currentWordIndex: summary.currentWordIndex,
          updatedAt: Math.max(doc.updatedAt || 0, summary.updatedAt || 0),
          bookmarks: summary.bookmarks ?? doc.bookmarks ?? [],
          isSummaryOnly: false,
        };
      }
      return { ...doc, isSummaryOnly: false };
    } catch {
      return null;
    }
  }

  public async upsertDocument(doc: SavedDocument): Promise<SyncDocumentSummary> {
    const safeId = this.assertSafeId(doc.id);
    return this.enqueue(async () => {
      const index = await this.readIndex();
      const summary = summarizeDocument({ ...doc, id: safeId });

      // Remove stale tombstones if document is explicitly re-saved
      delete index.deletedIds[safeId];

      // Deduplicate by contentHash (keeping the newer document)
      const toRemove = new Set<string>();
      if (summary.contentHash) {
        for (const existing of index.documents) {
          if (existing.id !== safeId && existing.contentHash === summary.contentHash) {
            toRemove.add(existing.id);
          }
        }
      }

      const filtered = index.documents.filter(
        (d) => d.id !== safeId && !toRemove.has(d.id),
      );
      filtered.unshift(summary);
      filtered.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

      if (filtered.length > MAX_SAVED_DOCS) {
        for (const overflow of filtered.splice(MAX_SAVED_DOCS)) {
          toRemove.add(overflow.id);
        }
      }

      const cleanDoc: SavedDocument = {
        ...doc,
        id: safeId,
        updatedAt: summary.updatedAt,
        bookmarks: summary.bookmarks,
      };
      delete cleanDoc.isSummaryOnly;

      await this.atomicWriteJson(this.docPath(safeId), cleanDoc);

      for (const remId of toRemove) {
        index.deletedIds[remId] = Date.now();
        await fs.unlink(this.docPath(remId)).catch(() => {});
      }

      index.documents = filtered;
      await this.atomicWriteJson(this.indexPath, index);
      return summary;
    });
  }

  public async updateProgress(
    id: string,
    chapterIndex: number,
    wordIndex: number,
    updatedAt = Date.now(),
    options?: { live?: boolean; clientId?: string },
  ): Promise<SyncDocumentSummary | null> {
    const safeId = this.assertSafeId(id);
    return this.enqueue(async () => {
      const index = await this.readIndex();
      const entry = index.documents.find((d) => d.id === safeId);
      if (!entry) return null;

      let effectiveUpdatedAt = updatedAt;
      if (options?.live) {
        if (options.clientId) {
          const prevClient = this.lastLiveClient.get(safeId);
          // Reject out-of-order delayed packets from the same session, while
          // allowing live switches from another device regardless of clock drift.
          if (
            prevClient &&
            prevClient.clientId === options.clientId &&
            updatedAt < prevClient.ts
          ) {
            return entry;
          }
          this.lastLiveClient.set(safeId, {
            clientId: options.clientId,
            ts: updatedAt,
          });
        }
        effectiveUpdatedAt = Math.max(Date.now(), entry.updatedAt + 1);
      } else if (entry.updatedAt > updatedAt) {
        return entry;
      }

      entry.currentChapterIndex = Math.max(
        0,
        Math.min(Math.max(0, entry.chapterCount - 1), chapterIndex),
      );
      entry.currentWordIndex = Math.max(0, wordIndex);
      entry.updatedAt = effectiveUpdatedAt;

      index.documents.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      await this.atomicWriteJson(this.indexPath, index);
      return entry;
    });
  }

  public async updateBookmarks(
    id: string,
    bookmarks: DocumentBookmark[],
    updatedAt = Date.now(),
    options?: { live?: boolean },
  ): Promise<SyncDocumentSummary | null> {
    const safeId = this.assertSafeId(id);
    return this.enqueue(async () => {
      const index = await this.readIndex();
      const entry = index.documents.find((d) => d.id === safeId);
      if (!entry) return null;

      if (!options?.live && entry.updatedAt > updatedAt) {
        return entry;
      }

      entry.bookmarks = bookmarks;
      entry.updatedAt = options?.live
        ? Math.max(Date.now(), entry.updatedAt + 1)
        : Math.max(entry.updatedAt, updatedAt);
      index.documents.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      await this.atomicWriteJson(this.indexPath, index);
      return entry;
    });
  }

  public async deleteDocument(id: string): Promise<boolean> {
    const safeId = this.assertSafeId(id);
    return this.enqueue(async () => {
      const index = await this.readIndex();
      const before = index.documents.length;
      index.documents = index.documents.filter((d) => d.id !== safeId);
      index.deletedIds[safeId] = Date.now();
      await fs.unlink(this.docPath(safeId)).catch(() => {});
      await this.atomicWriteJson(this.indexPath, index);
      return index.documents.length !== before;
    });
  }

  public async clearDocuments(): Promise<void> {
    return this.enqueue(async () => {
      const index = await this.readIndex();
      const now = Date.now();
      for (const doc of index.documents) {
        index.deletedIds[doc.id] = now;
        await fs.unlink(this.docPath(doc.id)).catch(() => {});
      }
      index.documents = [];
      await this.atomicWriteJson(this.indexPath, index);
    });
  }
}
