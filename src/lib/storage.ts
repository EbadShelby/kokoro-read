import type { ReaderPreferences, SavedDocument } from '../../shared/types';

const PREFS_KEY = 'kokoro-read:preferences:v1';
const PROGRESS_KEY = 'kokoro-read:progress:v1';
const DB_NAME = 'kokoro-read-db';
const DB_VERSION = 1;
const DOC_STORE = 'documents';
const MAX_SAVED_DOCS = 200;

interface SavedProgressEntry {
  chapterIndex: number;
  wordIndex: number;
  updatedAt: number;
}

type ProgressMap = Record<string, SavedProgressEntry>;

let dbPromise: Promise<IDBDatabase> | null = null;

export function computeDocumentHash(doc: SavedDocument): string {
  // Sample head + tail + chapter count/lengths for fast O(1) hashing even on 500-chapter EPUBs
  let totalLen = 0;
  let hash = 2166136261;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  };

  for (const ch of doc.chapters) {
    const trimmed = ch.rawText.trim();
    totalLen += trimmed.length;
    feed(ch.title);
    feed('|');
    if (trimmed.length <= 512) {
      feed(trimmed);
    } else {
      feed(trimmed.slice(0, 256));
      feed(trimmed.slice(-256));
    }
    feed('\n');
  }

  return `${doc.sourceType}:${doc.chapters.length}:${totalLen}:${(hash >>> 0).toString(36)}`;
}

export const DEFAULT_PREFERENCES: ReaderPreferences = {
  kokoroBaseUrl: 'http://localhost:8880',
  voice: 'af_heart',
  blendEnabled: false,
  blendVoice: 'af_bella',
  blendRatio: 0.7,
  speed: 1.0,
  paragraphPauseMs: 340,
  highlightMode: 'cumulative',
  theme: 'warm-dark',
  fontFamily: 'sans',
  fontSize: 22,
  lineHeight: 1.72,
  maxWidth: 640,
  autoScroll: true,
  autoAdvanceChapter: true,
  ignoreSymbols: true,
  showVoiceDetails: false,
  showOtherLanguages: false,
  pronunciationRules: [],
};

export function loadPreferences(): ReaderPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<ReaderPreferences>;
    return { ...DEFAULT_PREFERENCES, ...parsed };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: ReaderPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / private-mode write errors
  }
}

function loadProgressMap(): ProgressMap {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as ProgressMap;
  } catch {
    return {};
  }
}

function writeProgressMap(map: ProgressMap): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Ultra-fast O(1) progress persistence in localStorage so reading a 50+ chapter
 * EPUB never triggers heavy IndexedDB structured-clone writes during playback.
 */
export function saveDocumentProgress(
  docId: string,
  chapterIndex: number,
  wordIndex: number,
): void {
  const map = loadProgressMap();
  map[docId] = {
    chapterIndex,
    wordIndex,
    updatedAt: Date.now(),
  };
  writeProgressMap(map);
}

export function removeDocumentProgress(docId: string): void {
  const map = loadProgressMap();
  if (docId in map) {
    delete map[docId];
    writeProgressMap(map);
  }
}

export function buildVoiceSpec(prefs: ReaderPreferences): string {
  if (!prefs.blendEnabled || !prefs.blendVoice || prefs.blendVoice === prefs.voice) {
    return prefs.voice || 'af_heart';
  }
  const primaryWeight = Math.max(1, Math.min(9, Math.round(prefs.blendRatio * 10)));
  const secondaryWeight = 10 - primaryWeight;
  return `${prefs.voice}(${primaryWeight})+${prefs.blendVoice}(${secondaryWeight})`;
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DOC_STORE)) {
        const store = db.createObjectStore(DOC_STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function listSavedDocuments(): Promise<SavedDocument[]> {
  try {
    const db = await openDb();
    const progressMap = loadProgressMap();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DOC_STORE, 'readonly');
      const store = tx.objectStore(DOC_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const rawDocs = (req.result as SavedDocument[]) || [];
        const merged = rawDocs.map((doc) => {
          const p = progressMap[doc.id];
          if (p && p.updatedAt >= doc.updatedAt) {
            return {
              ...doc,
              currentChapterIndex: p.chapterIndex,
              currentWordIndex: p.wordIndex,
              updatedAt: p.updatedAt,
            };
          }
          return doc;
        });
        merged.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(merged);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function upsertSavedDocument(doc: SavedDocument): Promise<void> {
  try {
    const db = await openDb();
    const contentHash = doc.contentHash || computeDocumentHash(doc);
    const now = Date.now();

    // Single pass to find duplicate hashes and oldest entries to trim
    const existingMeta = await new Promise<
      Array<{ id: string; contentHash: string; updatedAt: number }>
    >((resolve, reject) => {
      const tx = db.transaction(DOC_STORE, 'readonly');
      const store = tx.objectStore(DOC_STORE);
      const items: Array<{ id: string; contentHash: string; updatedAt: number }> = [];
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve(items);
          return;
        }
        const val = cursor.value as SavedDocument;
        items.push({
          id: val.id,
          contentHash: val.contentHash || computeDocumentHash(val),
          updatedAt: val.updatedAt || 0,
        });
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });

    const toDelete = new Set<string>();
    for (const item of existingMeta) {
      if (item.id !== doc.id && item.contentHash === contentHash) {
        toDelete.add(item.id);
      }
    }

    const surviving = existingMeta
      .filter((item) => item.id !== doc.id && !toDelete.has(item.id))
      .sort((a, b) => b.updatedAt - a.updatedAt);

    if (surviving.length >= MAX_SAVED_DOCS) {
      for (const oldItem of surviving.slice(MAX_SAVED_DOCS - 1)) {
        toDelete.add(oldItem.id);
      }
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DOC_STORE, 'readwrite');
      const store = tx.objectStore(DOC_STORE);
      for (const delId of toDelete) {
        store.delete(delId);
        removeDocumentProgress(delId);
      }
      store.put({ ...doc, contentHash, updatedAt: now });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    saveDocumentProgress(doc.id, doc.currentChapterIndex, doc.currentWordIndex);
  } catch {
    // Ignore IndexedDB unavailability
  }
}

export async function deleteSavedDocument(id: string): Promise<void> {
  removeDocumentProgress(id);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DOC_STORE, 'readwrite');
      tx.objectStore(DOC_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore errors
  }
}

export async function clearAllSavedDocuments(): Promise<void> {
  writeProgressMap({});
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DOC_STORE, 'readwrite');
      tx.objectStore(DOC_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore errors
  }
}
