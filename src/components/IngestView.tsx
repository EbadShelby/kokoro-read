import {
  ChevronRight,
  ClipboardPaste,
  Download,
  FileText,
  Loader2,
  Play,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  KokoroHealthResponse,
  ReaderPreferences,
  SavedDocument,
} from '../../shared/types';
import { createDocumentFromPaste, parseUploadedFile } from '../lib/parseDocument';
import {
  getDocumentChapterCount,
  getDocumentProgressPercent,
  getDocumentTotalWords,
} from '../lib/progress';
import { SAMPLE_STORY } from '../lib/sampleText';
import { usePwaInstall } from '../lib/usePwaInstall';
import { LibraryModal } from './LibraryModal';
import { Logo } from './Logo';

interface IngestViewProps {
  recentDocs: SavedDocument[];
  prefs: ReaderPreferences;
  health: KokoroHealthResponse | null;
  checkingHealth: boolean;
  openingDocId?: string | null;
  onRefreshConnection: () => void;
  onOpenSettings: () => void;
  onOpenDocument: (doc: SavedDocument, autoStart: boolean, isNew?: boolean) => void;
  onDeleteDocument: (id: string) => void;
}

function estimateWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export function IngestView({
  recentDocs,
  prefs,
  health,
  checkingHealth,
  openingDocId = null,
  onRefreshConnection,
  onOpenSettings,
  onOpenDocument,
  onDeleteDocument,
}: IngestViewProps) {
  const [text, setText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dragDepthRef = useRef(0);
  const { canInstall, promptInstall } = usePwaInstall();

  const visibleRecentDocs = recentDocs.slice(0, 4);
  const remainingDocsCount = Math.max(0, recentDocs.length - 4);

  const wordCount = estimateWords(text);
  const readMins =
    wordCount === 0
      ? null
      : Math.max(1, Math.round(wordCount / (165 * Math.max(0.5, prefs.speed))));

  // Allow Ctrl+V anywhere on the screen even if textarea isn't focused
  useEffect(() => {
    const onGlobalPaste = (e: ClipboardEvent) => {
      if (document.activeElement === textareaRef.current) return;
      const pasted = e.clipboardData?.getData('text/plain');
      if (pasted && pasted.trim()) {
        e.preventDefault();
        setText(pasted);
        setError(null);
        textareaRef.current?.focus();
      }
    };
    window.addEventListener('paste', onGlobalPaste);
    return () => window.removeEventListener('paste', onGlobalPaste);
  }, []);

  const handleStartReading = (autoPlay: boolean) => {
    if (!text.trim()) return;
    setError(null);
    const doc = createDocumentFromPaste(text);
    onOpenDocument(doc, autoPlay, true);
  };

  const handlePasteClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setError('Clipboard is empty.');
        return;
      }
      setText(clip);
      setError(null);
    } catch {
      setError('Clipboard access blocked. Press Ctrl+V directly inside the box.');
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setParsingFile(true);
    setError(null);
    try {
      const doc = await parseUploadedFile(file);
      onOpenDocument(doc, false, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse file.');
    } finally {
      setParsingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div
      className="reader-scroll relative flex h-full flex-col overflow-x-hidden overflow-y-auto"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-ui)' }}
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDragging(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDragging(false);
        void handleFiles(e.dataTransfer.files);
      }}
    >
      {/* Drag & Drop Full-Window Overlay */}
      {isDragging && (
        <div
          onClick={() => {
            dragDepthRef.current = 0;
            setIsDragging(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center backdrop-blur-xs"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
        >
          <div
            className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed px-14 py-12 text-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--accent)',
            }}
          >
            <Upload className="h-10 w-10" style={{ color: 'var(--accent)' }} />
            <div className="text-lg font-medium">Drop to start reading</div>
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Supports .txt, .md, .epub, and .pdf
            </div>
          </div>
        </div>
      )}

      {/* Top Navigation */}
      <header
        className="border-b px-4 py-3.5 sm:px-6 sm:py-4"
        style={{
          backgroundColor: 'var(--bg-header)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <Logo className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight">Kokoro Read</h1>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Instant read-along TTS with live word tracking
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {canInstall && (
              <button
                type="button"
                onClick={() => void promptInstall()}
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition hover:opacity-85"
                style={{
                  borderColor: 'var(--accent)',
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
                title="Install Kokoro Read as a full-screen app"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Install app</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenSettings}
              className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Open settings"
              title="Settings"
            >
              <Settings className="h-5 w-5 stroke-[1.75]" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-6">
        {/* Helpful Offline Hint */}
        {health !== null && !health.ok && (
          <div
            className="mb-5 flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-xs"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.08)',
              borderColor: 'rgba(245, 158, 11, 0.25)',
              color: 'var(--text-ui)',
            }}
          >
            <div>
              <div className="font-medium text-amber-300">
                Kokoro-FastAPI not detected at <code className="font-mono">{prefs.kokoroBaseUrl}</code>
              </div>
              <p className="mt-1 opacity-85">
                Start the container in this project directory with{' '}
                <code className="rounded bg-black/30 px-1.5 py-0.5 font-mono">
                  docker compose up -d
                </code>{' '}
                and retry.
              </p>
            </div>
            <button
              type="button"
              onClick={onRefreshConnection}
              disabled={checkingHealth}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium text-amber-300 transition hover:bg-amber-500/10 disabled:opacity-50"
              style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }}
            >
              <RefreshCw className={`h-3 w-3 ${checkingHealth ? 'animate-spin' : ''}`} />
              <span>{checkingHealth ? 'Checking…' : 'Retry'}</span>
            </button>
          </div>
        )}

        {/* Quick Paste + Upload Card */}
        <section
          className="rounded-3xl border p-4 sm:p-5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePasteClipboard()}
                className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:opacity-85"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-ui)',
                }}
              >
                <ClipboardPaste className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                <span>Paste clipboard</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsingFile}
                className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:opacity-85 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-ui)',
                }}
              >
                <Upload className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                <span>{parsingFile ? 'Opening file…' : 'Upload file'}</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.markdown,.epub,.pdf,text/plain,text/markdown,application/epub+zip,application/pdf"
                className="hidden"
                onChange={(e) => void handleFiles(e.target.files)}
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setText(SAMPLE_STORY);
                setError(null);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium transition hover:opacity-80"
              style={{ color: 'var(--accent)' }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Load sample</span>
            </button>
          </div>

          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && text.trim()) {
                e.preventDefault();
                handleStartReading(true);
              }
            }}
            rows={6}
            placeholder="Paste text or Markdown here, or upload a .txt, .md, .epub, or .pdf file..."
            className="reader-scroll min-h-[140px] w-full resize-y rounded-2xl border p-3.5 text-[15px] leading-relaxed outline-none transition focus:border-[var(--accent)] sm:min-h-[195px] sm:p-4"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-ui)',
            }}
          />

          {error && (
            <div className="mt-2.5 text-xs text-red-400">{error}</div>
          )}

          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {wordCount > 0 ? (
                <span>
                  {wordCount.toLocaleString()} words · ~{readMins} min read
                  <span className="ml-2 hidden opacity-65 sm:inline">(Ctrl+Enter to play)</span>
                </span>
              ) : (
                <>
                  <span className="hidden sm:inline">
                    Tip: Press Ctrl+V anywhere on this screen to paste instantly
                  </span>
                  <span className="sm:hidden">
                    Paste text or upload a file to start listening
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {text.trim() && (
                <button
                  type="button"
                  onClick={() => handleStartReading(false)}
                  className="rounded-full border px-4 py-2 text-xs font-medium transition hover:opacity-85"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-ui)',
                  }}
                >
                  Open Reader
                </button>
              )}
              <button
                type="button"
                disabled={!text.trim()}
                onClick={() => handleStartReading(true)}
                className="inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-medium transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-contrast)',
                }}
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Read Aloud</span>
              </button>
            </div>
          </div>
        </section>

        {/* Recent Reads (top 4 in a 2x2 grid + View all modal for the rest) */}
        {visibleRecentDocs.length > 0 && (
          <section className="mt-6">
            <h2
              className="mb-3 text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Continue Reading
            </h2>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {visibleRecentDocs.map((doc) => {
                const words = getDocumentTotalWords(doc);
                const pct = getDocumentProgressPercent(doc);
                const chapterCount = getDocumentChapterCount(doc);
                const isOpening = openingDocId === doc.id;
                return (
                  <div
                    key={doc.id}
                    onClick={() => {
                      if (!openingDocId) onOpenDocument(doc, false, false);
                    }}
                    className="group relative flex min-w-0 cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border p-3.5 transition hover:border-[var(--accent)]"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: isOpening ? 'var(--accent)' : 'var(--border-subtle)',
                      opacity: openingDocId && !isOpening ? 0.6 : 1,
                    }}
                  >
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">{doc.title}</span>
                          {isOpening && (
                            <Loader2
                              className="h-3.5 w-3.5 shrink-0 animate-spin"
                              style={{ color: 'var(--accent)' }}
                            />
                          )}
                        </div>
                        <div
                          className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <span className="inline-flex items-center gap-1 uppercase">
                            <FileText className="h-3 w-3" />
                            {doc.sourceType}
                          </span>
                          <span>·</span>
                          <span>{words.toLocaleString()} words</span>
                          <span>·</span>
                          <span>{formatRelativeTime(doc.updatedAt)}</span>
                          {chapterCount > 1 && (
                            <>
                              <span>·</span>
                              <span>
                                Ch {doc.currentChapterIndex + 1}/{chapterCount}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteDocument(doc.id);
                        }}
                        className="shrink-0 rounded-lg p-1.5 opacity-65 transition hover:bg-red-500/15 hover:text-red-400 sm:opacity-0 sm:group-hover:opacity-100"
                        style={{ color: 'var(--text-muted)' }}
                        aria-label={`Delete ${doc.title}`}
                        title="Remove from recent reads"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-3 flex items-center gap-2.5">
                      <div
                        className="h-1 flex-1 overflow-hidden rounded-full"
                        style={{ backgroundColor: 'var(--bg-canvas)' }}
                      >
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: 'var(--accent)',
                          }}
                        />
                      </div>
                      <span
                        className="font-mono text-[11px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {pct}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {remainingDocsCount > 0 && (
              <div className="mt-3.5 flex justify-center">
                <button
                  type="button"
                  onClick={() => setLibraryOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-muted)',
                  }}
                >
                  <span>
                    View all reads ({recentDocs.length})
                  </span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </section>
        )}
      </main>

      {libraryOpen && (
        <LibraryModal
          docs={recentDocs}
          onOpenDocument={(doc) => onOpenDocument(doc, false, false)}
          onDeleteDocument={onDeleteDocument}
          onClose={() => setLibraryOpen(false)}
        />
      )}
    </div>
  );
}
