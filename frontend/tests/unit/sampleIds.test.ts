import { describe, expect, it } from 'vitest';
import { nextInSeries } from '../../src/lib/sampleIds';

describe('nextInSeries', () => {
  it('continues the most common prefix with zero padding', () => {
    expect(nextInSeries(['BRCA_UPN01', 'BRCA_UPN02', 'BRCA_UPN05', 'BRCA_UPN-02'])).toBe('BRCA_UPN06');
  });
  it('skips IDs already used in other projects', () => {
    expect(nextInSeries(['GAL_01'], ['GAL_01', 'GAL_02'])).toBe('GAL_03');
  });
  it('returns empty when there is no number to continue', () => {
    expect(nextInSeries(['liver-a'])).toBe('');
    expect(nextInSeries([])).toBe('');
  });
});
