/** Local calendar day <-> milliseconds, for <input type="date">. */
export const toDay = (ms?: number): string => {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const fromDay = (day: string): number | undefined => (day ? new Date(`${day}T00:00`).getTime() : undefined);
/** "YYYY-MM-DDTHH:MM" in local time for a stored time: epoch ms (Convex) or older ISO text. '' when missing. */
export const localIso = (t: unknown): string => {
  if (typeof t === 'number' && Number.isFinite(t)) {
    const d = new Date(t);
    return `${toDay(t)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return typeof t === 'string' ? t : '';
};
