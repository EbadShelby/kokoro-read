import { describe, expect, it } from 'vitest';
import { formatVoiceLabel, getGroupedVoices } from '../voices';

describe('voice formatting & grouping', () => {
  it('shows clean minimal names by default and full IDs/grades when enabled', () => {
    const adam = { id: 'am_adam', name: 'am_adam', overallGrade: 'F+' };
    const v0Adam = { id: 'am_v0adam', name: 'am_v0adam' };
    const ameliaInno = { id: 'af_amelia_inno', name: 'af_amelia_inno' };

    expect(formatVoiceLabel(adam, false)).toBe('Adam');
    expect(formatVoiceLabel(adam, true)).toBe('Adam · am_adam (F+)');

    expect(formatVoiceLabel(v0Adam, false)).toBe('Adam (v0)');
    expect(formatVoiceLabel(v0Adam, true)).toBe('Adam (v0) · am_v0adam');

    expect(formatVoiceLabel(ameliaInno, false)).toBe('Amelia (Inno)');
  });

  it('shows English voices by default and includes other languages when enabled', () => {
    const sample = [
      { id: 'af_heart', name: 'af_heart' },
      { id: 'am_adam', name: 'am_adam' },
      { id: 'jf_alpha', name: 'jf_alpha' },
      { id: 'zf_xiaobei', name: 'zf_xiaobei' },
    ];

    const defaultGroups = getGroupedVoices(sample, { includeOtherLanguages: false });
    expect(defaultGroups.flatMap((g) => g.voices.map((v) => v.id))).toEqual([
      'af_heart',
      'am_adam',
    ]);

    const allGroups = getGroupedVoices(sample, { includeOtherLanguages: true });
    expect(allGroups.flatMap((g) => g.voices.map((v) => v.id))).toEqual([
      'af_heart',
      'am_adam',
      'jf_alpha',
      'zf_xiaobei',
    ]);

    const keepingSelected = getGroupedVoices(sample, {
      includeOtherLanguages: false,
      alwaysIncludeIds: ['jf_alpha'],
    });
    expect(keepingSelected.flatMap((g) => g.voices.map((v) => v.id))).toContain(
      'jf_alpha',
    );
  });
});
