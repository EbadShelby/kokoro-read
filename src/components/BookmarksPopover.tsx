import { Bookmark, BookmarkPlus, Trash2, X } from 'lucide-react';
import type { DocumentBookmark } from '../../shared/types';

interface BookmarksPopoverProps {
  bookmarks: DocumentBookmark[];
  isMultiChapter: boolean;
  currentChapterIndex: number;
  currentWordIndex: number;
  onAddBookmark: () => void;
  onJumpToBookmark: (bookmark: DocumentBookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onClose: () => void;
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

export function BookmarksPopover({
  bookmarks,
  isMultiChapter,
  currentChapterIndex,
  currentWordIndex,
  onAddBookmark,
  onJumpToBookmark,
  onDeleteBookmark,
  onClose,
}: BookmarksPopoverProps) {
  const sorted = [...bookmarks].sort(
    (a, b) =>
      a.chapterIndex - b.chapterIndex ||
      a.wordIndex - b.wordIndex ||
      b.createdAt - a.createdAt,
  );

  const alreadyNearCurrent = bookmarks.some(
    (b) =>
      b.chapterIndex === currentChapterIndex &&
      Math.abs(b.wordIndex - currentWordIndex) <= 12,
  );

  return (
    <div
      className="animate-sheet-in sm:animate-popover-in flex max-h-[75dvh] w-full flex-col overflow-hidden rounded-t-3xl border-t border-x text-sm sm:max-h-[calc(100dvh-6rem)] sm:w-[344px] sm:rounded-2xl sm:border"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-popover)',
        color: 'var(--text-ui)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div
        className="shrink-0 border-b px-4 pb-3 pt-2.5 sm:pt-3.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="mx-auto mb-2.5 h-1 w-9 rounded-full opacity-40 sm:hidden"
          style={{ backgroundColor: 'var(--text-muted)' }}
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium">
            <Bookmark className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <span>Bookmarks</span>
            {bookmarks.length > 0 && (
              <span
                className="rounded-full px-1.5 py-0.5 font-mono text-[11px]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  color: 'var(--text-muted)',
                }}
              >
                {bookmarks.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Close bookmarks"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Add current position */}
      <div className="shrink-0 p-3.5 pb-2">
        <button
          type="button"
          onClick={onAddBookmark}
          className="flex w-full items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium transition hover:brightness-110"
          style={{
            backgroundColor: alreadyNearCurrent ? 'var(--accent-soft)' : 'var(--accent)',
            color: alreadyNearCurrent ? 'var(--accent)' : 'var(--accent-contrast)',
            border: alreadyNearCurrent ? '1px solid var(--accent)' : 'none',
          }}
        >
          <BookmarkPlus className="h-4 w-4" />
          <span>{alreadyNearCurrent ? 'Save another bookmark here' : 'Bookmark current spot'}</span>
        </button>
      </div>

      {/* Saved Bookmarks List */}
      <div className="reader-scroll overscroll-contain flex-1 overflow-y-auto px-3.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-1.5 sm:pb-3.5">
        {sorted.length === 0 ? (
          <div
            className="py-8 text-center text-xs"
            style={{ color: 'var(--text-muted)' }}
          >
            No bookmarks yet. Save your place or a favorite scene to jump back anytime.
          </div>
        ) : (
          <div className="space-y-2">
            {sorted.map((bm) => {
              const isCurrentSpot =
                bm.chapterIndex === currentChapterIndex &&
                Math.abs(bm.wordIndex - currentWordIndex) <= 12;
              return (
                <div
                  key={bm.id}
                  onClick={() => onJumpToBookmark(bm)}
                  className="group flex cursor-pointer items-start justify-between gap-2.5 rounded-xl border p-3 transition hover:border-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: isCurrentSpot ? 'var(--accent)' : 'var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className="flex items-center gap-1.5 text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {isMultiChapter && (
                        <>
                          <span
                            className="truncate font-medium"
                            style={{ color: 'var(--accent)' }}
                          >
                            Ch {bm.chapterIndex + 1}
                          </span>
                          <span>·</span>
                        </>
                      )}
                      <span className="truncate">{bm.chapterTitle}</span>
                      <span>·</span>
                      <span className="shrink-0">{formatRelativeTime(bm.createdAt)}</span>
                    </div>
                    <p
                      className="mt-1 line-clamp-2 text-xs leading-relaxed"
                      style={{ color: 'var(--text-ui)' }}
                    >
                      “{bm.snippet}”
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteBookmark(bm.id);
                    }}
                    className="shrink-0 rounded-lg p-1.5 opacity-65 transition hover:bg-red-500/15 hover:text-red-400 sm:opacity-0 sm:group-hover:opacity-100"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label="Delete bookmark"
                    title="Delete bookmark"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
