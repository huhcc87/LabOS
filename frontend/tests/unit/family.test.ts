import { expect, test } from 'vitest';
import { familyOf } from '../../src/features/samples/family';
import type { LabSample } from '../../src/lib/useLabSamples';

const s = (sampleId: string, parentSampleId?: string) => ({ sampleId, parentSampleId }) as LabSample;
const shape = (all: LabSample[], id: string) => familyOf(all, id).map((r) => `${'.'.repeat(r.depth)}${r.id}${r.self ? '*' : ''}${r.sample ? '' : '?'}`);

test('shows the whole family from any member, aliquots in number order', () => {
  const all = [s('B-1'), s('P-1', 'B-1'), s('P-1-A10', 'P-1'), s('P-1-A2', 'P-1'), s('D-1', 'B-1'), s('X')];
  const want = ['B-1', '.D-1', '.P-1', '..P-1-A2', '..P-1-A10'];
  expect(shape(all, 'P-1').map((x) => x.replace('*', ''))).toEqual(want);
  expect(shape(all, 'P-1-A2')[3]).toBe('..P-1-A2*');
  expect(shape(all, 'X')).toEqual(['X*']);
});

test('a missing parent heads the tree; samples naming each other do not loop', () => {
  expect(shape([s('P-1', 'GONE')], 'P-1')).toEqual(['GONE?', '.P-1*']);
  expect(shape([s('A', 'B'), s('B', 'A')], 'A')).toHaveLength(2);
});
