/** Local calendar day <-> milliseconds, for <input type="date">. */
export const toDay = (ms?: number): string => {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const fromDay = (day: string): number | undefined => (day ? new Date(`${day}T00:00`).getTime() : undefined);
