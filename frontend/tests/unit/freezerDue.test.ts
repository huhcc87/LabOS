import { describe, it, expect } from 'vitest';
import { freezerDue, localDateTime, type LabSample } from '../../src/lib/useLabSamples';

const sample = (over: Partial<LabSample>): LabSample => ({
  id: 'x' as LabSample['id'], sampleId: 'SMP-1', type: 'Blood', status: 'collected', location: '', date: '2026-11-30',
  owner: '', quantity: '', unit: '', temperature: '', notes: '', ...over,
});

describe('freezerDue', () => {
  const now = new Date('2026-11-30T12:00:00').getTime();
  const at = (mins: number) => localDateTime(new Date(now + mins * 60_000));

  it('flags a sample whose freezer time has passed', () => {
    const due = freezerDue([sample({ freezeBy: at(-10) })], now);
    expect(due).toHaveLength(1);
    expect(due[0].overdue).toBe(true);
  });

  it('flags a sample due within the hour but not later ones', () => {
    expect(freezerDue([sample({ freezeBy: at(30) })], now)[0].overdue).toBe(false);
    expect(freezerDue([sample({ freezeBy: at(180) })], now)).toHaveLength(0);
  });

  it('ignores samples already stored, planned, or without a reminder', () => {
    expect(freezerDue([sample({ freezeBy: at(-10), status: 'stored' })], now)).toHaveLength(0);
    expect(freezerDue([sample({ freezeBy: at(-10), status: 'not collected' })], now)).toHaveLength(0);
    expect(freezerDue([sample({})], now)).toHaveLength(0);
  });

  it('lists the most overdue first', () => {
    const due = freezerDue([sample({ sampleId: 'B', freezeBy: at(-5) }), sample({ sampleId: 'A', freezeBy: at(-50) })], now);
    expect(due.map(d => d.s.sampleId)).toEqual(['A', 'B']);
  });
});
