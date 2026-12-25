import type { ReaderPreferences, SavedDocument } from '../../shared/types';

const PREFS_KEY = 'kokoro-read:preferences:v1';
const DB_NAME = 'kokoro-read-db';
const DB_VERSION = 1;
const DOC_STORE = 'documents';
const MAX_SAVED_DOCS = 200;

export function computeDocumentHash(doc: SavedDocument): string {
  const sample = doc.chapters
    .map((ch) => `${ch.title}\n${ch.rawText.trim()}`)
    .join('\n---\n');
  let hash = 2166136261;
  for (let i = 0; i < sample.length; i++) {
    hash ^= sample.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${doc.sourceType}:${doc.chapters.length}:${sample.length}:${(hash >>> 0).toString(36)}`;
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

export function buildVoiceSpec(prefs: ReaderPreferences): string {
  if (!prefs.blendEnabled || !prefs.blendVoice || prefs.blendVoice === prefs.voice) {
    return prefs.voice || 'af_heart';
  }
  const primaryWeight = Math.max(1, Math.min(9, Math.round(prefs.blendRatio * 10)));
  const secondaryWeight = 10 - primaryWeight;
  return `${prefs.voice}(${primaryWeight})+${prefs.blendVoice}(${secondaryWeight})`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DOC_STORE)) {
        const store = db.createObjectStore(DOC_STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listSavedDocuments(): Promise<SavedDocument[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DOC_STORE, 'readonly');
      const store = tx.objectStore(DOC_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const docs = (req.result as SavedDocument[]) || [];
        docs.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(docs);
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
    const existingAll = await listSavedDocuments();

    // Remove older duplicate copies with identical content so re-pasting doesn't clutter history
    const duplicateIds = existingAll
      .filter(
        (item) =>
          item.id !== doc.id &&
          (item.contentHash || computeDocumentHash(item)) === contentHash,
      )
      .map((item) => item.id);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DOC_STORE, 'readwrite');
      const store = tx.objectStore(DOC_STORE);
      for (const dupId of duplicateIds) {
        store.delete(dupId);
      }
      store.put({ ...doc, contentHash, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Trim oldest entries beyond MAX_SAVED_DOCS
    const all = await listSavedDocuments();
    if (all.length > MAX_SAVED_DOCS) {
      const toDelete = all.slice(MAX_SAVED_DOCS);
      const tx = db.transaction(DOC_STORE, 'readwrite');
      const store = tx.objectStore(DOC_STORE);
      for (const oldDoc of toDelete) {
        store.delete(oldDoc.id);
      }
    }
  } catch {
    // Ignore IndexedDB unavailability
  }
}

export async function deleteSavedDocument(id: string): Promise<void> {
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
