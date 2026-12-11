import { zonedToUtc } from '../../lib/datePrefs';

export interface SlotText { start: string; end: string; from: string; to: string }
export const REPEATS = [{ days: 0, label: 'Does not repeat' }, { days: 1, label: 'Every day' }, { days: 7, label: 'Every week' }, { days: 14, label: 'Every 2 weeks' }, { days: 28, label: 'Every 4 weeks' }];
export const MAX_REPEATS = 51; // plus the first one; the server refuses more

const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** The later dates of a repeating booking, after the first, up to and including `until`. The clock time stays the same when the clocks change. */
export function repeatSlots(slot: SlotText, every: number, until: string, tz: string): { start_time: number; end_time: number }[] {
  if (!every || !until) return [];
  const out: { start_time: number; end_time: number }[] = [];
  for (let n = every; out.length < MAX_REPEATS; n += every) {
    const day = addDays(slot.start, n);
    if (day > until) break;
    out.push({ start_time: zonedToUtc(day, slot.from, tz), end_time: zonedToUtc(addDays(slot.end, n), slot.to, tz) });
  }
  return out;
}
