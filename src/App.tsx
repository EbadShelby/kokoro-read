import { useCallback, useEffect, useState } from 'react';
import type {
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
  savePreferences,
  upsertSavedDocument,
} from './lib/storage';

export default function App() {
  const [prefs, setPrefs] = useState<ReaderPreferences>(() => loadPreferences());
  const [recentDocs, setRecentDocs] = useState<SavedDocument[]>([]);
  const [activeDoc, setActiveDoc] = useState<SavedDocument | null>(null);
  const [autoStartPlayback, setAutoStartPlayback] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [health, setHealth] = useState<KokoroHealthResponse | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [voices, setVoices] = useState<KokoroVoiceInfo[]>([]);

  // Apply selected visual theme on document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme);
  }, [prefs.theme]);

  // Load saved library from IndexedDB on boot
  useEffect(() => {
    void listSavedDocuments().then(setRecentDocs);
  }, []);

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
      savePreferences(next);
      return next;
    });
  }, []);

  const handleOpenDocument = useCallback(
    async (doc: SavedDocument, autoStart: boolean) => {
      setAutoStartPlayback(autoStart);
      setActiveDoc(doc);
      await upsertSavedDocument(doc);
      setRecentDocs(await listSavedDocuments());
    },
    [],
  );

  const handleProgressChange = useCallback(
    (chapterIndex: number, wordIndex: number) => {
      setActiveDoc((prev) => {
        if (!prev) return prev;
        if (
          prev.currentChapterIndex === chapterIndex &&
          prev.currentWordIndex === wordIndex
        ) {
          return prev;
        }
        const updated: SavedDocument = {
          ...prev,
          currentChapterIndex: chapterIndex,
          currentWordIndex: wordIndex,
          updatedAt: Date.now(),
        };
        void upsertSavedDocument(updated).then(async () => {
          setRecentDocs(await listSavedDocuments());
        });
        return updated;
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
          setRecentDocs(await listSavedDocuments());
        });
        return updated;
      });
    },
    [],
  );

  const handlePasteNextChapter = useCallback(
    async (rawText: string) => {
      const nextDoc = createDocumentFromPaste(rawText);
      setAutoStartPlayback(true);
      setActiveDoc(nextDoc);
      await upsertSavedDocument(nextDoc);
      setRecentDocs(await listSavedDocuments());
    },
    [],
  );

  const handleDeleteDocument = useCallback(async (id: string) => {
    await deleteSavedDocument(id);
    setRecentDocs(await listSavedDocuments());
  }, []);

  const handleClearLibrary = useCallback(async () => {
    await clearAllSavedDocuments();
    setRecentDocs([]);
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
          onEditChapter={handleEditChapter}
          onPasteNextChapter={(text) => void handlePasteNextChapter(text)}
          onOpenSettings={() => setSettingsOpen(true)}
          onClose={() => {
            setActiveDoc(null);
            setAutoStartPlayback(false);
            void listSavedDocuments().then(setRecentDocs);
          }}
        />
      ) : (
        <IngestView
          recentDocs={recentDocs}
          prefs={prefs}
          health={health}
          checkingHealth={checkingHealth}
          onRefreshConnection={() => void refreshConnection()}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenDocument={(doc, auto) => void handleOpenDocument(doc, auto)}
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
          onChange={handleUpdatePrefs}
          onRefreshConnection={() => void refreshConnection()}
          onClearLibrary={() => void handleClearLibrary()}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </>
  );
}
