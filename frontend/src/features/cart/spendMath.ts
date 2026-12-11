/** Adds up the lines of requestDetails.spend for the Spend view. */
export interface SpendLine {
  id: string; at: number; name: string; quantity: number; total: number; hasPrice: boolean; shipping: number; status: string;
  vendor: string; type: string; grant: string; project: string; budget_code: string; person: string; po_number: string;
}
export type SpendKey = 'vendor' | 'type' | 'person' | 'grant' | 'project' | 'budget_code';
export interface SpendGroup { name: string; total: number; count: number }
export interface SpendBucket { label: string; title: string; total: number; count: number }

export const sumOf = (lines: SpendLine[]): number => lines.reduce((s, l) => s + l.total, 0);

export function groupSpend(lines: SpendLine[], key: SpendKey): SpendGroup[] {
  const m = new Map<string, SpendGroup>();
  for (const l of lines) {
    const name = l[key] || 'Not given';
    const g = m.get(name.toLowerCase()) ?? { name, total: 0, count: 0 };
    m.set(name.toLowerCase(), { ...g, total: g.total + l.total, count: g.count + 1 });
  }
  return [...m.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

const WEEKLY_UP_TO = 70; // days
/** One entry per month (per week for short periods), including the ones with no spend. `to` is not included. */
export function spendBuckets(lines: SpendLine[], from: number, to: number): SpendBucket[] {
  const isWeekly = (to - from) / 86_400_000 <= WEEKLY_UP_TO;
  const short = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString(undefined, o);
  const out: SpendBucket[] = [];
  let start = from;
  while (start < to) {
    const d = new Date(start);
    const end = Math.min(to, (isWeekly ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7) : new Date(d.getFullYear(), d.getMonth() + 1, 1)).getTime());
    const inside = lines.filter((l) => l.at >= start && l.at < end);
    out.push({
      label: isWeekly ? short(start, { month: 'short', day: 'numeric' }) : short(start, { month: 'short' }),
      title: isWeekly ? `${short(start, { month: 'short', day: 'numeric' })} to ${short(end - 1, { month: 'short', day: 'numeric' })}` : short(start, { month: 'long', year: 'numeric' }),
      total: sumOf(inside), count: inside.length,
    });
    start = end;
  }
  return out;
}
