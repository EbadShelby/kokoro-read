import type { KokoroWordTimestamp } from '../../shared/types';

const AUDIO_DB_NAME = 'kokoro-read-audio-cache';
const AUDIO_DB_VERSION = 1;
const AUDIO_STORE = 'chunks';

// Cap persistent audio cache at 150 MB; evict LRU down to 135 MB when exceeded
export const AUDIO_CACHE_MAX_BYTES = 150 * 1024 * 1024;
const AUDIO_CACHE_TARGET_BYTES = 135 * 1024 * 1024;
const PRUNE_EVERY_WRITES = 16;
const PRUNE_EVERY_BYTES = 2 * 1024 * 1024;

let writesSincePrune = 0;
let bytesWrittenSincePrune = 0;

export interface CachedAudioPayload {
  audioBytes: ArrayBuffer;
  mimeType: string;
  timestamps: KokoroWordTimestamp[];
  timingSource: 'kokoro' | 'estimated';
}

interface StoredAudioRecord extends CachedAudioPayload {
  key: string;
  byteLength: number;
  lastAccessedAt: number;
}

export interface AudioCacheStats {
  count: number;
  totalBytes: number;
}

let audioDbPromise: Promise<IDBDatabase> | null = null;

export function makeAudioCacheKey(ttsText: string, voiceSpec: string): string {
  const normalized = ttsText.trim();
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${voiceSpec}:${normalized.length}:${(hash >>> 0).toString(36)}`;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function openAudioDb(): Promise<IDBDatabase> {
  if (audioDbPromise) return audioDbPromise;
  audioDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      audioDbPromise = null;
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(AUDIO_DB_NAME, AUDIO_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        const store = db.createObjectStore(AUDIO_STORE, { keyPath: 'key' });
        store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        audioDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      audioDbPromise = null;
      reject(req.error);
    };
  });
  return audioDbPromise;
}

export async function getCachedChunkAudio(
  ttsText: string,
  voiceSpec: string,
): Promise<CachedAudioPayload | null> {
  try {
    const db = await openAudioDb();
    const key = makeAudioCacheKey(ttsText, voiceSpec);
    const record = await new Promise<StoredAudioRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).get(key);
      req.onsuccess = () => resolve(req.result as StoredAudioRecord | undefined);
      req.onerror = () => reject(req.error);
    });

    if (!record || !(record.audioBytes instanceof ArrayBuffer)) {
      return null;
    }

    // Touch LRU timestamp in background
    const touchTx = db.transaction(AUDIO_STORE, 'readwrite');
    touchTx.objectStore(AUDIO_STORE).put({
      ...record,
      lastAccessedAt: Date.now(),
    });

    return {
      audioBytes: record.audioBytes,
      mimeType: record.mimeType,
      timestamps: record.timestamps,
      timingSource: record.timingSource,
    };
  } catch {
    return null;
  }
}

export async function hasCachedChunkAudio(
  ttsText: string,
  voiceSpec: string,
): Promise<boolean> {
  try {
    const db = await openAudioDb();
    const key = makeAudioCacheKey(ttsText, voiceSpec);
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).count(key);
      req.onsuccess = () => resolve((req.result ?? 0) > 0);
      req.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
}

async function pruneAudioCacheIfNeeded(db: IDBDatabase): Promise<void> {
  const entries = await new Promise<
    Array<{ key: string; byteLength: number; lastAccessedAt: number }>
  >((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readonly');
    const store = tx.objectStore(AUDIO_STORE);
    const results: Array<{ key: string; byteLength: number; lastAccessedAt: number }> = [];
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        resolve(results);
        return;
      }
      const val = cursor.value as StoredAudioRecord;
      results.push({
        key: val.key,
        byteLength: val.byteLength || val.audioBytes?.byteLength || 0,
        lastAccessedAt: val.lastAccessedAt || 0,
      });
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });

  let totalBytes = entries.reduce((sum, e) => sum + e.byteLength, 0);
  if (totalBytes <= AUDIO_CACHE_MAX_BYTES) return;

  // Evict least recently accessed entries until under target cap
  entries.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
  const toDelete: string[] = [];
  for (const item of entries) {
    if (totalBytes <= AUDIO_CACHE_TARGET_BYTES) break;
    toDelete.push(item.key);
    totalBytes -= item.byteLength;
  }

  if (toDelete.length === 0) return;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readwrite');
    const store = tx.objectStore(AUDIO_STORE);
    for (const key of toDelete) {
      store.delete(key);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function putCachedChunkAudio(
  ttsText: string,
  voiceSpec: string,
  payload: CachedAudioPayload,
): Promise<void> {
  try {
    const db = await openAudioDb();
    const key = makeAudioCacheKey(ttsText, voiceSpec);
    const record: StoredAudioRecord = {
      key,
      audioBytes: payload.audioBytes,
      mimeType: payload.mimeType,
      timestamps: payload.timestamps,
      timingSource: payload.timingSource,
      byteLength: payload.audioBytes.byteLength,
      lastAccessedAt: Date.now(),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    writesSincePrune++;
    bytesWrittenSincePrune += record.byteLength;
    if (
      writesSincePrune >= PRUNE_EVERY_WRITES ||
      bytesWrittenSincePrune >= PRUNE_EVERY_BYTES
    ) {
      writesSincePrune = 0;
      bytesWrittenSincePrune = 0;
      await pruneAudioCacheIfNeeded(db);
    }
  } catch {
    // Ignore quota or private browsing errors
  }
}

export async function getAudioCacheStats(): Promise<AudioCacheStats> {
  try {
    const db = await openAudioDb();
    return await new Promise<AudioCacheStats>((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const store = tx.objectStore(AUDIO_STORE);
      let count = 0;
      let totalBytes = 0;
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve({ count, totalBytes });
          return;
        }
        const val = cursor.value as StoredAudioRecord;
        count++;
        totalBytes += val.byteLength || val.audioBytes?.byteLength || 0;
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}

export async function clearAudioCache(): Promise<void> {
  writesSincePrune = 0;
  bytesWrittenSincePrune = 0;
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore errors
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
