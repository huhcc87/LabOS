import { useId, useState } from 'react';
import { BIOMEDICAL_SUPPLIERS, type SupplierEntry } from '../data/biomedicalSuppliers';

/**
 * Company-name box that suggests vendors from the directory as you type (drawn by the page, so it shows in every
 * browser, unlike <datalist>). Picking one hands back the directory entry so the form can fill in website and category.
 */
const BY_NAME = new Map<string, SupplierEntry>();
for (const s of BIOMEDICAL_SUPPLIERS) if (!BY_NAME.has(s.name)) BY_NAME.set(s.name, s);
const NAMES = [...BY_NAME.keys()].sort((a, b) => a.localeCompare(b));
const MAX_SHOWN = 8;

function matches(q: string): string[] {
  const t = q.trim().toLowerCase();
  if (!t) return NAMES.slice(0, MAX_SHOWN);
  const starts = NAMES.filter((n) => n.toLowerCase().startsWith(t));
  const inside = NAMES.filter((n) => !n.toLowerCase().startsWith(t) && n.toLowerCase().includes(t));
  return [...starts, ...inside].slice(0, MAX_SHOWN);
}

type Props = { value: string; onChange: (name: string) => void; onPick: (entry: SupplierEntry) => void; placeholder?: string };

export default function VendorNameInput({ value, onChange, onPick, placeholder }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const shown = BY_NAME.has(value) ? [] : matches(value);
  const isOpen = open && shown.length > 0;

  const pick = (name: string) => {
    onChange(name);
    onPick(BY_NAME.get(name)!);
    setOpen(false);
    setActive(-1);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && isOpen && active >= 0) { e.preventDefault(); pick(shown[active]); }
    else if (e.key === 'Escape' && isOpen) { e.stopPropagation(); setOpen(false); }
  };

  return (
    <div style={{ position: 'relative' }}>
      <input className="form-input" placeholder={placeholder} value={value} autoComplete="off"
        role="combobox" aria-autocomplete="list" aria-expanded={isOpen} aria-controls={listId}
        aria-activedescendant={isOpen && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
      {isOpen && (
        <ul id={listId} role="listbox" aria-label="Vendors in the directory"
          style={{ position: 'absolute', zIndex: 10, top: 'calc(100% + 4px)', left: 0, right: 0, margin: 0, padding: 4, listStyle: 'none', maxHeight: 260, overflowY: 'auto', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }}>
          {shown.map((n, i) => {
            const s = BY_NAME.get(n)!;
            return (
              <li key={n} id={`${listId}-${i}`} role="option" aria-selected={i === active}
                // mousedown, not click: the input's blur would close the list before a click lands.
                onMouseDown={(e) => { e.preventDefault(); pick(n); }} onMouseEnter={() => setActive(i)}
                style={{ padding: '7px 10px', borderRadius: 'var(--r-sm)', cursor: 'pointer', fontSize: 14, background: i === active ? 'var(--surface2)' : 'transparent' }}>
                <div style={{ fontWeight: 600 }}>{n}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{s.category}</div>
              </li>
            );
          })}
          {!value.trim() && <li aria-hidden style={{ padding: '6px 10px', fontSize: 12, color: 'var(--text-muted)' }}>Type to search {NAMES.length} vendors, or enter any name.</li>}
        </ul>
      )}
    </div>
  );
}
