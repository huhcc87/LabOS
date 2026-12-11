import { useState } from 'react';
import toast from 'react-hot-toast';
import { useNavigate } from '../../context/NavigationContext';
import { errText } from '../../lib/errors';
import { downloadText } from '../cart/cartExport';
import { TARGETS, type Target } from './mapping';
import { rowsCsv } from './report';
import { datasetName, type Outcome, type Transfer } from './useTransfer';

export const TARGET_PAGE: Record<Target, { page: string; label: string }> = {
  samples: { page: 'samples', label: 'Open Samples' }, inventory: { page: 'inventory', label: 'Open Inventory' }, orders: { page: 'reagent-cart', label: 'Open Reagent Cart' },
  equipment: { page: 'equipment', label: 'Open Equipment' }, notebook: { page: 'lab-notebook', label: 'Open Lab Notebook' },
};

/** Progress while rows are saved, then what happened to every row of every file. */
export function ImportStep({ t, onClose }: { t: Transfer; onClose: () => void }) {
  if (t.progress) {
    const { done, total } = t.progress;
    return (
      <div style={{ padding: '30px 0' }}>
        <p aria-live="polite" style={{ marginBottom: 12, fontSize: 15 }}>Saving {done.toLocaleString()} of {total.toLocaleString()}. Keep this window open.</p>
        <div className="tw-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Import progress"><div style={{ transform: `scaleX(${total ? done / total : 0})` }} /></div>
      </div>
    );
  }
  if (!t.outcomes.length) return <div className="tw-actions"><span className="tw-note">Nothing was brought in.</span><button type="button" className="btn btn-secondary" onClick={onClose}>Close</button></div>;
  return (
    <>
      {t.outcomes.map((o) => <OutcomeCard key={o.batchId} t={t} o={o} onClose={onClose} />)}
      <div className="tw-actions">
        <span className="tw-note">Keep your old account until you have looked through your data here. You can undo an import later under Move Data In.</span>
        <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
      </div>
    </>
  );
}

function OutcomeCard({ t, o, onClose }: { t: Transfer; o: Outcome; onClose: () => void }) {
  const navigate = useNavigate();
  const [undone, setUndone] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const d = t.datasets.find((x) => x.key === o.dataset)!;
  const of = (s: string) => o.results.filter((r) => r.state === s);
  const blocked = t.checked[d.key].filter((r) => r.problems.length).map((r) => ({ row: r.row, note: r.problems.join('; ') }));
  const left = [...blocked, ...of('duplicate'), ...of('failed')];
  const noted = of('added').filter((r) => r.note);
  const undo = async () => {
    if (!window.confirm(`Undo this import? The ${of('added').length} records it added are removed. Anything edited since is kept.`)) return;
    setBusy(true);
    try { setUndone(await t.undoBatch(o.batchId)); toast.success('Import undone'); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <h3 style={{ fontSize: 16, marginBottom: 12 }}>{datasetName(d)} <span className="tw-note">{TARGETS.find((x) => x.key === o.target)!.label}</span></h3>
      {o.error && <p className="tw-bad" role="alert" style={{ marginBottom: 12, fontSize: 14 }}>Stopped part-way: {o.error}. Import the same file again to carry on; rows already saved are skipped.</p>}
      {undone !== null ? <p style={{ fontSize: 14 }}>This import was undone.{undone ? ` ${undone} records were kept because they are in use or were edited.` : ''}</p> : (
        <>
          <div className="tw-counts">
            <div><b className="tw-ok">{of('added').length.toLocaleString()}</b><span>brought in</span></div>
            <div><b>{of('duplicate').length.toLocaleString()}</b><span>already here, left alone</span></div>
            <div><b className={blocked.length + of('failed').length ? 'tw-bad' : undefined}>{(blocked.length + of('failed').length).toLocaleString()}</b><span>not brought in</span></div>
          </div>
          {noted.length > 0 && <details style={{ marginBottom: 12, fontSize: 13 }}><summary>{noted.length} brought in without a freezer position</summary><ul style={{ margin: '8px 0 0 18px' }}>{noted.slice(0, 50).map((r, i) => <li key={i}>Row {r.row}: {r.note}</li>)}</ul></details>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => { navigate(TARGET_PAGE[o.target].page); onClose(); }}>{TARGET_PAGE[o.target].label}</button>
            {left.length > 0 && <button type="button" className="btn btn-sm btn-secondary" onClick={() => downloadText('not-imported.csv', rowsCsv(d, left))}>{left.length === 1 ? "Download the row left out" : `Download the ${left.length} rows left out`}</button>}
            {of('added').length > 0 && <button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={undo}>{busy ? 'Undoing…' : 'Undo this import'}</button>}
          </div>
        </>
      )}
    </section>
  );
}
