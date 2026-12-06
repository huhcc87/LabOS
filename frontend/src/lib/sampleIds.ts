/**
 * Next ID in a project's own numbering: ["BRCA_UPN01", "BRCA_UPN02", "BRCA_UPN05"] → "BRCA_UPN06".
 * Uses the prefix most of the IDs share, keeps the zero padding, and skips IDs already used anywhere.
 * Returns '' when the IDs have no trailing number to continue.
 */
export function nextInSeries(projectIds: string[], allIds: string[] = projectIds): string {
  const series = new Map<string, { max: number; width: number; count: number }>();
  for (const id of projectIds) {
    const m = /^(.*?)(\d+)$/.exec(id.trim());
    if (!m) continue;
    const s = series.get(m[1]) ?? { max: 0, width: 0, count: 0 };
    series.set(m[1], { max: Math.max(s.max, Number(m[2])), width: Math.max(s.width, m[2].length), count: s.count + 1 });
  }
  const best = [...series].sort((a, b) => b[1].count - a[1].count || b[1].max - a[1].max)[0];
  if (!best) return '';
  const [prefix, { max, width }] = best;
  const taken = new Set(allIds.map(x => x.trim().toLowerCase()));
  for (let n = max + 1; ; n++) {
    const id = `${prefix}${String(n).padStart(width, '0')}`;
    if (!taken.has(id.toLowerCase())) return id;
  }
}
