import { expect, test } from 'vitest';
import { MAX_REPEATS, repeatSlots } from '../../src/features/instruments/repeat';

const slot = { start: '2026-10-27', end: '2026-10-27', from: '09:00', to: '10:30' };

test('weekly repeats keep 9 AM when the clocks change, and include the last day', () => {
  const r = repeatSlots(slot, 7, '2026-11-10', 'America/New_York');
  expect(r.map((x) => new Date(x.start_time).toISOString())).toEqual(['2026-11-03T14:00:00.000Z', '2026-11-10T14:00:00.000Z']); // 13:00Z before Nov 1
  expect(r.every((x) => x.end_time - x.start_time === 90 * 60_000)).toBe(true);
});

test('overnight bookings end the next day; no repeat and no end date mean nothing more', () => {
  const r = repeatSlots({ ...slot, end: '2026-10-28' }, 1, '2026-10-28', 'UTC');
  expect(r).toEqual([{ start_time: Date.UTC(2026, 9, 28, 9), end_time: Date.UTC(2026, 9, 29, 10, 30) }]);
  expect(repeatSlots(slot, 0, '2027-01-01', 'UTC')).toEqual([]);
  expect(repeatSlots(slot, 7, '', 'UTC')).toEqual([]);
  expect(repeatSlots(slot, 1, '2030-01-01', 'UTC')).toHaveLength(MAX_REPEATS);
});
