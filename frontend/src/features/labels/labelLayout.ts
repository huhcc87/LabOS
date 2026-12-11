/**
 * What goes on a sample label, and how big its code is.
 * The QR holds only the short ID, so it stays small enough to scan on any label size;
 * every detail is saved in LabOS under that ID and shows when the label is scanned.
 */
export interface LabelField { key: string; label: string; value: string; show: boolean }
export type LabelLayout = 'full' | 'minimal';
export interface PrintLabel { uid: string; fields: LabelField[]; serial?: string; stamp?: string }

const shown = (fields: LabelField[]) => fields.filter(f => f.show && f.value.trim());

/**
 * QR side in px. It never shrinks to make room for text: a shrunken QR stops scanning, so text gives way instead.
 * Minimal layout gives the code the full label height (up to half the width).
 */
export function qrSide({ w, roomH, qrPct, minimal }: { w: number; roomH: number; qrPct: number; minimal: boolean }): number {
  const side = minimal ? Math.min(roomH, w * 0.5) : Math.min(roomH * (qrPct / 60), w * 0.42);
  return Math.max(8, side);
}

/** Text lines for a printer that draws its own label (Zebra ZPL). Minimal: just the name and the ID. */
export function printedLines(fields: LabelField[], uid: string, layout: LabelLayout, serial?: string, stamp?: string): string[] {
  const name = fields.find(f => f.key === 'name' && f.show)?.value.trim();
  const lines = layout === 'minimal'
    ? [...(name ? [name] : []), uid]
    : shown(fields).map(f => (f.key === 'name' ? f.value.trim() : `${f.label}: ${f.value.trim()}`));
  return serial ? [...lines, `${serial}${stamp ? ` ${stamp}` : ''}`] : lines;
}

/** The details saved under a label's ID: every shown field (whatever fits on the label), plus its serial and stamp. */
export function detailsOf(l: PrintLabel): Record<string, string> {
  return {
    // Added fields keep the name the user gave them ("Batch"), not their internal key ("custom5").
    ...Object.fromEntries(shown(l.fields).map(f => [/^custom\d+$/.test(f.key) ? f.label.trim() || f.key : f.key, f.value.trim()])),
    ...(l.serial ? { serial: l.serial } : {}),
    ...(l.stamp ? { stamped: l.stamp } : {}),
  };
}

/** Labels to save for scanning. Instrument codes open the instrument instead, and an empty label has nothing to save. */
export function labelsToSave(labels: PrintLabel[], instPrefix: string): { code: string; details: Record<string, string> }[] {
  return labels
    .filter(l => !l.uid.startsWith(instPrefix))
    .map(l => ({ code: l.uid, details: detailsOf(l) }))
    .filter(l => Object.keys(l.details).some(k => k !== 'serial' && k !== 'stamped'));
}
