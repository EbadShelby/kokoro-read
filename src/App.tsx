import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DocumentBookmark,
  KokoroHealthResponse,
  KokoroVoiceInfo,
  ReaderPreferences,
  SavedDocument,
} from '../shared/types';
import { IngestView } from './components/IngestView';
import { ReaderView, type RemoteSyncPosition } from './components/ReaderView';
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
  getDocumentProgress,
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
  findMatchingServerSummary,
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
  const [remoteSyncPosition, setRemoteSyncPosition] =
    useState<RemoteSyncPosition | null>(null);

  const prefsPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeDocRef = useRef<SavedDocument | null>(null);
  activeDocRef.current = activeDoc;
  const lastAutoSyncAtRef = useRef<number>(0);
  const reuploadingDocIdsRef = useRef<Set<string>>(new Set());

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
      void pushPreferencesToServer(currentPrefs, pushTs, { live: false }).then((res) => {
        if (res.ok && typeof res.updatedAt === 'number') {
          savePreferences(currentPrefs, res.updatedAt);
        }
      });
    }

    // Snapshot active document's current local timestamp BEFORE applying reconciled progress
    const currentActive = activeDocRef.current;
    const activeLocalTs = currentActive
      ? Math.max(
          currentActive.updatedAt || 0,
          getDocumentProgress(currentActive.id)?.updatedAt || 0,
        )
      : 0;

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
      void pushProgressToServer(p.id, p.chapterIndex, p.wordIndex, p.updatedAt, {
        live: false,
      });
    }
    for (const b of plan.bookmarksUpdatesForServer) {
      void pushBookmarksToServer(b.id, b.bookmarks, b.updatedAt, { live: false });
    }
    for (const docToUpload of plan.docsToUpload) {
      void pushDocumentToServer(docToUpload);
    }

    // 3. If a book is currently open in ReaderView, pull newer position & bookmarks from server
    if (currentActive) {
      const remoteSummary = findMatchingServerSummary(
        currentActive,
        serverState.documents,
      );
      if (remoteSummary && remoteSummary.updatedAt > activeLocalTs) {
        saveDocumentProgress(
          currentActive.id,
          remoteSummary.currentChapterIndex,
          remoteSummary.currentWordIndex,
          remoteSummary.updatedAt,
        );
        if (
          JSON.stringify(remoteSummary.bookmarks ?? []) !==
          JSON.stringify(currentActive.bookmarks ?? [])
        ) {
          saveDocumentBookmarks(
            currentActive.id,
            remoteSummary.bookmarks ?? [],
            remoteSummary.updatedAt,
          );
        }
        setActiveDoc((prev) =>
          prev && prev.id === currentActive.id
            ? {
                ...prev,
                currentChapterIndex: remoteSummary.currentChapterIndex,
                currentWordIndex: remoteSummary.currentWordIndex,
                updatedAt: remoteSummary.updatedAt,
                bookmarks: remoteSummary.bookmarks ?? prev.bookmarks ?? [],
              }
            : prev,
        );
        setRemoteSyncPosition({
          chapterIndex: remoteSummary.currentChapterIndex,
          wordIndex: remoteSummary.currentWordIndex,
          updatedAt: remoteSummary.updatedAt,
        });
      }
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

  // Re-sync automatically when returning to the app on Home OR inside ReaderView
  // (listens to both visibilitychange and window focus for mobile PWAs and desktop WMs)
  useEffect(() => {
    const triggerAutoSync = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastAutoSyncAtRef.current < 2000) return;
      lastAutoSyncAtRef.current = now;
      void syncWithServer();
    };
    document.addEventListener('visibilitychange', triggerAutoSync);
    window.addEventListener('focus', triggerAutoSync);
    return () => {
      document.removeEventListener('visibilitychange', triggerAutoSync);
      window.removeEventListener('focus', triggerAutoSync);
    };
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
        void pushPreferencesToServer(next, updatedAt, { live: true }).then((res) => {
          if (res.ok && typeof res.updatedAt === 'number') {
            savePreferences(next, res.updatedAt);
          }
        });
      }, 350);
      return next;
    });
  }, []);

  const handleOpenDocument = useCallback(
    async (doc: SavedDocument, autoStart: boolean, isNew = true) => {
      setRemoteSyncPosition(null);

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
          const serverIsNewer = (fullDoc.updatedAt || 0) >= (doc.updatedAt || 0);
          const merged: SavedDocument = {
            ...fullDoc,
            currentChapterIndex: serverIsNewer
              ? fullDoc.currentChapterIndex
              : doc.currentChapterIndex,
            currentWordIndex: serverIsNewer
              ? fullDoc.currentWordIndex
              : doc.currentWordIndex,
            bookmarks: serverIsNewer
              ? (fullDoc.bookmarks ?? doc.bookmarks ?? [])
              : (doc.bookmarks ?? fullDoc.bookmarks ?? []),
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

      // Check server for newer reading progress before opening so a stale Home screen
      // never opens at an old chapter or overwrites newer progress from another device.
      let docToOpen = doc;
      const latestState = await fetchSyncState(1200);
      if (latestState) {
        const serverMatch = findMatchingServerSummary(doc, latestState.documents);
        const localTs = Math.max(
          doc.updatedAt || 0,
          getDocumentProgress(doc.id)?.updatedAt || 0,
        );
        if (serverMatch && serverMatch.updatedAt > localTs) {
          docToOpen = {
            ...doc,
            currentChapterIndex: serverMatch.currentChapterIndex,
            currentWordIndex: serverMatch.currentWordIndex,
            updatedAt: serverMatch.updatedAt,
            bookmarks: serverMatch.bookmarks ?? doc.bookmarks ?? [],
          };
          saveDocumentProgress(
            docToOpen.id,
            docToOpen.currentChapterIndex,
            docToOpen.currentWordIndex,
            docToOpen.updatedAt,
          );
          if (serverMatch.bookmarks) {
            saveDocumentBookmarks(
              docToOpen.id,
              serverMatch.bookmarks,
              docToOpen.updatedAt,
            );
          }
        }
      }

      setAutoStartPlayback(autoStart);
      setActiveDoc(docToOpen);
    },
    [],
  );

  const handleProgressChange = useCallback(
    (chapterIndex: number, wordIndex: number) => {
      const doc = activeDocRef.current;
      if (!doc) return;
      setRemoteSyncPosition(null);
      // Fast O(1) local progress write + tiny keepalive server PATCH
      const updatedAt = saveDocumentProgress(doc.id, chapterIndex, wordIndex);
      void pushProgressToServer(doc.id, chapterIndex, wordIndex, updatedAt, {
        live: true,
      }).then((res) => {
        if (res.ok && res.summary) {
          const latestLocal = getDocumentProgress(doc.id);
          if (
            !latestLocal ||
            (latestLocal.chapterIndex === chapterIndex &&
              latestLocal.wordIndex === wordIndex)
          ) {
            saveDocumentProgress(
              doc.id,
              chapterIndex,
              wordIndex,
              res.summary.updatedAt,
            );
          }
        } else if (res.notFound && !reuploadingDocIdsRef.current.has(doc.id)) {
          reuploadingDocIdsRef.current.add(doc.id);
          void pushDocumentToServer({
            ...doc,
            currentChapterIndex: chapterIndex,
            currentWordIndex: wordIndex,
            updatedAt,
          }).then((uploadRes) => {
            if (uploadRes.ok) {
              reuploadingDocIdsRef.current.delete(doc.id);
            }
          });
        }
      });
    },
    [],
  );

  const handleUpdateBookmarks = useCallback(
    (bookmarks: DocumentBookmark[]) => {
      setActiveDoc((prev) => {
        if (!prev) return prev;
        const updatedAt = saveDocumentBookmarks(prev.id, bookmarks);
        void pushBookmarksToServer(prev.id, bookmarks, updatedAt, {
          live: true,
        }).then((res) => {
          if (res.ok && res.summary) {
            saveDocumentBookmarks(prev.id, bookmarks, res.summary.updatedAt);
          }
        });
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
          remoteSyncPosition={remoteSyncPosition}
          onUpdatePrefs={handleUpdatePrefs}
          onProgressChange={handleProgressChange}
          onUpdateBookmarks={handleUpdateBookmarks}
          onEditChapter={handleEditChapter}
          onPasteNextChapter={(text) => void handlePasteNextChapter(text)}
          onOpenSettings={() => setSettingsOpen(true)}
          onClose={() => {
            setActiveDoc(null);
            setRemoteSyncPosition(null);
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
