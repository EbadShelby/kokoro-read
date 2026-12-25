import type { KokoroVoiceInfo } from '../../shared/types';

export const FALLBACK_VOICES: KokoroVoiceInfo[] = [
  // US English — Female
  { id: 'af_heart', name: 'af_heart', overallGrade: 'A' },
  { id: 'af_bella', name: 'af_bella', overallGrade: 'A-' },
  { id: 'af_alloy', name: 'af_alloy', overallGrade: 'C' },
  { id: 'af_aoede', name: 'af_aoede', overallGrade: 'C+' },
  { id: 'af_jessica', name: 'af_jessica', overallGrade: 'D' },
  { id: 'af_kore', name: 'af_kore', overallGrade: 'C+' },
  { id: 'af_nicole', name: 'af_nicole', overallGrade: 'B-' },
  { id: 'af_nova', name: 'af_nova', overallGrade: 'C' },
  { id: 'af_river', name: 'af_river', overallGrade: 'D' },
  { id: 'af_sarah', name: 'af_sarah', overallGrade: 'C+' },
  { id: 'af_sky', name: 'af_sky', overallGrade: 'C-' },
  // US English — Male
  { id: 'am_michael', name: 'am_michael', overallGrade: 'C+' },
  { id: 'am_adam', name: 'am_adam', overallGrade: 'F+' },
  { id: 'am_echo', name: 'am_echo', overallGrade: 'D' },
  { id: 'am_eric', name: 'am_eric', overallGrade: 'D' },
  { id: 'am_fenrir', name: 'am_fenrir', overallGrade: 'C+' },
  { id: 'am_liam', name: 'am_liam', overallGrade: 'D' },
  { id: 'am_onyx', name: 'am_onyx', overallGrade: 'D' },
  { id: 'am_puck', name: 'am_puck', overallGrade: 'C+' },
  { id: 'am_santa', name: 'am_santa', overallGrade: 'D-' },
  // UK English — Female
  { id: 'bf_alice', name: 'bf_alice', overallGrade: 'D' },
  { id: 'bf_emma', name: 'bf_emma', overallGrade: 'B-' },
  { id: 'bf_isabella', name: 'bf_isabella', overallGrade: 'C' },
  { id: 'bf_lily', name: 'bf_lily', overallGrade: 'D' },
  // UK English — Male
  { id: 'bm_daniel', name: 'bm_daniel', overallGrade: 'D' },
  { id: 'bm_fable', name: 'bm_fable', overallGrade: 'C' },
  { id: 'bm_george', name: 'bm_george', overallGrade: 'C' },
  { id: 'bm_lewis', name: 'bm_lewis', overallGrade: 'D+' },
];

export interface VoiceGroup {
  key: string;
  label: string;
  voices: KokoroVoiceInfo[];
}

export function isEnglishVoiceId(id: string): boolean {
  const prefix = id.slice(0, 3).toLowerCase();
  return prefix === 'af_' || prefix === 'am_' || prefix === 'bf_' || prefix === 'bm_';
}

function getVoiceGroupMeta(id: string): { key: string; label: string; order: number } {
  const prefix = id.slice(0, 3).toLowerCase();
  switch (prefix) {
    case 'af_':
      return { key: 'af', label: 'US English · Female', order: 0 };
    case 'am_':
      return { key: 'am', label: 'US English · Male', order: 1 };
    case 'bf_':
      return { key: 'bf', label: 'UK English · Female', order: 2 };
    case 'bm_':
      return { key: 'bm', label: 'UK English · Male', order: 3 };
    case 'ef_':
    case 'em_':
      return { key: 'es', label: 'Spanish', order: 4 };
    case 'ff_':
    case 'fm_':
      return { key: 'fr', label: 'French', order: 5 };
    case 'hf_':
    case 'hm_':
      return { key: 'hi', label: 'Hindi', order: 6 };
    case 'if_':
    case 'im_':
      return { key: 'it', label: 'Italian', order: 7 };
    case 'jf_':
    case 'jm_':
      return { key: 'ja', label: 'Japanese', order: 8 };
    case 'pf_':
    case 'pm_':
      return { key: 'pt', label: 'Portuguese', order: 9 };
    case 'zf_':
    case 'zm_':
      return { key: 'zh', label: 'Mandarin Chinese', order: 10 };
    default:
      return { key: 'other', label: 'Other Voices', order: 11 };
  }
}

function capitalize(word: string): string {
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : '';
}

function formatCleanVoiceName(voice: KokoroVoiceInfo): string {
  const match = voice.id.match(/^([a-z]{2})_(.+)$/i);
  if (!match) return voice.name;
  const raw = match[2];

  // Legacy v0 voices: "v0" -> "Default (v0)", "v0adam" -> "Adam (v0)"
  if (raw.toLowerCase() === 'v0') {
    return 'Default (v0)';
  }
  const v0Match = raw.match(/^v0(.+)$/i);
  if (v0Match) {
    return `${capitalize(v0Match[1])} (v0)`;
  }

  // Inno variant voices: "amelia_inno" -> "Amelia (Inno)"
  const innoMatch = raw.match(/^(.+)_inno$/i);
  if (innoMatch) {
    const base = innoMatch[1].split('_').map(capitalize).join(' ');
    return `${base} (Inno)`;
  }

  return raw.split('_').map(capitalize).join(' ');
}

export function formatVoiceLabel(
  voice: KokoroVoiceInfo,
  showVoiceDetails: boolean,
): string {
  const cleanName = formatCleanVoiceName(voice);
  if (!showVoiceDetails) {
    return cleanName;
  }
  const gradeSuffix = voice.overallGrade ? ` (${voice.overallGrade})` : '';
  return `${cleanName} · ${voice.id}${gradeSuffix}`;
}

export function getGroupedVoices(
  voices: KokoroVoiceInfo[],
  options: { includeOtherLanguages: boolean; alwaysIncludeIds?: string[] },
): VoiceGroup[] {
  const source = voices.length > 0 ? voices : FALLBACK_VOICES;
  const keepSet = new Set((options.alwaysIncludeIds ?? []).filter(Boolean));

  const filtered = options.includeOtherLanguages
    ? source
    : source.filter((v) => isEnglishVoiceId(v.id) || keepSet.has(v.id));

  const buckets = new Map<
    string,
    { label: string; order: number; voices: KokoroVoiceInfo[] }
  >();

  for (const voice of filtered) {
    const meta = getVoiceGroupMeta(voice.id);
    const existing = buckets.get(meta.key);
    if (existing) {
      existing.voices.push(voice);
    } else {
      buckets.set(meta.key, {
        label: meta.label,
        order: meta.order,
        voices: [voice],
      });
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[1].order - b[1].order)
    .map(([key, val]) => ({ key, label: val.label, voices: val.voices }));
}
