import type { LabSample } from '../../lib/useLabSamples';

export interface FamilyRow { id: string; depth: number; sample?: LabSample; self: boolean }

/** Everyone descended from the oldest known ancestor of this sample, in tree order. A parent that isn't in LabOS still heads the tree by its ID. */
export function familyOf(samples: readonly LabSample[], sampleId: string): FamilyRow[] {
  const byId = new Map(samples.map((s) => [s.sampleId, s]));
  const kids = new Map<string, LabSample[]>();
  for (const s of samples) if (s.parentSampleId) kids.set(s.parentSampleId, [...(kids.get(s.parentSampleId) ?? []), s]);
  let top = sampleId;
  for (const seen = new Set([top]); ;) {
    const up = byId.get(top)?.parentSampleId;
    if (!up || seen.has(up)) break; // no parent, or two samples naming each other
    seen.add(up); top = up;
  }
  const rows: FamilyRow[] = [];
  const done = new Set<string>();
  const walk = (id: string, depth: number) => {
    if (done.has(id)) return;
    done.add(id);
    rows.push({ id, depth, sample: byId.get(id), self: id === sampleId });
    for (const k of (kids.get(id) ?? []).sort((a, b) => a.sampleId.localeCompare(b.sampleId, undefined, { numeric: true }))) walk(k.sampleId, depth + 1);
  };
  walk(top, 0);
  return rows;
}
