import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { errText } from '../lib/errors';
import LabBanner from '../components/LabBanner';
import { BackupsPanel } from '../features/transfer/BackupsPanel';
import TransferWizard from '../features/transfer/TransferWizard';
import { TARGETS } from '../features/transfer/mapping';

const STATUS: Record<string, { text: string; color: string }> = {
  done: { text: 'Finished', color: 'var(--ok-text)' },
  importing: { text: 'Stopped part-way', color: 'var(--warn-text)' },
  undoing: { text: 'Undo not finished', color: 'var(--warn-text)' },
  undone: { text: 'Undone', color: 'var(--text-muted)' },
};

/** Start an import, see every past one, and take one back. */
export default function DataTransferPage() {
  const { token } = useAuth();
  const canImport = usePermissions().atLeast('manager');
  const rows = useQuery(api.dataTransfer.history, token && canImport ? { token } : 'skip');
  const undo = useMutation(api.dataTransfer.undo);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const takeBack = async (id: Id<'transfer_batches'>, added: number) => {
    if (!window.confirm(`Undo this import? Up to ${added} records are removed. Anything edited or used since is kept.`)) return;
    setBusy(id);
    try {
      let r;
      do r = await undo({ token: token!, batch_id: id }); while (!r.done);
      toast.success(r.kept ? `Undone. ${r.kept} kept because they are in use or were edited.` : 'Import undone');
    } catch (e) { toast.error(errText(e)); } finally { setBusy(null); }
  };

  return (
    <div className="page" style={{ maxWidth: 1100, margin: '0 auto' }}>
      <LabBanner title="Move Data In" subtitle="Bring samples, freezers, stock, orders, equipment and notebook pages from another app or a spreadsheet" />
      {!canImport ? <div className="card">Ask a lab manager or your PI to bring data in.</div> : (
        <>
          <div className="card" style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', marginBottom: 20 }}>
            <p style={{ flex: '1 1 320px', margin: 0, lineHeight: 1.55 }}>You see every row before it is saved. Records LabOS already has are left alone, and an import can be undone.</p>
            <button className="btn btn-primary" onClick={() => setOpen(true)}>Start a transfer</button>
          </div>
          <h2 style={{ fontSize: 18, marginBottom: 12 }}>Past imports</h2>
          {!rows ? <p style={{ color: 'var(--text-muted)' }}>Loading…</p> : !rows.length ? <p style={{ color: 'var(--text-muted)' }}>No imports yet.</p> : (
            <div className="table-wrapper" style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead><tr><th>File</th><th>From</th><th>Kind</th><th>Added</th><th>Left out</th><th>By</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r._id}>
                      <td style={{ overflowWrap: 'anywhere' }}>{r.file_name}<div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{new Date(r.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</div></td>
                      <td>{r.source}</td>
                      <td>{TARGETS.find((t) => t.key === r.target)?.label}</td>
                      <td>{r.added}</td>
                      <td>{Math.max(0, r.total_rows - r.added)}</td>
                      <td>{r.by}</td>
                      <td style={{ color: STATUS[r.status]?.color }}>{STATUS[r.status]?.text ?? r.status}{r.status === 'undone' && r.kept_on_undo ? `, ${r.kept_on_undo} kept` : ''}</td>
                      <td>{r.status !== 'undone' && r.added > 0 && <button className="btn btn-sm btn-secondary" disabled={busy !== null} onClick={() => takeBack(r._id, r.added)}>{busy === r._id ? 'Undoing…' : 'Undo'}</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <BackupsPanel />
        </>
      )}
      {open && <TransferWizard onClose={() => setOpen(false)} />}
    </div>
  );
}
