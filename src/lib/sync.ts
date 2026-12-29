import type {
  DocumentBookmark,
  ReaderPreferences,
  SavedDocument,
  SyncDocumentSummary,
  SyncStateResponse,
} from '../../shared/types';
import { computeDocumentHash, DEFAULT_PREFERENCES } from './storage';

const SYNC_CLIENT_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function findMatchingServerSummary(
  doc: Pick<SavedDocument, 'id' | 'contentHash' | 'chapters' | 'sourceType'>,
  summaries: SyncDocumentSummary[],
): SyncDocumentSummary | null {
  const byId = summaries.find((s) => s.id === doc.id);
  if (byId) return byId;
  const hash =
    doc.contentHash ||
    (doc.chapters.length > 0 ? computeDocumentHash(doc as SavedDocument) : '');
  if (!hash) return null;
  return summaries.find((s) => s.contentHash === hash) ?? null;
}

export interface ReconcileResult {
  mergedDocs: SavedDocument[];
  docsToUpload: SavedDocument[];
  idsToDeleteLocally: string[];
  progressUpdatesForServer: Array<{
    id: string;
    chapterIndex: number;
    wordIndex: number;
    updatedAt: number;
  }>;
  progressUpdatesLocally: Array<{
    id: string;
    chapterIndex: number;
    wordIndex: number;
    updatedAt: number;
  }>;
  bookmarksUpdatesLocally: Array<{
    id: string;
    bookmarks: DocumentBookmark[];
    updatedAt: number;
  }>;
  bookmarksUpdatesForServer: Array<{
    id: string;
    bookmarks: DocumentBookmark[];
    updatedAt: number;
  }>;
}

export function summaryToPlaceholderDocument(summary: SyncDocumentSummary): SavedDocument {
  return {
    id: summary.id,
    title: summary.title,
    sourceType: summary.sourceType,
    fileName: summary.fileName,
    contentHash: summary.contentHash,
    createdAt: summary.createdAt,
    updatedAt: summary.updatedAt,
    chapters: [],
    currentChapterIndex: summary.currentChapterIndex,
    currentWordIndex: summary.currentWordIndex,
    bookmarks: summary.bookmarks ?? [],
    isSummaryOnly: true,
    totalWordsHint: summary.totalWords,
    chapterCountHint: summary.chapterCount,
    chapterWordCountsHint: summary.chapterWordCounts,
  };
}

/**
 * Pure conflict-safe reconciliation between local IndexedDB documents and
 * lightweight server summaries so laptops and phones stay seamlessly in sync.
 */
export function reconcileLibraryWithServer(
  localDocs: SavedDocument[],
  serverState: SyncStateResponse,
): ReconcileResult {
  const serverById = new Map<string, SyncDocumentSummary>();
  const serverByHash = new Map<string, SyncDocumentSummary>();
  for (const s of serverState.documents) {
    serverById.set(s.id, s);
    if (s.contentHash) serverByHash.set(s.contentHash, s);
  }

  const mergedById = new Map<string, SavedDocument>();
  const docsToUpload: SavedDocument[] = [];
  const idsToDeleteLocally: string[] = [];
  const progressUpdatesForServer: ReconcileResult['progressUpdatesForServer'] = [];
  const progressUpdatesLocally: ReconcileResult['progressUpdatesLocally'] = [];
  const bookmarksUpdatesLocally: ReconcileResult['bookmarksUpdatesLocally'] = [];
  const bookmarksUpdatesForServer: ReconcileResult['bookmarksUpdatesForServer'] = [];

  for (const local of localDocs) {
    if (local.isSummaryOnly) continue;

    // Respect server tombstones if this document was deleted on another device more recently
    const deletedAt = serverState.deletedIds?.[local.id];
    if (typeof deletedAt === 'number' && deletedAt >= (local.updatedAt || 0)) {
      idsToDeleteLocally.push(local.id);
      continue;
    }

    const localHash = local.contentHash || computeDocumentHash(local);
    const matchedById = serverById.get(local.id);
    const matchedByHash = !matchedById && localHash ? serverByHash.get(localHash) : undefined;
    const server = matchedById ?? matchedByHash;

    if (!server) {
      // Brand new local doc (or pre-sync book) -> upload to server
      const normalized: SavedDocument = { ...local, contentHash: localHash };
      mergedById.set(normalized.id, normalized);
      docsToUpload.push(normalized);
      continue;
    }

    // If same content existed under two different IDs before sync, converge on server's canonical ID
    if (matchedByHash && matchedByHash.id !== local.id) {
      idsToDeleteLocally.push(local.id);
    }

    const canonicalId = server.id;
    const serverUpdated = server.updatedAt || 0;
    const localUpdated = local.updatedAt || 0;

    // If local text was edited (different contentHash on same ID and newer), push full doc up
    if (
      matchedById &&
      server.contentHash &&
      localHash !== server.contentHash &&
      localUpdated > serverUpdated
    ) {
      const edited: SavedDocument = { ...local, contentHash: localHash };
      mergedById.set(canonicalId, edited);
      docsToUpload.push(edited);
      continue;
    }

    // If server text was edited on another device, drop stale local chapters and refetch on open
    if (
      matchedById &&
      server.contentHash &&
      localHash !== server.contentHash &&
      serverUpdated >= localUpdated
    ) {
      mergedById.set(canonicalId, summaryToPlaceholderDocument(server));
      continue;
    }

    // Same document content: pick newer progress & merge bookmarks
    if (serverUpdated >= localUpdated) {
      const merged: SavedDocument = {
        ...local,
        id: canonicalId,
        contentHash: localHash,
        currentChapterIndex: server.currentChapterIndex,
        currentWordIndex: server.currentWordIndex,
        updatedAt: serverUpdated,
        bookmarks: server.bookmarks ?? local.bookmarks ?? [],
      };
      mergedById.set(canonicalId, merged);
      if (
        server.currentChapterIndex !== local.currentChapterIndex ||
        server.currentWordIndex !== local.currentWordIndex
      ) {
        progressUpdatesLocally.push({
          id: canonicalId,
          chapterIndex: server.currentChapterIndex,
          wordIndex: server.currentWordIndex,
          updatedAt: serverUpdated,
        });
      }
      if (
        JSON.stringify(server.bookmarks ?? []) !== JSON.stringify(local.bookmarks ?? [])
      ) {
        bookmarksUpdatesLocally.push({
          id: canonicalId,
          bookmarks: server.bookmarks ?? [],
          updatedAt: serverUpdated,
        });
      }
    } else {
      const merged: SavedDocument = {
        ...local,
        id: canonicalId,
        contentHash: localHash,
        bookmarks: local.bookmarks ?? server.bookmarks ?? [],
      };
      mergedById.set(canonicalId, merged);
      progressUpdatesForServer.push({
        id: canonicalId,
        chapterIndex: local.currentChapterIndex,
        wordIndex: local.currentWordIndex,
        updatedAt: localUpdated,
      });
      if (
        JSON.stringify(local.bookmarks ?? []) !== JSON.stringify(server.bookmarks ?? [])
      ) {
        bookmarksUpdatesForServer.push({
          id: canonicalId,
          bookmarks: local.bookmarks ?? [],
          updatedAt: localUpdated,
        });
      }
    }
  }

  // Add server-only documents (e.g. uploaded from laptop, now visible on phone)
  for (const server of serverState.documents) {
    if (!mergedById.has(server.id)) {
      mergedById.set(server.id, summaryToPlaceholderDocument(server));
    }
  }

  const mergedDocs = Array.from(mergedById.values()).sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
  );

  return {
    mergedDocs,
    docsToUpload,
    idsToDeleteLocally,
    progressUpdatesForServer,
    progressUpdatesLocally,
    bookmarksUpdatesLocally,
    bookmarksUpdatesForServer,
  };
}

export async function fetchSyncState(
  timeoutMs?: number,
): Promise<SyncStateResponse | null> {
  const controller = typeof timeoutMs === 'number' ? new AbortController() : null;
  const timer =
    controller && typeof timeoutMs === 'number'
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;
  try {
    const res = await fetch('/api/sync/state', {
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SyncStateResponse;
    return {
      preferences: data.preferences
        ? { ...DEFAULT_PREFERENCES, ...data.preferences }
        : null,
      preferencesUpdatedAt: data.preferencesUpdatedAt ?? 0,
      documents: Array.isArray(data.documents) ? data.documents : [],
      deletedIds: data.deletedIds ?? {},
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchSyncedDocument(id: string): Promise<SavedDocument | null> {
  try {
    const res = await fetch(`/api/sync/documents/${encodeURIComponent(id)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as SavedDocument;
  } catch {
    return null;
  }
}

export async function pushPreferencesToServer(
  preferences: ReaderPreferences,
  updatedAt: number,
  options?: { live?: boolean },
): Promise<{ ok: boolean; updatedAt?: number }> {
  try {
    const res = await fetch('/api/sync/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preferences,
        updatedAt,
        live: Boolean(options?.live),
      }),
      keepalive: true,
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json().catch(() => null)) as { updatedAt?: number } | null;
    return { ok: true, updatedAt: data?.updatedAt };
  } catch {
    return { ok: false };
  }
}

export async function pushDocumentToServer(
  doc: SavedDocument,
): Promise<{ ok: boolean; summary?: SyncDocumentSummary }> {
  try {
    const res = await fetch(`/api/sync/documents/${encodeURIComponent(doc.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    });
    if (!res.ok) return { ok: false };
    const summary = (await res.json().catch(() => undefined)) as
      | SyncDocumentSummary
      | undefined;
    return { ok: true, summary };
  } catch {
    return { ok: false };
  }
}

export async function pushProgressToServer(
  id: string,
  chapterIndex: number,
  wordIndex: number,
  updatedAt: number,
  options?: { live?: boolean },
): Promise<{ ok: boolean; notFound?: boolean; summary?: SyncDocumentSummary }> {
  try {
    const res = await fetch(
      `/api/sync/documents/${encodeURIComponent(id)}/progress`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chapterIndex,
          wordIndex,
          updatedAt,
          live: Boolean(options?.live),
          clientId: SYNC_CLIENT_ID,
        }),
        keepalive: true,
      },
    );
    if (res.status === 404) return { ok: false, notFound: true };
    if (!res.ok) return { ok: false };
    const summary = (await res.json().catch(() => undefined)) as
      | SyncDocumentSummary
      | undefined;
    return { ok: true, summary };
  } catch {
    return { ok: false };
  }
}

export async function pushBookmarksToServer(
  id: string,
  bookmarks: DocumentBookmark[],
  updatedAt: number,
  options?: { live?: boolean },
): Promise<{ ok: boolean; summary?: SyncDocumentSummary }> {
  try {
    const res = await fetch(
      `/api/sync/documents/${encodeURIComponent(id)}/bookmarks`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookmarks,
          updatedAt,
          live: Boolean(options?.live),
        }),
        keepalive: true,
      },
    );
    if (!res.ok) return { ok: false };
    const summary = (await res.json().catch(() => undefined)) as
      | SyncDocumentSummary
      | undefined;
    return { ok: true, summary };
  } catch {
    return { ok: false };
  }
}

export async function deleteDocumentFromServer(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/sync/documents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function clearDocumentsOnServer(): Promise<boolean> {
  try {
    const res = await fetch('/api/sync/documents', { method: 'DELETE' });
    return res.ok;
  } catch {
    return false;
  }
}
