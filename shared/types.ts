export interface KokoroWordTimestamp {
  word: string;
  start: number;
  end: number;
}

export interface TtsRequest {
  text: string;
  voice: string;
  speed: number;
  format?: 'mp3' | 'wav' | 'opus';
}

export interface TtsResponse {
  audioBase64: string;
  mimeType: string;
  timestamps: KokoroWordTimestamp[];
  timingSource: 'kokoro' | 'estimated';
}

export interface KokoroHealthResponse {
  ok: boolean;
  baseUrl: string;
  voicesCount?: number;
  error?: string;
}

export interface KokoroVoiceInfo {
  id: string;
  name: string;
  overallGrade?: string;
  targetQuality?: string;
  trainingDuration?: string;
}

export interface VoicesResponse {
  voices: KokoroVoiceInfo[];
  defaultVoice?: string;
  baseUrl: string;
}

export type DocumentBlockKind =
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'paragraph'
  | 'quote';

export interface DisplayToken {
  globalIndex: number;
  text: string;
  trailingSpace: string;
  italic?: boolean;
  bold?: boolean;
}

export interface TextChunk {
  id: number;
  blockIndex: number;
  ttsText: string;
  tokens: DisplayToken[];
  startWordIndex: number;
  endWordIndex: number;
  pauseAfterMs: number;
}

export interface DocumentBlock {
  index: number;
  kind: DocumentBlockKind;
  chunkIds: number[];
}

export interface ChapterContent {
  id: string;
  title: string;
  rawText: string;
  blocks: DocumentBlock[];
  chunks: TextChunk[];
  totalWords: number;
}

export type SourceType = 'paste' | 'txt' | 'md' | 'epub' | 'pdf';

export interface DocumentBookmark {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  wordIndex: number;
  snippet: string;
  createdAt: number;
}

export interface SavedDocument {
  id: string;
  title: string;
  sourceType: SourceType;
  fileName?: string;
  contentHash?: string;
  createdAt: number;
  updatedAt: number;
  chapters: ChapterContent[];
  currentChapterIndex: number;
  currentWordIndex: number;
  bookmarks?: DocumentBookmark[];
  /** Present on lightweight synced summaries before full chapters are fetched */
  isSummaryOnly?: boolean;
  totalWordsHint?: number;
  chapterCountHint?: number;
  chapterWordCountsHint?: number[];
}

export interface SyncDocumentSummary {
  id: string;
  title: string;
  sourceType: SourceType;
  fileName?: string;
  contentHash?: string;
  createdAt: number;
  updatedAt: number;
  currentChapterIndex: number;
  currentWordIndex: number;
  totalWords: number;
  chapterCount: number;
  chapterWordCounts: number[];
  bookmarks: DocumentBookmark[];
}

export interface SyncStateResponse {
  preferences: ReaderPreferences | null;
  preferencesUpdatedAt: number;
  documents: SyncDocumentSummary[];
  deletedIds: Record<string, number>;
}

export type ReaderTheme =
  | 'warm-dark'
  | 'amoled'
  | 'sepia'
  | 'light'
  | 'catppuccin-mocha'
  | 'catppuccin-macchiato'
  | 'catppuccin-frappe'
  | 'catppuccin-latte'
  | 'dracula'
  | 'nord'
  | 'gruvbox-dark'
  | 'gruvbox-light';
export type HighlightMode = 'cumulative' | 'active-word' | 'focus-sentence';
export type FontFamily =
  | 'sans'
  | 'lexend'
  | 'hyperlegible'
  | 'source-sans'
  | 'literata'
  | 'serif'
  | 'merriweather'
  | 'newsreader'
  | 'garamond'
  | 'mono';

export interface PronunciationRule {
  id: string;
  from: string;
  to: string;
  replaceDisplay?: boolean;
  caseSensitive?: boolean;
  enabled: boolean;
}

export interface ReaderPreferences {
  kokoroBaseUrl: string;
  voice: string;
  blendEnabled: boolean;
  blendVoice: string;
  blendRatio: number;
  speed: number;
  paragraphPauseMs: number;
  highlightMode: HighlightMode;
  theme: ReaderTheme;
  fontFamily: FontFamily;
  fontSize: number;
  lineHeight: number;
  maxWidth: number;
  autoScroll: boolean;
  autoAdvanceChapter: boolean;
  ignoreSymbols: boolean;
  showVoiceDetails: boolean;
  showOtherLanguages: boolean;
  pronunciationRules: PronunciationRule[];
}

export interface AlignedWordTiming {
  globalIndex: number;
  start: number;
  end: number;
}
