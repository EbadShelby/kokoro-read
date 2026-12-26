import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DocumentBookmark,
  KokoroHealthResponse,
  KokoroVoiceInfo,
  ReaderPreferences,
  SavedDocument,
} from '../shared/types';
import { IngestView } from './components/IngestView';
import { ReaderView } from './components/ReaderView';
import { SettingsModal } from './components/SettingsModal';
import { fetchHealth, fetchVoices } from './lib/api';
import { buildChapterFromBlocks } from './lib/chunker';
import {
  createDocumentFromPaste,
  parseTextOrMarkdownToBlocks,
} from './lib/parseDocument';
import {
  clearAllSavedDocuments,
  computeDocumentHash,
  deleteSavedDocument,
  listSavedDocuments,
  loadPreferences,
  loadPreferencesUpdatedAt,
  saveDocumentBookmarks,
  saveDocumentProgress,
  savePreferences,
  upsertSavedDocument,
} from './lib/storage';
import {
  clearDocumentsOnServer,
  deleteDocumentFromServer,
  fetchSyncedDocument,
  fetchSyncState,
  pushBookmarksToServer,
  pushDocumentToServer,
  pushPreferencesToServer,
  pushProgressToServer,
  reconcileLibraryWithServer,
} from './lib/sync';

export default function App() {
  const [prefs, setPrefs] = useState<ReaderPreferences>(() => loadPreferences());
  const [recentDocs, setRecentDocs] = useState<SavedDocument[]>([]);
  const [activeDoc, setActiveDoc] = useState<SavedDocument | null>(null);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);
  const [autoStartPlayback, setAutoStartPlayback] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [health, setHealth] = useState<KokoroHealthResponse | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [voices, setVoices] = useState<KokoroVoiceInfo[]>([]);
  const [syncStatus, setSyncStatus] = useState<
    'idle' | 'syncing' | 'synced' | 'offline'
  >('idle');

  const prefsPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeDocIdRef = useRef<string | null>(null);
  activeDocIdRef.current = activeDoc?.id ?? null;

  // Apply selected visual theme on document root and sync mobile browser address bar color
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme);
    const headerColor = getComputedStyle(document.documentElement)
      .getPropertyValue('--bg-header')
      .trim();
    if (headerColor) {
      let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'theme-color';
        document.head.appendChild(meta);
      }
      meta.content = headerColor;
    }
  }, [prefs.theme]);

  const syncWithServer = useCallback(async () => {
    setSyncStatus('syncing');
    const localDocs = await listSavedDocuments();
    setRecentDocs((prev) => (prev.length === 0 ? localDocs : prev));

    const serverState = await fetchSyncState();
    if (!serverState) {
      setRecentDocs(localDocs);
      setSyncStatus('offline');
      return;
    }

    // 1. Reconcile preferences
    const localPrefsTs = loadPreferencesUpdatedAt();
    if (serverState.preferences && serverState.preferencesUpdatedAt > localPrefsTs) {
      savePreferences(serverState.preferences, serverState.preferencesUpdatedAt);
      setPrefs(serverState.preferences);
    } else if (
      !serverState.preferences ||
      localPrefsTs > serverState.preferencesUpdatedAt
    ) {
      const currentPrefs = loadPreferences();
      const pushTs = localPrefsTs || Date.now();
      savePreferences(currentPrefs, pushTs);
      void pushPreferencesToServer(currentPrefs, pushTs);
    }

    // 2. Reconcile documents, reading progress, and bookmarks
    const plan = reconcileLibraryWithServer(localDocs, serverState);
    setRecentDocs(plan.mergedDocs);

    for (const delId of plan.idsToDeleteLocally) {
      void deleteSavedDocument(delId);
    }
    for (const p of plan.progressUpdatesLocally) {
      saveDocumentProgress(p.id, p.chapterIndex, p.wordIndex, p.updatedAt);
    }
    for (const b of plan.bookmarksUpdatesLocally) {
      saveDocumentBookmarks(b.id, b.bookmarks, b.updatedAt);
    }
    for (const p of plan.progressUpdatesForServer) {
      void pushProgressToServer(p.id, p.chapterIndex, p.wordIndex, p.updatedAt);
    }
    for (const b of plan.bookmarksUpdatesForServer) {
      void pushBookmarksToServer(b.id, b.bookmarks, b.updatedAt);
    }
    for (const docToUpload of plan.docsToUpload) {
      void pushDocumentToServer(docToUpload);
    }

    setSyncStatus('synced');
  }, []);

  // Load saved library + sync with server on boot
  useEffect(() => {
    void listSavedDocuments().then((docs) => {
      setRecentDocs(docs);
      void syncWithServer();
    });
  }, [syncWithServer]);

  // Re-sync automatically when returning to the Home screen (e.g. picking up phone after laptop)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !activeDocIdRef.current) {
        void syncWithServer();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [syncWithServer]);

  const refreshConnection = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const status = await fetchHealth(prefs.kokoroBaseUrl);
      setHealth(status);
      if (status.ok) {
        const vRes = await fetchVoices(prefs.kokoroBaseUrl);
        setVoices(vRes.voices);
      }
    } catch (err) {
      setHealth({
        ok: false,
        baseUrl: prefs.kokoroBaseUrl,
        error: err instanceof Error ? err.message : 'Unable to reach local API',
      });
    } finally {
      setCheckingHealth(false);
    }
  }, [prefs.kokoroBaseUrl]);

  useEffect(() => {
    void refreshConnection();
  }, [refreshConnection]);

  const handleUpdatePrefs = useCallback((patch: Partial<ReaderPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      const updatedAt = savePreferences(next);
      if (prefsPushTimerRef.current) clearTimeout(prefsPushTimerRef.current);
      prefsPushTimerRef.current = setTimeout(() => {
        void pushPreferencesToServer(next, updatedAt);
      }, 350);
      return next;
    });
  }, []);

  const handleOpenDocument = useCallback(
    async (doc: SavedDocument, autoStart: boolean, isNew = true) => {
      if (isNew) {
        const withHash: SavedDocument = {
          ...doc,
          contentHash: doc.contentHash || computeDocumentHash(doc),
          updatedAt: Date.now(),
        };
        setAutoStartPlayback(autoStart);
        setActiveDoc(withHash);
        await upsertSavedDocument(withHash);
        void pushDocumentToServer(withHash);
        return;
      }

      // If this book was synced from another device as a lightweight summary, fetch its full chapters on demand
      if (doc.isSummaryOnly || doc.chapters.length === 0) {
        setOpeningDocId(doc.id);
        try {
          const fullDoc = await fetchSyncedDocument(doc.id);
          if (!fullDoc || fullDoc.chapters.length === 0) {
            return;
          }
          const merged: SavedDocument = {
            ...fullDoc,
            currentChapterIndex: doc.currentChapterIndex,
            currentWordIndex: doc.currentWordIndex,
            bookmarks: doc.bookmarks ?? fullDoc.bookmarks ?? [],
            updatedAt: Math.max(fullDoc.updatedAt || 0, doc.updatedAt || 0),
          };
          await upsertSavedDocument(merged);
          setAutoStartPlayback(autoStart);
          setActiveDoc(merged);
        } finally {
          setOpeningDocId(null);
        }
        return;
      }

      setAutoStartPlayback(autoStart);
      setActiveDoc(doc);
      const updatedAt = saveDocumentProgress(
        doc.id,
        doc.currentChapterIndex,
        doc.currentWordIndex,
      );
      void pushProgressToServer(
        doc.id,
        doc.currentChapterIndex,
        doc.currentWordIndex,
        updatedAt,
      );
    },
    [],
  );

  const handleProgressChange = useCallback(
    (chapterIndex: number, wordIndex: number) => {
      if (!activeDoc) return;
      // Fast O(1) local progress write + tiny keepalive server PATCH
      const updatedAt = saveDocumentProgress(activeDoc.id, chapterIndex, wordIndex);
      void pushProgressToServer(activeDoc.id, chapterIndex, wordIndex, updatedAt);
    },
    [activeDoc],
  );

  const handleUpdateBookmarks = useCallback(
    (bookmarks: DocumentBookmark[]) => {
      setActiveDoc((prev) => {
        if (!prev) return prev;
        const updatedAt = saveDocumentBookmarks(prev.id, bookmarks);
        void pushBookmarksToServer(prev.id, bookmarks, updatedAt);
        return { ...prev, bookmarks, updatedAt };
      });
    },
    [],
  );

  const handleEditChapter = useCallback(
    (chapterIndex: number, newTitle: string, newRawText: string) => {
      setActiveDoc((prev) => {
        if (!prev) return prev;
        const target = prev.chapters[chapterIndex];
        if (!target) return prev;

        const isMd = prev.sourceType === 'md';
        const { blocks } = parseTextOrMarkdownToBlocks(newRawText, isMd);
        const rebuiltChapter = buildChapterFromBlocks(
          target.id,
          newTitle,
          newRawText,
          blocks,
        );

        const nextChapters = prev.chapters.map((ch, i) =>
          i === chapterIndex ? rebuiltChapter : ch,
        );
        const nextWordIndex = Math.min(
          prev.currentWordIndex,
          Math.max(0, rebuiltChapter.totalWords - 1),
        );

        const updated: SavedDocument = {
          ...prev,
          title: prev.chapters.length === 1 ? newTitle : prev.title,
          chapters: nextChapters,
          currentWordIndex: nextWordIndex,
          updatedAt: Date.now(),
        };
        updated.contentHash = computeDocumentHash(updated);

        void upsertSavedDocument(updated).then(async () => {
          void pushDocumentToServer(updated);
          setRecentDocs(await listSavedDocuments());
        });
        return updated;
      });
    },
    [],
  );

  const handlePasteNextChapter = useCallback(async (rawText: string) => {
    const nextDoc = createDocumentFromPaste(rawText);
    nextDoc.contentHash = computeDocumentHash(nextDoc);
    setAutoStartPlayback(true);
    setActiveDoc(nextDoc);
    await upsertSavedDocument(nextDoc);
    void pushDocumentToServer(nextDoc);
    setRecentDocs(await listSavedDocuments());
  }, []);

  const handleDeleteDocument = useCallback(async (id: string) => {
    await deleteSavedDocument(id);
    setRecentDocs((prev) => prev.filter((d) => d.id !== id));
    void deleteDocumentFromServer(id);
  }, []);

  const handleClearLibrary = useCallback(async () => {
    await clearAllSavedDocuments();
    setRecentDocs([]);
    void clearDocumentsOnServer();
  }, []);

  return (
    <>
      {activeDoc ? (
        <ReaderView
          key={activeDoc.id}
          document={activeDoc}
          prefs={prefs}
          voices={voices}
          autoStart={autoStartPlayback}
          onUpdatePrefs={handleUpdatePrefs}
          onProgressChange={handleProgressChange}
          onUpdateBookmarks={handleUpdateBookmarks}
          onEditChapter={handleEditChapter}
          onPasteNextChapter={(text) => void handlePasteNextChapter(text)}
          onOpenSettings={() => setSettingsOpen(true)}
          onClose={() => {
            setActiveDoc(null);
            setAutoStartPlayback(false);
            void syncWithServer();
          }}
        />
      ) : (
        <IngestView
          recentDocs={recentDocs}
          prefs={prefs}
          health={health}
          checkingHealth={checkingHealth}
          openingDocId={openingDocId}
          onRefreshConnection={() => void refreshConnection()}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenDocument={(doc, auto, isNew) => void handleOpenDocument(doc, auto, isNew)}
          onDeleteDocument={(id) => void handleDeleteDocument(id)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          prefs={prefs}
          voices={voices}
          health={health}
          checkingHealth={checkingHealth}
          savedDocsCount={recentDocs.length}
          syncStatus={syncStatus}
          onSyncNow={() => void syncWithServer()}
          onChange={handleUpdatePrefs}
          onRefreshConnection={() => void refreshConnection()}
          onClearLibrary={() => void handleClearLibrary()}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </>
  );
}
