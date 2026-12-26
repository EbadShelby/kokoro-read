import { FileText, Search, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SavedDocument, SourceType } from '../../shared/types';
import {
  getDocumentChapterCount,
  getDocumentProgressPercent,
  getDocumentTotalWords,
} from '../lib/progress';
import { Logo } from './Logo';

interface LibraryModalProps {
  docs: SavedDocument[];
  onOpenDocument: (doc: SavedDocument) => void;
  onDeleteDocument: (id: string) => void;
  onClose: () => void;
}

type FilterTab = 'all' | SourceType;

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

export function LibraryModal({
  docs,
  onOpenDocument,
  onDeleteDocument,
  onClose,
}: LibraryModalProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    // Only auto-focus search on desktop pointers so mobile doesn't pop up the keyboard immediately
    if (window.matchMedia('(pointer: fine)').matches) {
      searchInputRef.current?.focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const availableTypes = useMemo(() => {
    const types = new Set<SourceType>();
    for (const d of docs) types.add(d.sourceType);
    return Array.from(types);
  }, [docs]);

  const filteredDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((doc) => {
      if (filter !== 'all' && doc.sourceType !== filter) return false;
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        (doc.fileName?.toLowerCase().includes(q) ?? false) ||
        doc.sourceType.toLowerCase().includes(q)
      );
    });
  }, [docs, filter, query]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 backdrop-blur-xs sm:p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}
      onClick={onClose}
    >
      <div
        className="animate-popover-in flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border sm:max-h-[84dvh] sm:rounded-3xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)',
          color: 'var(--text-ui)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <Logo className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="text-base font-semibold tracking-tight">Reading Library</h2>
            <span
              className="rounded-full px-2 py-0.5 font-mono text-xs"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                color: 'var(--text-muted)',
              }}
            >
              {docs.length}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Close library"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Filter Row */}
        <div
          className="space-y-2.5 border-b px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="flex items-center gap-2.5 rounded-xl border px-3 py-2 focus-within:border-[var(--accent)]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search past reads by title or filename…"
              className="w-full bg-transparent text-sm outline-none"
              style={{ color: 'var(--text-ui)' }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="rounded p-0.5 hover:bg-white/10"
                style={{ color: 'var(--text-muted)' }}
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {availableTypes.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {(['all', ...availableTypes] as FilterTab[]).map((tab) => {
                const active = filter === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilter(tab)}
                    className="rounded-full px-3 py-1 text-xs font-medium uppercase tracking-wide transition"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                      color: active ? 'var(--accent)' : 'var(--text-muted)',
                      border: `1px solid ${active ? 'var(--accent)' : 'var(--border-subtle)'}`,
                    }}
                  >
                    {tab}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Scrollable List */}
        <div className="reader-scroll overscroll-contain flex-1 overflow-y-auto p-3 sm:p-4">
          {filteredDocs.length === 0 ? (
            <div
              className="py-12 text-center text-sm"
              style={{ color: 'var(--text-muted)' }}
            >
              No matching reads found.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredDocs.map((doc) => {
                const words = getDocumentTotalWords(doc);
                const pct = getDocumentProgressPercent(doc);
                const chapterCount = getDocumentChapterCount(doc);
                return (
                  <div
                    key={doc.id}
                    onClick={() => {
                      onClose();
                      onOpenDocument(doc);
                    }}
                    className="group flex cursor-pointer items-center justify-between gap-4 rounded-2xl border px-4 py-3 transition hover:border-[var(--accent)]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{doc.title}</div>
                      <div
                        className="mt-1 flex flex-wrap items-center gap-2 text-[11px]"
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

                    <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                      <span
                        className="font-mono text-[11px] sm:hidden"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {pct}%
                      </span>
                      <div className="hidden w-20 items-center gap-2 sm:flex">
                        <div
                          className="h-1 flex-1 overflow-hidden rounded-full"
                          style={{ backgroundColor: 'var(--bg-surface-hover)' }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: 'var(--accent)',
                            }}
                          />
                        </div>
                        <span
                          className="w-8 text-right font-mono text-[11px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {pct}%
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteDocument(doc.id);
                        }}
                        className="rounded-lg p-1.5 opacity-60 transition hover:bg-red-500/15 hover:text-red-400 hover:opacity-100"
                        style={{ color: 'var(--text-muted)' }}
                        aria-label={`Delete ${doc.title}`}
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
