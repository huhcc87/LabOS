import { useMemo } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';

/** The shape the Samples page works with. */
export interface LabSample {
  id: Id<'samples'>;
  sampleId: string;
  type: string;
  status: string;
  location: string;
  date: string;
  /** Collection time, HH:MM (24h). */
  time?: string;
  /** How the sample was collected (venipuncture, biopsy, swab, ...). */
  method?: string;
  /** "YYYY-MM-DDTHH:MM": remind the lab to put the sample in the freezer by then. */
  freezeBy?: string;
  owner: string;
  quantity: string;
  unit: string;
  temperature: string;
  notes: string;
  parentSampleId?: string;
  projectId?: string;
  barcode?: string;
}

export type SampleInput = Omit<LabSample, 'id' | 'date'> & { date?: string };

/** Extra fields live together in the record's `metadata` JSON. */
const META = ['owner', 'quantity', 'unit', 'temperature', 'notes', 'parentSampleId', 'projectId', 'method', 'freezeBy'] as const;
const parseMeta = (s?: string): Record<string, string> => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

export const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const localTime = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
/** `datetime-local` value for a Date (no timezone shift). */
export const localDateTime = (d: Date) => `${localDate(d)}T${localTime(d)}`;

/** Statuses that mean the sample is already where it should be, so no freezer reminder. */
const SETTLED = ['stored', 'shipped', 'disposed', 'consumed', 'not collected'];
/** Samples with a "put in freezer by" time that haven't been stored yet, soonest first. */
export const freezerDue = (samples: LabSample[], now = Date.now()) =>
  samples
    .filter(s => s.freezeBy && !SETTLED.includes(s.status.toLowerCase()))
    .map(s => ({ s, at: new Date(s.freezeBy!).getTime() }))
    .filter(x => !Number.isNaN(x.at) && x.at - now < 60 * 60 * 1000) // overdue or due within the hour
    .sort((a, b) => a.at - b.at)
    .map(x => ({ ...x, overdue: x.at < now }));

const toLab = (d: Doc<'samples'>): LabSample => {
  const m = parseMeta(d.metadata);
  return {
    id: d._id, sampleId: d.sample_id, type: d.type ?? '', status: d.status, location: d.location ?? '',
    date: localDate(new Date(d.collected_at ?? d.created_at)),
    time: localTime(new Date(d.collected_at ?? d.created_at)),
    method: m.method || undefined, freezeBy: m.freezeBy || undefined,
    owner: m.owner ?? '', quantity: m.quantity ?? '', unit: m.unit ?? '', temperature: m.temperature ?? '', notes: m.notes ?? '',
    parentSampleId: m.parentSampleId || undefined, projectId: m.projectId || undefined, barcode: d.barcode,
  };
};

/**
 * New metadata = what is already saved, changed only for the fields this call names.
 * A named field set to empty clears it; a field not named is kept (so a bulk status change can't wipe owner, project, reminder...).
 */
const mergeMeta = (cur: Record<string, string>, s: Partial<SampleInput>) => {
  const out = { ...cur };
  for (const k of META) {
    if (!(k in s)) continue;
    const v = s[k];
    if (v === undefined || v === '') delete out[k]; else out[k] = v;
  }
  return out;
};

const toArgs = (s: Partial<SampleInput>, cur: Record<string, string> = {}) => ({
  ...(s.sampleId !== undefined ? { sample_id: s.sampleId, name: s.type ? `${s.type} ${s.sampleId}` : s.sampleId } : {}),
  ...(s.type !== undefined ? { type: s.type } : {}),
  ...(s.status !== undefined ? { status: s.status } : {}),
  ...(s.location !== undefined ? { location: s.location } : {}),
  ...(s.date ? { collected_at: new Date(`${s.date}T${s.time || '00:00'}:00`).getTime() } : {}),
  ...(s.barcode !== undefined ? { barcode: s.barcode } : {}),
  metadata: JSON.stringify(mergeMeta(cur, s)),
});

/** Samples saved in Convex, shared by the lab and updating live. */
export function useLabSamples(token: string | null) {
  const rows = useQuery(api.samples.listAll, token ? { token } : 'skip');
  const createM = useMutation(api.samples.create);
  const updateM = useMutation(api.samples.update);
  const removeM = useMutation(api.samples.remove);
  const t = token ?? undefined;
  const samples = useMemo(() => (rows ?? []).map(toLab), [rows]);
  return {
    samples, loading: rows === undefined,
    create: (s: SampleInput) => createM({ token: t, ...toArgs(s), sample_id: s.sampleId, name: s.type ? `${s.type} ${s.sampleId}` : s.sampleId, status: s.status }),
    // Pass sampleId to rename the sample (the server rejects duplicates).
    update: (id: Id<'samples'>, s: Partial<SampleInput>) => {
      const { name: _name, ...args } = toArgs(s, parseMeta(rows?.find(r => r._id === id)?.metadata));
      return updateM({ token: t, id, ...args, ...(s.type ? { name: `${s.type} ${s.sampleId ?? ''}`.trim() } : {}) });
    },
    remove: (id: Id<'samples'>) => removeM({ token: t, id }),
  };
}
