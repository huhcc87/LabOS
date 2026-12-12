/**
 * A purchase order as a PDF: shown on screen, downloadable, and emailed (PDF attached) to the university's purchasing /
 * HR office, the vendor's sales rep, or anyone else. "Send" goes out from LabOS (replies come back to you, and you get
 * a copy); "Open in my email app" downloads the PDF and drafts the email in your own mail program, for when LabOS email
 * isn't set up or the office wants it from you.
 */
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { suppliersApi } from '../../lib/api';
import { poSubject, poText, type PoDetails, type UniversityDetails } from '../../../convex/poText';
import type { Supplier } from './SupplierFormModal';

type To = 'university' | 'vendor' | 'other';
export type PoNotice = { ok: boolean; text: string };
type Props = {
  orderId: string; poNumber: string; supplier: Supplier | null; university: UniversityDetails | null;
  canEditUniversity: boolean; onEditUniversity: () => void; notice?: PoNotice; onClose: () => void; onSent: () => void;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const errText = (e: unknown) => (e as { data?: unknown })?.data ? String((e as { data: unknown }).data) : e instanceof Error ? e.message : 'Something went wrong';
const label: React.CSSProperties = { fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 5 };
const split = (s: string) => s.split(/[\s,;]+/).filter(Boolean);
const uniTo = (u: UniversityDetails | null) => (u ? [u.email, u.cc].filter(Boolean).join(', ') : '');

export default function EmailPoDialog({ orderId, poNumber, supplier, university, canEditUniversity, onEditUniversity, notice, onClose, onSent }: Props) {
  const vendorEmail = supplier?.contact_email ?? '';
  const [to, setTo] = useState<To>('university');
  const [address, setAddress] = useState(uniTo(university));
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [po, setPo] = useState<PoDetails | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  const [pdfError, setPdfError] = useState('');

  // Build the PDF in the browser from the same details (and the same layout) the emailed copy uses.
  useEffect(() => {
    let url = '';
    let live = true;
    (async () => {
      try {
        const details = await suppliersApi.orderDetails(orderId);
        const { poPdf } = await import('../../../convex/poPdf');
        url = URL.createObjectURL(new Blob([poPdf(details)], { type: 'application/pdf' }));
        if (live) { setPo(details); setPdfUrl(url); } else URL.revokeObjectURL(url);
      } catch (e) {
        if (live) setPdfError(errText(e));
      }
    })();
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [orderId]);

  // The saved university details can change while this is open (edited from here).
  useEffect(() => { if (to === 'university') setAddress(uniTo(university)); }, [university, to]);

  const pick = (value: To) => {
    setTo(value);
    setAddress(value === 'university' ? uniTo(university) : value === 'vendor' ? vendorEmail : '');
  };
  const list = split(address);
  const ok = list.length > 0 && list.length <= 10 && list.every((a) => EMAIL.test(a));
  const name = to === 'university' ? university?.name ?? '' : to === 'vendor' ? supplier?.sales_rep_name || supplier?.name || '' : '';

  const download = () => {
    if (!pdfUrl) return;
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = `${poNumber}.pdf`;
    a.click();
  };

  const send = async () => {
    setBusy(true);
    try {
      await suppliersApi.emailOrder(orderId, list.join(', '), name, message);
      toast.success(`${poNumber} PDF sent to ${list.join(', ')}. You get a copy.`);
      onSent();
    } catch (e) {
      toast.error(errText(e), { duration: 8000 });
    } finally {
      setBusy(false);
    }
  };

  const openMailApp = () => {
    if (!po) return;
    download();
    const body = `${poText(po, `Hello ${list.length === 1 && name ? name : 'there'}`, message)}\n\n(${poNumber}.pdf is attached.)`;
    window.location.href = `mailto:${list.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(poSubject(po))}&body=${encodeURIComponent(body)}`;
    toast(`${poNumber}.pdf was downloaded. Attach it to the email before you send it.`, { duration: 8000 });
  };

  const choice = (value: To, title: string, hint: string, disabled = false) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '8px 10px', border: `1px solid ${to === value ? 'var(--accent)' : 'var(--border)'}`, borderRadius: 'var(--r-md)', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.55 : 1 }}>
      <input type="radio" name="po-to" checked={to === value} disabled={disabled} onChange={() => pick(value)} style={{ marginTop: 3 }} />
      <span><span style={{ fontWeight: 600, fontSize: 13, display: 'block' }}>{title}</span><span style={{ fontSize: 12, color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>{hint}</span></span>
    </label>
  );

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="po-email-title" onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--surface)', borderRadius: 'var(--r-2xl)', padding: 24, width: 980, maxWidth: '100%', maxHeight: '92vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.35)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <h3 id="po-email-title" style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>{poNumber}</h3>
          <button aria-label="Close" onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 24, cursor: 'pointer', color: 'var(--text-muted)' }}>×</button>
        </div>
        {notice && (
          <p role="status" style={{ margin: '0 0 14px', padding: '10px 12px', borderRadius: 'var(--r-md)', fontSize: 13, background: notice.ok ? 'rgba(34,197,94,0.12)' : 'rgba(234,179,8,0.14)', color: notice.ok ? 'var(--ok-text)' : 'var(--warn-text)' }}>
            {notice.text}
          </p>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 20 }}>
          {/* The PDF */}
          <section aria-label="Purchase order PDF" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--r-md)', overflow: 'hidden', minHeight: 420, background: 'var(--surface2)', display: 'flex' }}>
              {pdfUrl ? <iframe title={`${poNumber} PDF`} src={pdfUrl} style={{ flex: 1, border: 'none', minHeight: 420 }} />
                : <div style={{ margin: 'auto', fontSize: 13, color: pdfError ? 'var(--bad-text)' : 'var(--text-muted)', padding: 16 }}>{pdfError || 'Making the PDF…'}</div>}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-sm btn-secondary" disabled={!pdfUrl} onClick={download}>⬇ Download PDF</button>
              {pdfUrl && <a className="btn btn-sm btn-secondary" href={pdfUrl} target="_blank" rel="noopener noreferrer">Open in new tab</a>}
            </div>
          </section>

          {/* Sending it */}
          <section aria-label="Email the PDF">
            <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
              <legend style={{ ...label, marginBottom: 8 }}>Email the PDF to</legend>
              {choice('university', 'University purchasing / HR', university ? `${university.name} · ${uniTo(university)}` : 'No university email saved yet')}
              {choice('vendor', 'Vendor sales department', vendorEmail ? `${supplier?.sales_rep_name ? `${supplier.sales_rep_name} · ` : ''}${vendorEmail}` : `${supplier?.name ?? 'This vendor'} has no email yet. Add one on the supplier.`, !vendorEmail)}
              {choice('other', 'Someone else', 'Type any addresses')}
            </fieldset>
            {to === 'university' && !university && (
              <p style={{ fontSize: 12, color: 'var(--warn-text)', margin: '8px 0 0' }}>
                {canEditUniversity
                  ? <>Save your university's purchasing email once and every PO can go there. <button type="button" className="btn btn-sm btn-secondary" onClick={onEditUniversity}>Add university details</button></>
                  : 'Ask a lab manager to add the university details, or type the address below.'}
              </p>
            )}
            <div style={{ marginTop: 12 }}>
              <label style={label} htmlFor="po-to">To (separate several with commas)</label>
              <input id="po-to" className="form-input" type="text" inputMode="email" placeholder="purchasing@university.edu" value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={label} htmlFor="po-msg">Message (optional)</label>
              <textarea id="po-msg" className="form-input" rows={3} placeholder="e.g. Please process this order against the grant on the PO." value={message} onChange={(e) => setMessage(e.target.value)} />
            </div>
            <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>The email also lists the vendor, items, total, grant or account, ship-to and needed-by date. Replies come to you.</p>
            <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary" disabled={!ok || !po} onClick={openMailApp} style={{ flex: '1 1 160px' }}>Open in my email app</button>
              <button type="button" className="btn btn-primary" disabled={!ok || busy} onClick={send} style={{ flex: '1 1 120px' }}>{busy ? 'Sending…' : 'Send PDF'}</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
