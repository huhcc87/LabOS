/**
 * The lab's university details for purchase orders: the purchasing / HR office that receives POs (and anyone copied),
 * plus the institution, department and ship-to address printed on every new PO. Managers edit; everyone else can see.
 */
import { useState } from 'react';
import toast from 'react-hot-toast';
import { suppliersApi } from '../../lib/api';
import type { UniversityDetails } from '../../../convex/poText';

type Props = { details: UniversityDetails | null; canEdit: boolean; onClose: () => void; onSaved: (d: UniversityDetails) => void };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const errText = (e: unknown) => (e as { data?: unknown })?.data ? String((e as { data: unknown }).data) : e instanceof Error ? e.message : 'Something went wrong';
const label: React.CSSProperties = { fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 5 };

export default function UniversityDetailsModal({ details, canEdit, onClose, onSaved }: Props) {
  const [f, setF] = useState({
    name: details?.name ?? 'Purchasing', email: details?.email ?? '', cc: details?.cc ?? '',
    institution: details?.institution ?? '', department: details?.department ?? '', ship_to: details?.ship_to ?? '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    setBusy(true);
    try {
      await suppliersApi.setPurchasingContact(f);
      const saved = await suppliersApi.purchasingContact();
      toast.success('University details saved. New POs use them.');
      if (saved) onSaved(saved);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const field = (k: keyof typeof f, title: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label style={label} htmlFor={`uni-${k}`}>{title}</label>
      <input id={`uni-${k}`} className="form-input" value={f[k]} onChange={set(k)} readOnly={!canEdit} {...props} />
    </div>
  );

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="uni-title" onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--surface)', borderRadius: 'var(--r-2xl)', padding: 28, width: 560, maxWidth: '100%', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.35)' }}>
        <h3 id="uni-title" style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>University details</h3>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 16 }}>
          Where your lab's purchase orders go, and what every new PO PDF prints at the top.{canEdit ? '' : ' Only lab managers can change these.'}
        </p>
        <fieldset style={{ border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '12px 14px', margin: '0 0 14px', display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 10 }}>
          <legend style={{ fontSize: 12, fontWeight: 700, padding: '0 6px' }}>Purchasing / HR office</legend>
          {field('name', 'Office name', { placeholder: 'Procurement Services' })}
          {field('email', 'Email *', { type: 'email', placeholder: 'purchasing@university.edu' })}
          <div style={{ gridColumn: '1 / -1' }}>{field('cc', 'Also send to (optional)', { placeholder: 'grants@university.edu, dept-admin@university.edu' })}</div>
        </fieldset>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {field('institution', 'Institution', { placeholder: 'University name' })}
          {field('department', 'Department', { placeholder: 'Department of …' })}
        </div>
        <div style={{ marginTop: 10 }}>
          <label style={label} htmlFor="uni-ship_to">Ship-to address</label>
          <textarea id="uni-ship_to" className="form-input" rows={3} placeholder={'Building, room\nStreet\nCity, State ZIP'} value={f.ship_to} onChange={set('ship_to')} readOnly={!canEdit} />
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} style={{ flex: 1 }}>{canEdit ? 'Cancel' : 'Close'}</button>
          {canEdit && <button type="button" className="btn btn-primary" disabled={busy || !EMAIL.test(f.email.trim())} onClick={save} style={{ flex: 1 }}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
      </div>
    </div>
  );
}
