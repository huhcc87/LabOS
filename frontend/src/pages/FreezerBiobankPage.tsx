import { useEffect, useMemo, useRef, useState } from 'react';
import ScanStore from '../features/labels/ScanStore';
import HowToUse from '../features/labels/HowToUse';
import { parseScan } from '../features/labels/scanCode';
import { useConvex, useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import { useAuth } from '../context/AuthContext';
import { Icon } from '../components/Icon';
import { errText } from '../lib/errors';
import EmojiIcon from '../components/EmojiIcon';
import FreezerReminders from '../components/FreezerReminders';
import PlaceSamples, { orderWells, posName, waitingSamples, type FillOrder } from '../features/freezer/PlaceSamples';
import { useLabSamples } from '../lib/useLabSamples';
import LabBanner from '../components/LabBanner';
import {
  BoxDialog, ConfirmDelete, FreezerDialog, NameDialog, QuickSetupDialog, RackDialog, SampleDialog, ShelfDialog, type SampleValues,
} from '../features/freezer/dialogs';

type Shelf = Doc<'freezer_shelves'>;
type Rack = Doc<'freezer_racks'>;
type Box = Doc<'freezer_boxes'> & { filled: number };
type Slot = Doc<'freezer_slots'>;

/** What the open dialog is for (one at a time). */
type Dialog =
  | { kind: 'quickSetup' } | { kind: 'newFreezer' } | { kind: 'editFreezer' } | { kind: 'deleteFreezer' }
  | { kind: 'newShelf' } | { kind: 'renameShelf'; shelf: Shelf } | { kind: 'deleteShelf'; shelf: Shelf }
  | { kind: 'newRack'; shelf: Shelf } | { kind: 'renameRack'; rack: Rack } | { kind: 'deleteRack'; rack: Rack }
  | { kind: 'newBox'; rack: Rack } | { kind: 'renameBox'; box: Box } | { kind: 'deleteBox'; box: Box }
  | { kind: 'sample'; box: Box; row: number; col: number };

const letter = (n: number) => String.fromCharCode(65 + n);
/** Tall storage tile (rack or box): grey bar on top, name at the bottom. */
const tile: React.CSSProperties = {
  minHeight: 104, padding: '10px 8px 8px', borderRadius: 'var(--r-lg)', cursor: 'pointer', color: 'var(--text)',
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 4,
};
const tileBar: React.CSSProperties = { width: 34, height: 4, borderRadius: 2, background: '#b8b9d6', marginBottom: 'auto' };
const DAY = 86400000;

function slotState(s: Slot | undefined): 'empty' | 'ok' | 'soon' | 'expired' {
  if (!s) return 'empty';
  if (s.expiry_date === undefined) return 'ok';
  const left = s.expiry_date - Date.now();
  return left < 0 ? 'expired' : left < 30 * DAY ? 'soon' : 'ok';
}
const STATE_STYLE = {
  ok: { bg: 'var(--ok-bg)', fg: 'var(--ok-text)', mark: '' },
  soon: { bg: 'var(--warn-bg)', fg: 'var(--warn-text)', mark: '!' },
  expired: { bg: 'var(--bad-bg)', fg: 'var(--bad-text)', mark: '!!' },
} as const;

export default function FreezerBiobankPage({ scanCode }: { scanCode?: string }) {
  const { token, user, hasRole } = useAuth();
  // A USB scan hands the code in; a phone camera scan opens the app at /?label=CODE
  const [scanned, setScanned] = useState<string | null>(() => scanCode ?? new URLSearchParams(window.location.search).get('label'));
  useEffect(() => { if (new URLSearchParams(window.location.search).get('label')) window.history.replaceState(null, '', window.location.pathname); }, []);
  const [scanText, setScanText] = useState('');
  const canBuild = hasRole('staff'); // add/delete freezers, shelves, racks, boxes
  const t = token ?? undefined;
  const skip = token ? undefined : 'skip';

  const freezers = useQuery(api.freezer.list, skip ?? { token: t });
  const [freezerId, setFreezerId] = useState<Id<'freezers'> | null>(null);
  const freezer = freezers?.find(f => f._id === freezerId) ?? freezers?.[0];
  const structure = useQuery(api.freezer.structure, freezer && token ? { token: t, freezer_id: freezer._id } : 'skip');

  const [rackId, setRackId] = useState<Id<'freezer_racks'> | null>(null);
  const [boxId, setBoxId] = useState<Id<'freezer_boxes'> | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [tab, setTab] = useState<'storage' | 'reagents' | 'expiring' | 'search'>('storage');
  const [remindDays, setRemindDays] = useRemindDays();
  const labSamples = useLabSamples(token ?? null);
  const sampleProjects = useQuery(api.sampleProjects.list, token ? { token } : 'skip');
  // Samples waiting for the freezer, for the dropdown in the "Add sample" dialog (grouped by project).
  const waitingForDialog = useMemo(() => waitingSamples(labSamples.samples).map(s => ({
    sampleId: s.sampleId, type: s.type, owner: s.owner,
    volume: s.quantity ? `${s.quantity} ${s.unit}` : '',
    project: sampleProjects?.find(p => p._id === s.projectId)?.name ?? 'No project',
  })), [labSamples.samples, sampleProjects]);

  const racksByShelf = useMemo(() => {
    const m = new Map<string, Rack[]>();
    for (const r of structure?.racks ?? []) m.set(r.shelf_id, [...(m.get(r.shelf_id) ?? []), r]);
    return m;
  }, [structure]);
  const rack = structure?.racks.find(r => r._id === rackId);
  const boxes = (structure?.boxes ?? []).filter(b => b.rack_id === rack?._id);
  const box = (structure?.boxes ?? []).find(b => b._id === boxId && b.rack_id === rack?._id);
  const shelf = structure?.shelves.find(s => s._id === rack?.shelf_id);

  const slots = useQuery(api.freezer.boxSlots, box && token ? { token: t, box_id: box._id } : 'skip');
  const slotAt = useMemo(() => new Map((slots ?? []).map(s => [`${s.row}:${s.col}`, s])), [slots]);

  // Several wells at once: select empty wells (click or drag), then place ticked samples into them in order.
  const [wellSet, setWellSet] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [fillOrder, setFillOrder] = useState<FillOrder>('rows');
  // A drag selects (or unselects) the whole rectangle from the first well to the current one, like a spreadsheet.
  const [drag, setDrag] = useState<null | { mode: 'add' | 'remove'; start: string; before: Set<string> }>(null);
  useEffect(() => { setWellSet(new Set()); setSelecting(false); }, [box?._id]);
  useEffect(() => {
    const stop = () => setDrag(null);
    window.addEventListener('pointerup', stop);
    return () => window.removeEventListener('pointerup', stop);
  }, []);
  const emptyWells = useMemo(() => box ? orderWells(
    Array.from({ length: box.rows * box.cols }, (_, i) => `${Math.floor(i / box.cols)}:${i % box.cols}`).filter(k => !slotAt.has(k)), fillOrder) : [],
  [box, slotAt, fillOrder]);
  const selectedWells = useMemo(() => orderWells([...wellSet].filter(k => !slotAt.has(k)), fillOrder), [wellSet, slotAt, fillOrder]);
  const applyRect = (d: NonNullable<typeof drag>, end: string) => {
    const [r1, c1] = d.start.split(':').map(Number), [r2, c2] = end.split(':').map(Number);
    const n = new Set(d.before);
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
        const k = `${r}:${c}`;
        if (slotAt.has(k)) continue;
        if (d.mode === 'add') n.add(k); else n.delete(k);
      }
    setWellSet(n);
  };
  // Dragging works any time: a plain click on an empty well opens "Add sample"; pressing and moving
  // onto another well switches on well selection. dragMoved stops that drag from also opening the dialog.
  const dragMoved = useRef(false);
  const wellDown = (key: string) => {
    if (slotAt.has(key)) return;
    dragMoved.current = false;
    const d = { mode: selecting && wellSet.has(key) ? 'remove' as const : 'add' as const, start: key, before: selecting ? wellSet : new Set<string>() };
    setDrag(d);
    if (selecting) applyRect(d, key);
  };
  const wellEnter = (key: string) => {
    if (!drag) return;
    if (key !== drag.start) { dragMoved.current = true; setSelecting(true); }
    if (dragMoved.current || selecting) applyRect(drag, key);
  };
  const wasDrag = () => { const m = dragMoved.current; dragMoved.current = false; return m; };

  // Impact counts for the delete confirmation (only queried while that dialog is open)
  const impactTarget =
    dialog?.kind === 'deleteFreezer' && freezer ? { kind: 'freezer' as const, id: freezer._id }
    : dialog?.kind === 'deleteShelf' ? { kind: 'shelf' as const, id: dialog.shelf._id }
    : dialog?.kind === 'deleteRack' ? { kind: 'rack' as const, id: dialog.rack._id }
    : dialog?.kind === 'deleteBox' ? { kind: 'box' as const, id: dialog.box._id }
    : null;
  const impact = useQuery(api.freezer.impact, impactTarget && token ? { token: t, ...impactTarget } : 'skip');

  const m = {
    createFreezer: useMutation(api.freezer.create), updateFreezer: useMutation(api.freezer.update), removeFreezer: useMutation(api.freezer.remove),
    addShelf: useMutation(api.freezer.addShelf), renameShelf: useMutation(api.freezer.renameShelf), removeShelf: useMutation(api.freezer.removeShelf),
    addRack: useMutation(api.freezer.addRack), renameRack: useMutation(api.freezer.renameRack), removeRack: useMutation(api.freezer.removeRack),
    addBox: useMutation(api.freezer.addBox), renameBox: useMutation(api.freezer.renameBox), removeBox: useMutation(api.freezer.removeBox),
    setSlot: useMutation(api.freezer.setSlot), clearSlot: useMutation(api.freezer.clearSlot),
    placeMany: useMutation(api.freezer.placeMany),
  };
  const close = () => setDialog(null);

  /** Run a quick action and surface errors as a toast. */
  const act = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { toast.error(errText(e)); } };

  const convex = useConvex();
  const [exporting, setExporting] = useState(false);
  /** One .xlsx per freezer: a Samples sheet (with where each one is) and a Layout sheet. */
  const exportExcel = async () => {
    if (!freezer) return;
    setExporting(true);
    try {
      const data = await convex.query(api.freezer.exportRows, { token: t, freezer_id: freezer._id });
      const XLSX = await import('xlsx');
      const base = ['Shelf', 'Rack', 'Box', 'Position', 'Sample ID', 'Name', 'Type', 'Owner', 'Volume', 'Expiry', 'Barcode', 'Label code', 'Notes'];
      const extra = [...new Set(data.samples.flatMap(r => Object.keys(r)))].filter(k => !base.includes(k));
      const wb = XLSX.utils.book_new();
      const samples = XLSX.utils.json_to_sheet(data.samples, { header: [...base, ...extra] });
      samples['!cols'] = [...base, ...extra].map(h => ({ wch: Math.max(h.length + 2, 14) }));
      XLSX.utils.book_append_sheet(wb, samples, 'Samples');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.layout, { header: ['Shelf', 'Rack', 'Box', 'Size', 'Positions used', 'Positions total'] }), 'Layout');
      const safe = freezer.name.replace(/[^\w\-. ()]+/g, '').trim() || 'freezer';
      XLSX.writeFile(wb, `${safe} - ${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success(`Exported ${data.samples.length} sample${data.samples.length === 1 ? '' : 's'}`);
    } catch (e) { toast.error(errText(e)); }
    setExporting(false);
  };

  const loading = freezers === undefined;
  const sampleValues = (s: Slot | undefined): SampleValues => ({
    sample_id: s?.sample_id ?? '', label: s?.label ?? '', sample_type: s?.sample_type ?? '', owner: s?.owner ?? user?.full_name ?? '',
    volume: s?.volume ?? '', barcode: s?.barcode ?? '',
    expiry: s?.expiry_date ? new Date(s.expiry_date).toISOString().slice(0, 10) : '', notes: s?.notes ?? '',
  });

  return (
    <div className="page" style={{ maxWidth: 1400, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <LabBanner art="samples" title="Freezers" subtitle="Freezer → shelf → rack → box → position. Add what you store, delete what you don't." style={{ flex: 1, minWidth: 0 }} />
        </div>
        {canBuild && (
          <button className="btn btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setDialog({ kind: 'newFreezer' })}>
            <Icon name="plus" /> New freezer
          </button>
        )}
      </div>

      <HowToUse />

      {/* Always-there scan box: works with any USB scanner (it types the code + Enter) or by typing */}
      {!scanned && (
        <form className="card" style={{ padding: 16, marginBottom: 16, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
          onSubmit={e => { e.preventDefault(); const c = parseScan(scanText); if (c) { setScanned(c); setScanText(''); } }}>
          <label htmlFor="fz-scan" style={{ fontWeight: 700, fontSize: 14 }}>Scan a label</label>
          <input id="fz-scan" className="form-input" style={{ flex: 1, minWidth: 200 }} autoFocus value={scanText}
            placeholder="Click here, then scan the QR or barcode (or type SMP-…)" onChange={e => setScanText(e.target.value)} />
          <button className="btn btn-primary" type="submit" disabled={!scanText.trim()}>Find sample</button>
        </form>
      )}

      {/* A scanned sample label lands here: pick the box position and save */}
      {scanned && (
        <div className="card" style={{ padding: 16, marginBottom: 16, borderLeft: '4px solid var(--accent)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 15 }}>Store scanned sample</strong>
            <button className="btn btn-sm btn-secondary" onClick={() => setScanned(null)}>Close</button>
          </div>
          <ScanStore initialCode={scanned} />
        </div>
      )}

      {/* Freezer picker */}
      {freezers && freezers.length > 0 && (
        <div role="tablist" aria-label="Freezers" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          {freezers.map(f => {
            const on = f._id === freezer?._id;
            return (
              <button key={f._id} role="tab" aria-selected={on} className="chip-link"
                onClick={() => { setFreezerId(f._id); setRackId(null); setBoxId(null); }}
                style={on ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-light)', fontWeight: 700 } : undefined}>
                {f.name}{f.temperature !== undefined ? <span style={{ opacity: 0.8 }}>· {f.temperature}°C</span> : null}
              </button>
            );
          })}
        </div>
      )}

      <FreezerReminders samples={labSamples.samples} />
      {tab === 'storage' && (
        <PlaceSamples samples={labSamples.samples} boxName={box ? `${rack?.name ? `${rack.name} › ` : ''}${box.name}` : undefined}
          selectedWells={selectedWells} emptyWells={emptyWells} order={fillOrder} setOrder={setFillOrder}
          selecting={selecting} setSelecting={setSelecting} setWells={keys => setWellSet(new Set(keys))}
          onPlace={async pairs => {
            if (!box) return;
            try {
              const n = await m.placeMany({
                token: t, box_id: box._id,
                items: pairs.map(({ sample: s, well }) => {
                  const [row, col] = well.split(':').map(Number);
                  return { row, col, sample_id: s.sampleId, sample_type: s.type || undefined, owner: s.owner || undefined, volume: s.quantity ? `${s.quantity} ${s.unit}` : undefined };
                }),
              });
              toast.success(`Placed ${n} sample${n > 1 ? 's' : ''} in ${box.name}: ${pairs.map(p => posName(p.well)).join(', ')}`);
              setSelecting(false);
            } catch (e) { toast.error(errText(e)); throw e; }
          }} />
      )}
      {tab !== 'expiring' && <ExpiryBanner token={t} remindDays={remindDays} onOpen={() => setTab('expiring')} />}

      {/* Tabs */}
      <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--border)', marginBottom: 20 }}>
        {([['storage', 'Freezers & Racks'], ['reagents', 'Reagents by Location'], ['expiring', 'Expiring Soon'], ['search', 'Search & Download']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} style={{
            padding: '12px 20px', background: 'none', border: 0, cursor: 'pointer', fontSize: 14, marginBottom: -1,
            borderBottom: `2px solid ${tab === k ? 'var(--accent)' : 'transparent'}`,
            color: tab === k ? 'var(--accent)' : 'var(--text-muted)', fontWeight: tab === k ? 600 : 400,
          }}>{l}</button>
        ))}
      </div>

      {tab === 'reagents' && <ReagentsByLocation token={t} />}
      {tab === 'expiring' && <Expiring token={t} remindDays={remindDays} setRemindDays={setRemindDays} />}
      {tab === 'search' && <Search token={t} freezers={freezers ?? []} />}

      {tab === 'storage' && (loading ? (
        <p style={{ color: 'var(--text-muted)' }}>Loading freezers…</p>
      ) : !freezer ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <h2 style={{ fontSize: 18, margin: '0 0 6px' }}>No freezers yet</h2>
          <p style={{ color: 'var(--text-muted)', margin: '0 0 16px' }}>
            {canBuild ? 'Add your first freezer, then its shelves, racks and boxes.' : 'Ask a lab manager or your PI to add the lab’s freezers.'}
          </p>
          {canBuild && <button className="btn btn-primary" onClick={() => setDialog({ kind: 'newFreezer' })}>New freezer</button>}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 20, alignItems: 'start' }}>
          {/* Shelves, top to bottom */}
          <section className="card" style={{ padding: 0 }} aria-label={`${freezer.name} layout`}>
            <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>{freezer.name}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{[freezer.location, freezer.temperature !== undefined ? `${freezer.temperature}°C` : ''].filter(Boolean).join(' · ') || 'No location set'}</div>
              </div>
              <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <button className="btn btn-sm btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 4 }}
                  onClick={exportExcel} disabled={exporting} title="Download every sample in this freezer as an Excel file">
                  <Icon name="download" size={14} /> {exporting ? 'Preparing…' : 'Export Excel'}
                </button>
                {canBuild && (
                  <>
                    <button className="btn btn-sm btn-secondary" style={{ marginRight: 4 }} onClick={() => setDialog({ kind: 'quickSetup' })} title="Add shelves, racks and boxes in one go"><EmojiIcon glyph="⚡" /> Quick setup</button>
                    <button className="icon-btn" aria-label="Edit freezer" title="Edit freezer" onClick={() => setDialog({ kind: 'editFreezer' })}><Icon name="pencil" /></button>
                    <button className="icon-btn danger" aria-label="Delete freezer" title="Delete freezer" onClick={() => setDialog({ kind: 'deleteFreezer' })}><Icon name="trash" /></button>
                  </>
                )}
              </span>
            </header>
            <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 18 }}>
              {structure === undefined ? <p style={{ color: 'var(--text-muted)', margin: 0 }}>Loading…</p>
                : structure.shelves.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', margin: 0 }}>
                    No shelves yet.{canBuild ? ' Add the top shelf to start.' : ''}
                  </p>
                ) : structure.shelves.map(s => (
                  <div key={s._id}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                      <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>{s.name}</h3>
                      {canBuild && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                          <button className="btn btn-sm btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={() => setDialog({ kind: 'newRack', shelf: s })}>
                            <Icon name="plus" size={13} /> Add storage
                          </button>
                          <button className="icon-btn" aria-label={`Rename ${s.name}`} title="Rename shelf" onClick={() => setDialog({ kind: 'renameShelf', shelf: s })}><Icon name="pencil" /></button>
                          <button className="icon-btn danger" aria-label={`Delete ${s.name}`} title="Delete shelf" onClick={() => setDialog({ kind: 'deleteShelf', shelf: s })}><Icon name="trash" /></button>
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 10 }}>
                      {(racksByShelf.get(s._id) ?? []).map(r => {
                        const n = structure.boxes.filter(b => b.rack_id === r._id).length;
                        const on = r._id === rack?._id;
                        return (
                          <button key={r._id} onClick={() => { setRackId(r._id); setBoxId(null); }} aria-pressed={on} title={`${r.name}: ${n} box${n === 1 ? '' : 'es'}`}
                            style={{
                              ...tile, background: on ? 'var(--accent-light)' : 'var(--surface)',
                              border: `${on ? 2 : 1}px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                            }}>
                            <span aria-hidden="true" style={tileBar} />
                            <span style={{ fontWeight: 600, fontSize: 12, textAlign: 'center' }}>{r.name}</span>
                            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{n} box{n === 1 ? '' : 'es'}</span>
                          </button>
                        );
                      })}
                      {(racksByShelf.get(s._id) ?? []).length === 0 && <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>No racks on this shelf.</span>}
                    </div>
                  </div>
                ))}
              {canBuild && (
                <button className="btn btn-secondary" style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setDialog({ kind: 'newShelf' })}>
                  <Icon name="plus" /> Add shelf{structure && structure.shelves.length > 0 ? ' below' : ''}
                </button>
              )}
            </div>
          </section>

          {/* Boxes in the chosen rack, then the box itself */}
          <section aria-label="Rack contents" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            {!rack ? (
              <div className="card" style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>
                Pick a rack on the left to see its boxes.
              </div>
            ) : (
              <div className="card" style={{ padding: 0 }}>
                <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{freezer.name} › {shelf?.name}</div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{rack.name}</div>
                  </div>
                  {canBuild && (
                    <span>
                      <button className="icon-btn" aria-label={`Rename ${rack.name}`} title="Rename rack" onClick={() => setDialog({ kind: 'renameRack', rack })}><Icon name="pencil" /></button>
                      <button className="icon-btn danger" aria-label={`Delete ${rack.name}`} title="Delete rack" onClick={() => setDialog({ kind: 'deleteRack', rack })}><Icon name="trash" /></button>
                    </span>
                  )}
                </header>
                <div style={{ padding: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 12 }}>
                  {boxes.map(b => {
                    const total = b.rows * b.cols;
                    const on = b._id === box?._id;
                    return (
                      <button key={b._id} onClick={() => setBoxId(b._id)} aria-pressed={on} title={`${b.name}: ${b.rows} × ${b.cols}, ${b.filled}/${total} used`} style={{
                        ...tile, background: on ? 'var(--accent-light)' : 'var(--surface)', border: `${on ? 2 : 1}px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                      }}>
                        <span aria-hidden="true" style={tileBar} />
                        <span style={{ fontWeight: 600, fontSize: 12, textAlign: 'center', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</span>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{b.rows} × {b.cols} · {b.filled}/{total}</span>
                        <span style={{ height: 3, width: '100%', borderRadius: 2, background: 'var(--surface3)' }} aria-hidden="true">
                          <span style={{ display: 'block', width: `${Math.round((b.filled / total) * 100)}%`, height: '100%', borderRadius: 2, background: 'var(--accent-fill)' }} />
                        </span>
                      </button>
                    );
                  })}
                  {canBuild && (
                    <button onClick={() => setDialog({ kind: 'newBox', rack })} aria-label="Add box" style={{
                      ...tile, border: '1px dashed var(--border)', background: 'var(--surface2)', color: 'var(--text-muted)', fontSize: 26, justifyContent: 'center',
                    }}>⊕<span style={{ fontSize: 11 }}>Add box</span></button>
                  )}
                  {boxes.length === 0 && !canBuild && <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>No boxes in this rack yet.</span>}
                </div>
              </div>
            )}

            {box && (
              <div className="card" style={{ padding: 0 }}>
                <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{freezer.name} › {shelf?.name} › {rack?.name}</div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{box.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{slots ? slots.filter(s => s.sample_id || s.label).length : box.filled} of {box.rows * box.cols} positions used</div>
                  </div>
                  {canBuild && (
                    <span>
                      <button className="icon-btn" aria-label={`Rename ${box.name}`} title="Rename box" onClick={() => setDialog({ kind: 'renameBox', box })}><Icon name="pencil" /></button>
                      <button className="icon-btn danger" aria-label={`Delete ${box.name}`} title="Delete box" onClick={() => setDialog({ kind: 'deleteBox', box })}><Icon name="trash" /></button>
                    </span>
                  )}
                </header>
                <div style={{ padding: 16, overflowX: 'auto' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: `24px repeat(${box.cols}, minmax(40px, 1fr))`, gap: 4, minWidth: 24 + box.cols * 44 }}>
                    <span />
                    {Array.from({ length: box.cols }, (_, c) => <span key={c} style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-muted)' }}>{c + 1}</span>)}
                    {Array.from({ length: box.rows }, (_, r) => (
                      <RowCells key={r} r={r} box={box} slotAt={slotAt} onPick={(row, col) => setDialog({ kind: 'sample', box, row, col })}
                        selecting={selecting} selected={wellSet} order={selectedWells} onDown={wellDown} onEnter={wellEnter} wasDrag={wasDrag} />
                    ))}
                  </div>
                  <ul style={{ display: 'flex', gap: 16, flexWrap: 'wrap', listStyle: 'none', padding: 0, margin: '14px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                    <li>Empty (click to add)</li><li style={{ color: 'var(--ok-text)' }}>■ In storage</li>
                    <li style={{ color: 'var(--warn-text)' }}>! Expires within 30 days</li><li style={{ color: 'var(--bad-text)' }}>!! Expired</li>
                  </ul>
                </div>
              </div>
            )}
          </section>
        </div>
      ))}

      {/* Dialogs */}
      {dialog?.kind === 'newFreezer' && <FreezerDialog locations={(freezers ?? []).map(f => f.location ?? "")} onClose={close} onSubmit={async v => { const id = await m.createFreezer({ token: t, ...v }); setFreezerId(id); }} />}
      {dialog?.kind === 'editFreezer' && freezer && <FreezerDialog initial={freezer} locations={(freezers ?? []).map(f => f.location ?? "")} onClose={close} onSubmit={v => m.updateFreezer({ token: t, id: freezer._id, ...v })} />}
      {dialog?.kind === 'deleteFreezer' && freezer && (
        <ConfirmDelete title="Delete freezer" what={freezer.name} impact={impact} onClose={close}
          onConfirm={async () => { await m.removeFreezer({ token: t, id: freezer._id }); setFreezerId(null); setRackId(null); setBoxId(null); }} />
      )}
      {dialog?.kind === 'quickSetup' && freezer && (
        <QuickSetupDialog onClose={close} onSubmit={async v => {
          for (let i = 0; i < v.shelves; i++) {
            const shelfId = await m.addShelf({ token: t, freezer_id: freezer._id, name: v.names[i] });
            for (let r = 1; r <= v.racks; r++) {
              const rackId = await m.addRack({ token: t, shelf_id: shelfId, name: `Rack #${r}` });
              for (let b = 1; b <= v.boxes; b++) await m.addBox({ token: t, rack_id: rackId, name: `Box ${b}`, rows: v.rows, cols: v.cols });
            }
          }
        }} />
      )}
      {dialog?.kind === 'newShelf' && freezer && (
        <ShelfDialog count={structure?.shelves.length ?? 0} onClose={close}
          onSubmit={v => m.addShelf({ token: t, freezer_id: freezer._id, name: v.name, position: v.position }).then(() => undefined)} />
      )}
      {dialog?.kind === 'renameShelf' && <ShelfDialog initialName={dialog.shelf.name} onClose={close} onSubmit={v => m.renameShelf({ token: t, id: dialog.shelf._id, name: v.name })} />}
      {dialog?.kind === 'deleteShelf' && <ConfirmDelete title="Delete shelf" what={dialog.shelf.name} impact={impact} onClose={close}
        onConfirm={async () => { await m.removeShelf({ token: t, id: dialog.shelf._id }); if (rack?.shelf_id === dialog.shelf._id) { setRackId(null); setBoxId(null); } }} />}
      {dialog?.kind === 'newRack' && (
        <RackDialog count={racksByShelf.get(dialog.shelf._id)?.length ?? 0} onClose={close}
          onSubmit={async v => { const id = await m.addRack({ token: t, shelf_id: dialog.shelf._id, name: v.name, position: v.position }); setRackId(id); setBoxId(null); }} />
      )}
      {dialog?.kind === 'renameRack' && <RackDialog initialName={dialog.rack.name} onClose={close} onSubmit={v => m.renameRack({ token: t, id: dialog.rack._id, name: v.name })} />}
      {dialog?.kind === 'deleteRack' && <ConfirmDelete title="Delete rack" what={dialog.rack.name} impact={impact} onClose={close}
        onConfirm={async () => { await m.removeRack({ token: t, id: dialog.rack._id }); if (rackId === dialog.rack._id) { setRackId(null); setBoxId(null); } }} />}
      {dialog?.kind === 'newBox' && <BoxDialog onClose={close} onSubmit={async v => { const id = await m.addBox({ token: t, rack_id: dialog.rack._id, ...v }); setBoxId(id); }} />}
      {dialog?.kind === 'renameBox' && <NameDialog title="Rename box" fieldLabel="Box name" initial={dialog.box.name} confirm="Save" onClose={close} onSubmit={name => m.renameBox({ token: t, id: dialog.box._id, name })} />}
      {dialog?.kind === 'deleteBox' && <ConfirmDelete title="Delete box" what={dialog.box.name} impact={impact} onClose={close}
        onConfirm={async () => { await m.removeBox({ token: t, id: dialog.box._id }); if (boxId === dialog.box._id) setBoxId(null); }} />}
      {dialog?.kind === 'sample' && (() => {
        const s = slotAt.get(`${dialog.row}:${dialog.col}`);
        const { box: b, row, col } = dialog;
        // Next empty well after this one, in the chosen fill order.
        const all = orderWells(Array.from({ length: b.rows * b.cols }, (_, i) => `${Math.floor(i / b.cols)}:${i % b.cols}`), fillOrder);
        const here = all.indexOf(`${row}:${col}`);
        const next = [...all.slice(here + 1), ...all.slice(0, here)].find(k => !slotAt.has(k));
        return (
          <SampleDialog key={`${b._id}:${row}:${col}`} position={`${letter(row)}${col + 1} in ${b.name}`} existing={!!s} initial={sampleValues(s)} defaultOwner={user?.full_name ?? ''} onClose={close}
            waiting={waitingForDialog}
            onNext={next ? () => { const [r2, c2] = next.split(':').map(Number); setDialog({ kind: 'sample', box: b, row: r2, col: c2 }); } : undefined}
            onSave={v => m.setSlot({
              token: t, box_id: b._id, row, col,
              sample_id: v.sample_id.trim() || undefined, label: v.label.trim() || undefined, sample_type: v.sample_type.trim() || undefined,
              owner: v.owner.trim() || undefined, volume: v.volume.trim() || undefined, barcode: v.barcode.trim() || undefined,
              expiry_date: v.expiry ? new Date(`${v.expiry}T00:00:00`).getTime() : undefined, notes: v.notes.trim() || undefined,
            }).then(() => undefined)}
            onDelete={() => m.clearSlot({ token: t, box_id: b._id, row, col })} />
        );
      })()}
    </div>
  );
}

function RowCells({ r, box, slotAt, onPick, selecting, selected, order, onDown, onEnter, wasDrag }: {
  r: number; box: Box; slotAt: Map<string, Slot>; onPick: (row: number, col: number) => void;
  selecting: boolean; selected: Set<string>; order: string[]; onDown: (key: string) => void; onEnter: (key: string) => void;
  wasDrag: () => boolean;
}) {
  return (
    <>
      <span style={{ alignSelf: 'center', textAlign: 'center', fontSize: 11, color: 'var(--text-muted)' }}>{letter(r)}</span>
      {Array.from({ length: box.cols }, (_, c) => {
        const s = slotAt.get(`${r}:${c}`);
        const st = slotState(s);
        const pos = `${letter(r)}${c + 1}`;
        const text = s ? (s.sample_id || s.label || '') : '';
        const style = st === 'empty'
          ? { background: 'var(--surface2)', color: 'var(--text-muted)', border: '1px dashed var(--border)' }
          : { background: STATE_STYLE[st].bg, color: STATE_STYLE[st].fg, border: '1px solid transparent' };
        const key = `${r}:${c}`;
        const isSel = !s && selected.has(key);
        const n = isSel ? order.indexOf(key) + 1 : 0;
        const selStyle = isSel ? { background: 'var(--accent-fill)', color: 'white', border: '1px solid var(--accent-fill)' } : {};
        return (
          <button key={c}
            onClick={() => { if (wasDrag()) return; if (!selecting || s) onPick(r, c); }}
            onPointerDown={e => {
              if (s) return;
              // Touch scrolls the page unless "Select wells" is on, so touch drags only start in that mode.
              if (e.pointerType === 'touch' && !selecting) return;
              e.preventDefault();
              // Touch captures the pointer to this cell; release it so dragging reaches the next wells.
              (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
              onDown(key);
            }}
            onPointerEnter={() => onEnter(key)}
            style={{ ...style, ...selStyle, borderRadius: 'var(--r-sm)', minHeight: 40, padding: 2, fontSize: 11, cursor: selecting && !s ? 'cell' : 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', touchAction: selecting ? 'none' : undefined, userSelect: 'none' }}
            aria-pressed={selecting && !s ? isSel : undefined}
            aria-label={s ? `${pos}: ${text}${st === 'soon' ? ', expires soon' : st === 'expired' ? ', expired' : ''}. Open` : selecting ? `${pos}: empty. ${isSel ? `Selected, number ${n}` : 'Select'}` : `${pos}: empty. Add a sample`}
            title={s ? `${pos} · ${text}${s.sample_type ? ` · ${s.sample_type}` : ''}` : selecting ? `${pos} · click or drag to select` : `${pos} · add a sample`}>
            {s ? <>{STATE_STYLE[st as 'ok'].mark}{text}</> : isSel ? <strong>{n}</strong> : <Icon name="plus" size={12} />}
          </button>
        );
      })}
    </>
  );
}

const DAY_CHOICES = [7, 30, 60, 90, 180];
const REMIND_CHOICES = [7, 14, 30, 60, 90, 180];

/** "N days" picker with a Custom option after the fixed choices. */
function DaysPicker({ value, onChange, choices, label }: { value: number; onChange: (d: number) => void; choices: number[]; label: string }) {
  const [custom, setCustom] = useState(!choices.includes(value));
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <select className="form-select" aria-label={label} value={custom ? 'custom' : String(value)} style={{ width: 130, display: 'inline-block' }}
        onChange={e => { if (e.target.value === 'custom') setCustom(true); else { setCustom(false); onChange(Number(e.target.value)); } }}>
        {choices.map(d => <option key={d} value={d}>{d} days</option>)}
        <option value="custom">Custom…</option>
      </select>
      {custom && (
        <><input type="number" min={1} max={3650} className="form-input" aria-label={`${label} (days)`} style={{ width: 90 }} value={value}
          onChange={e => { const n = Math.floor(Number(e.target.value)); if (n >= 1 && n <= 3650) onChange(n); }} /> days</>
      )}
    </span>
  );
}

/** How many days before expiry to raise the reminder, remembered on this device. */
function useRemindDays(): [number, (d: number) => void] {
  const [d, setD] = useState(() => { const n = Number(localStorage.getItem('labos.expiryRemindDays')); return n >= 1 ? n : 30; });
  return [d, (n: number) => { localStorage.setItem('labos.expiryRemindDays', String(n)); setD(n); }];
}

/** Banner on every Freezer tab: samples expired or expiring inside the reminder window. */
function ExpiryBanner({ token, remindDays, onOpen }: { token: string | undefined; remindDays: number; onOpen: () => void }) {
  const rows = useQuery(api.freezer.getExpiring, token ? { token, days: remindDays } : 'skip');
  if (!rows?.length) return null;
  const expired = rows.filter(r => r.expired).length;
  return (
    <div role="alert" style={{ marginBottom: 16, padding: '12px 16px', borderRadius: 'var(--r-lg)', background: expired ? 'var(--bad-bg)' : 'var(--warn-bg)', color: expired ? 'var(--bad-text)' : 'var(--warn-text)', border: `1px solid ${expired ? 'var(--bad-text)' : 'var(--warn-text)'}` }}>
      <strong>{expired ? '!! ' : '! '}{rows.length} sample{rows.length > 1 ? 's' : ''} {expired ? `expired or expire` : 'expire'} within {remindDays} days</strong>
      {expired > 0 && <span> ({expired} already expired)</span>}
      <button className="btn btn-sm btn-secondary" style={{ marginLeft: 12 }} onClick={onOpen}>See list</button>
    </div>
  );
}

function Expiring({ token, remindDays, setRemindDays }: { token: string | undefined; remindDays: number; setRemindDays: (d: number) => void }) {
  const [days, setDays] = useState(30);
  const rows = useQuery(api.freezer.getExpiring, token ? { token, days } : 'skip');
  return (
    <section aria-label="Expiring samples">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'center' }}>
        <label style={{ fontSize: 14 }}>Show samples that expire within{' '}
          <DaysPicker value={days} onChange={setDays} choices={DAY_CHOICES} label="Show samples expiring within" />
        </label>
        <label style={{ fontSize: 14 }}>Remind me when something is within{' '}
          <DaysPicker value={remindDays} onChange={setRemindDays} choices={REMIND_CHOICES} label="Expiry reminder window" />
          {' '}of expiring
        </label>
      </div>
      <div className="card" style={{ padding: 0, marginTop: 14 }}>
        {rows === undefined ? <p style={{ padding: 16, margin: 0 }}>Loading…</p>
          : rows.length === 0 ? <p style={{ padding: 24, margin: 0, color: 'var(--text-muted)' }}>Nothing expires in the next {days} days.</p>
            : <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr style={{ background: 'var(--surface2)', textAlign: 'left' }}>
                <th style={{ padding: 10 }}>Sample</th><th style={{ padding: 10 }}>Where</th><th style={{ padding: 10 }}>Expires</th>
              </tr></thead>
              <tbody>{rows.map(s => (
                <tr key={s._id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={{ padding: 10, fontWeight: 700 }}>{s.sample_id || s.label}</td>
                  <td style={{ padding: 10, color: 'var(--text-muted)' }}>{s.path}</td>
                  <td style={{ padding: 10 }}>
                    <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, background: s.expired ? 'var(--bad-bg)' : 'var(--warn-bg)', color: s.expired ? 'var(--bad-text)' : 'var(--warn-text)' }}>
                      {s.expired ? 'Expired ' : ''}{s.expiry_date ? new Date(s.expiry_date).toLocaleDateString() : ''}
                    </span>
                  </td>
                </tr>))}</tbody>
            </table>}
      </div>
    </section>
  );
}

const CLASSES = ['-80 °C', '-20 °C', '4 °C', 'Liquid nitrogen', 'Other / not set'];
/** Same grouping the server uses for the Storage column. */
const storageOf = (temp?: number) => temp === undefined ? CLASSES[4] : temp <= -150 ? CLASSES[3] : temp <= -60 ? CLASSES[0] : temp <= -10 ? CLASSES[1] : temp >= 0 && temp <= 10 ? CLASSES[2] : CLASSES[4];

/** Search every freezer for any sample, and download the matches (or everything) from the freezers you pick. */
function Search({ token, freezers }: { token: string | undefined; freezers: { _id: Id<'freezers'>; name: string; temperature?: number }[] }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(freezers.map(f => f._id)));
  const [scope, setScope] = useState<'matches' | 'all'>('matches');
  const [withLayout, setWithLayout] = useState(true);
  const convex = useConvex();
  const [busy, setBusy] = useState(false);
  const ids = freezers.filter(f => picked.has(f._id)).map(f => f._id);
  const term = q.trim();
  const data = useQuery(api.freezer.exportMany, token && ids.length ? { token, freezer_ids: ids, query: term.length >= 2 ? term : undefined } : 'skip');
  const classes = CLASSES.filter(c => freezers.some(f => storageOf(f.temperature) === c));
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleClass = (c: string) => {
    const group = freezers.filter(f => storageOf(f.temperature) === c).map(f => f._id as string);
    setPicked(p => { const n = new Set(p); const all = group.every(i => n.has(i)); group.forEach(i => all ? n.delete(i) : n.add(i)); return n; });
  };

  const download = async () => {
    if (!token || !ids.length) return toast.error('Choose at least one freezer.');
    setBusy(true);
    try {
      const rows = await convex.query(api.freezer.exportMany, { token, freezer_ids: ids, query: scope === 'matches' && term.length >= 2 ? term : undefined });
      if (scope === 'matches' && term.length < 2) { toast.error('Type a search first, or choose "Everything in the selected freezers".'); return; }
      if (rows.samples.length === 0) { toast.error('Nothing to download for this choice.'); return; }
      const XLSX = await import('xlsx');
      const lead = ['Freezer', 'Storage', 'Temperature C', 'Shelf', 'Rack', 'Box', 'Position', 'Sample ID', 'Name', 'Type', 'Owner', 'Volume', 'Expiry', 'Barcode', 'Label code', 'Notes'];
      const extra = [...new Set(rows.samples.flatMap(r => Object.keys(r)))].filter(k => !lead.includes(k));
      const wb = XLSX.utils.book_new();
      const sheet = XLSX.utils.json_to_sheet(rows.samples, { header: [...lead, ...extra] });
      sheet['!cols'] = [...lead, ...extra].map(h => ({ wch: Math.max(h.length + 2, 14) }));
      XLSX.utils.book_append_sheet(wb, sheet, 'Samples');
      if (withLayout) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.layout), 'Layout');
      const places = classes.filter(c => freezers.some(f => picked.has(f._id) && storageOf(f.temperature) === c)).join(', ');
      XLSX.writeFile(wb, `Samples ${scope === 'matches' ? `matching ${term.replace(/[^\w\-. ]+/g, '').slice(0, 30)}` : 'all'} (${places.replace(/[^\w\-.,° ]+/g, '')}) ${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success(`Downloaded ${rows.samples.length} sample${rows.samples.length === 1 ? '' : 's'}${rows.truncated ? ' (limit reached)' : ''}`);
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };

  return (
    <section aria-label="Search and download">
      <label htmlFor="fz-search" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Search any sample: ID, name, type, owner, barcode, notes, or where it is (shelf, rack, box, position)</label>
      <input id="fz-search" className="form-input" style={{ width: '100%', maxWidth: 520 }} value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. HeLa, S-00123, DNA, Rack 2" />

      <div className="card" style={{ padding: 14, marginTop: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Search and download from</div>
        {freezers.length === 0 ? <p style={{ margin: 0, color: 'var(--text-muted)' }}>No freezers yet.</p> : classes.map(c => {
          const group = freezers.filter(f => storageOf(f.temperature) === c);
          const all = group.every(f => picked.has(f._id));
          return (
            <div key={c} style={{ marginBottom: 8 }}>
              <label style={{ fontWeight: 600, fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" checked={all} onChange={() => toggleClass(c)} /> {c} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>({group.length} freezer{group.length === 1 ? '' : 's'})</span>
              </label>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', margin: '4px 0 0 22px' }}>
                {group.map(f => <label key={f._id} style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={picked.has(f._id)} onChange={() => toggle(f._id)} /> {f.name}</label>)}
              </div>
            </div>
          );
        })}
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center', marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
          <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="radio" name="fz-scope" checked={scope === 'matches'} onChange={() => setScope('matches')} /> Only samples matching my search</label>
          <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="radio" name="fz-scope" checked={scope === 'all'} onChange={() => setScope('all')} /> Everything in the selected freezers</label>
          <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={withLayout} onChange={e => setWithLayout(e.target.checked)} /> Include box layout sheet</label>
          <button className="btn btn-primary btn-sm" onClick={download} disabled={busy || !ids.length}>{busy ? 'Preparing…' : <><EmojiIcon glyph="⬇" />{" Download Excel"}</>}</button>
        </div>
      </div>

      <div className="card" style={{ padding: 0, marginTop: 14 }}>
        {!ids.length ? <p style={{ padding: 24, margin: 0, color: 'var(--text-muted)' }}>Choose at least one freezer above.</p>
          : term.length < 2 ? <p style={{ padding: 24, margin: 0, color: 'var(--text-muted)' }}>Type at least 2 characters to search. To download everything, choose "Everything in the selected freezers".</p>
            : data === undefined ? <p style={{ padding: 16, margin: 0 }}>Searching…</p>
              : data.samples.length === 0 ? <p style={{ padding: 24, margin: 0, color: 'var(--text-muted)' }}>No samples match “{term}”.</p>
                : <>
                  <p style={{ margin: 0, padding: '10px 12px', fontSize: 13, color: 'var(--text-muted)' }}>{data.samples.length} match{data.samples.length === 1 ? '' : 'es'}{data.samples.length > 100 ? ' (showing the first 100)' : ''}</p>
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{data.samples.slice(0, 100).map((s, i) => (
                    <li key={i} style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
                      <strong>{s['Sample ID'] || s.Name}</strong>{s.Type ? ` · ${s.Type}` : ''}{s.Owner ? ` · ${s.Owner}` : ''}
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{[s.Freezer, s.Storage, s.Shelf, s.Rack, s.Box, s.Position].filter(Boolean).join(' › ')}</div>
                    </li>))}</ul>
                </>}
      </div>
    </section>
  );
}

/** Reagents and supplies grouped by where they are kept (from Inventory), so one page shows samples and stock. */
function ReagentsByLocation({ token }: { token: string | undefined }) {
  const [q, setQ] = useState('');
  const stock = useQuery(api.receiving.stockLots, token ? { token } : 'skip');
  if (!stock) return <p style={{ color: 'var(--text-muted)' }}>Loading…</p>;
  const term = q.trim().toLowerCase();
  const items = stock.items.filter((i) => !term || [i.name, i.location, i.catalog_number].some((x) => (x ?? '').toLowerCase().includes(term)));
  const groups = new Map<string, typeof items>();
  for (const i of items) { const k = (i.location ?? '').trim() || 'No location set'; groups.set(k, [...(groups.get(k) ?? []), i]); }
  const now = Date.now();
  return (
    <section aria-label="Reagents by location">
      <input aria-label="Search reagents" placeholder="Search by name, catalog number or location…" value={q} onChange={(e) => setQ(e.target.value)} className="form-input" style={{ maxWidth: 360, marginBottom: 14 }} />
      {groups.size === 0 ? <p style={{ color: 'var(--text-muted)' }}>No reagents found. Receive a delivery or add inventory items; set where they are kept and they appear here.</p> : [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([loc, rows]) => (
        <div key={loc} className="card" style={{ padding: 0, marginBottom: 12, overflow: 'hidden' }}>
          <h3 style={{ margin: 0, padding: '10px 14px', fontSize: 14, background: 'var(--surface2)' }}>{loc} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>({rows.length})</span></h3>
          {rows.map((i) => {
            const low = i.minimum_quantity !== undefined && i.quantity <= i.minimum_quantity;
            const exp = i.expiry_date !== undefined && i.expiry_date < now + 30 * 86_400_000;
            return (
              <div key={i._id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '8px 14px', borderTop: '1px solid var(--border)', flexWrap: 'wrap', fontSize: 14 }}>
                <span style={{ flex: 1, minWidth: 180, fontWeight: 600 }}>{i.name}{i.catalog_number ? <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}> · {i.catalog_number}</span> : null}</span>
                <span>{i.quantity} {i.unit ?? ''}</span>
                {low && <span style={{ color: 'var(--bad-text)', fontWeight: 700, fontSize: 12 }}>Low stock</span>}
                {exp && i.expiry_date !== undefined && <span style={{ color: 'var(--warn-text)', fontWeight: 700, fontSize: 12 }}>{i.expiry_date < now ? 'Expired' : 'Expires'} {new Date(i.expiry_date).toLocaleDateString()}</span>}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
