import { useEffect, useState } from 'react';
import { productSearchApi } from '../../lib/api';
import { errText } from '../../lib/errors';

/** One product page found on a vendor site. Prices are not known from search, so there is none. */
export interface VendorHit { name: string; vendor: string; catalog: string; size: string; url: string; exact: boolean }

type Props = {
  /** The search to run. Empty shows nothing. */
  term: string;
  onRequest: (hit: VendorHit) => void;
};

/** Live vendor-site matches for a product name or catalog number, each with a Request button. */
export function VendorResults({ term, onRequest }: Props) {
  const [state, setState] = useState<{ hits: VendorHit[]; isBusy: boolean; error: string }>({ hits: [], isBusy: false, error: '' });

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!term) return;
    // A slower, older search must not overwrite a newer one.
    let isCurrent = true;
    setState({ hits: [], isBusy: true, error: '' });
    productSearchApi.search(term)
      .then((r) => { if (isCurrent) setState({ hits: r.data.hits, isBusy: false, error: '' }); })
      .catch((e: unknown) => { if (isCurrent) setState({ hits: [], isBusy: false, error: errText(e) }); });
    return () => { isCurrent = false; };
  }, [term, attempt]);

  if (!term) return null;
  const { hits, isBusy, error } = state;
  const muted: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 13, margin: '0 0 8px' };

  return (
    <div>
      <div aria-live="polite">
        {isBusy && <p style={muted}>Searching vendor sites…</p>}
        {error && <p role="alert" style={{ ...muted, color: 'var(--warn-text)' }}>{error} <button type="button" className="btn btn-secondary" style={{ padding: '2px 10px', fontSize: 12, marginLeft: 6 }} onClick={() => setAttempt((n) => n + 1)}>Try again</button></p>}
        {!isBusy && !error && hits.length === 0 && <p style={muted}>No vendor page matched “{term}”. Try the product name or the catalog number on its own.</p>}
      </div>
      {hits.map((h) => (
        <div key={h.url} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderTop: '1px solid var(--border)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              {h.name}
              {h.exact && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, color: 'var(--ok-text)', background: 'var(--ok-bg)', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>Exact match</span>}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{[h.vendor, h.catalog && `Cat. ${h.catalog}`, h.size].filter(Boolean).join(' · ')}</div>
          </div>
          <a href={h.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }} aria-label={`Open ${h.name} on ${h.vendor}`}>View page</a>
          <button type="button" className="btn btn-primary" onClick={() => onRequest(h)}>Request</button>
        </div>
      ))}
      {hits.length > 0 && <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '8px 0 0' }}>Found by web search. Check the catalog number, size and price on the vendor page before you submit.</p>}
    </div>
  );
}
