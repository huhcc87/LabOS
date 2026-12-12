import { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import Barcode from '../components/Barcode';
import toast from 'react-hot-toast';
import { useMutation, useQuery } from 'convex/react';
import { createPortal } from 'react-dom';
import { api } from '../../convex/_generated/api';
import { useAuth } from '../context/AuthContext';
import { errText } from '../lib/errors';
import EmojiIcon from '../components/EmojiIcon';
import Fold from '../components/Fold';
import { SelectOrCustom } from '../components/SelectOrCustom';
import { INST_PREFIX, qrValueFor, isPublicAppBase } from '../features/instruments/instrumentQr';
import { labelQrText } from '../features/labels/scanCode';
import { qrSide, printedLines, labelsToSave, type LabelField, type LabelLayout } from '../features/labels/labelLayout';
import { PRESETS, OTHER } from '../features/instruments/InstrumentBooking';
import { ZEBRA_VENDOR_ID, labelsToZpl, pairErrorMessage, sendZpl, type Dpi } from '../lib/zebraUsb';

// ─── Label presets (mm) ───────────────────────────────────────────────────────
interface LabelSize {
  id: string;
  name: string;
  description: string;
  widthMm: number;
  heightMm: number;
  layout: 'sheet' | 'roll';
  cols?: number;
  rows?: number;
  // sheet margins / gutters (mm)
  sheetMarginX?: number;
  sheetMarginY?: number;
  gutterX?: number;
  gutterY?: number;
}

const LABEL_SIZES: LabelSize[] = [
  { id: 'dymo30334', name: 'Dymo 30334 Multi-Purpose', description: '25 × 54 mm — perfect for racks', widthMm: 54, heightMm: 25, layout: 'roll' },
  { id: 'dymo30336', name: 'Dymo 30336 Multi-Purpose', description: '25 × 54 mm', widthMm: 54, heightMm: 25, layout: 'roll' },
  { id: 'cryo', name: 'Cryo vial label', description: '19 × 13 mm — fits 2 mL vials', widthMm: 19, heightMm: 13, layout: 'roll' },
  { id: 'cryomicro', name: 'Cryo micro label', description: '38 × 6.4 mm — wrap around tubes', widthMm: 38, heightMm: 6.4, layout: 'roll' },
  { id: 'avery5160', name: 'Avery 5160 (Letter sheet)', description: '67.7 × 25.4 mm — 30 per page', widthMm: 67.7, heightMm: 25.4, layout: 'sheet', cols: 3, rows: 10, sheetMarginX: 4.7, sheetMarginY: 12.7, gutterX: 3.2, gutterY: 0 },
  { id: 'avery5163', name: 'Avery 5163 (Letter sheet)', description: '101.6 × 50.8 mm — 10 per page', widthMm: 101.6, heightMm: 50.8, layout: 'sheet', cols: 2, rows: 5, sheetMarginX: 4, sheetMarginY: 12.7, gutterX: 4.7, gutterY: 0 },
  { id: 'generic50', name: 'Generic 50 × 30 mm', description: 'Standard small label', widthMm: 50, heightMm: 30, layout: 'roll' },
  { id: 'zebra4x6', name: 'Zebra 4 × 6 in (shipping)', description: '101.6 × 152.4 mm — Zebra GX430t roll', widthMm: 101.6, heightMm: 152.4, layout: 'roll' },
];

// ─── Custom field types ───────────────────────────────────────────────────────

const DEFAULT_FIELDS: LabelField[] = [
  { key: 'name', label: 'Name', value: '', show: true },
  { key: 'lab', label: 'Lab', value: '', show: false },
  { key: 'notes', label: 'Notes', value: '', show: false },
  { key: 'type', label: 'Type', value: '', show: true },
  { key: 'origin', label: 'Origin', value: '', show: true },
  { key: 'purpose', label: 'Purpose', value: '', show: true },
  { key: 'owner', label: 'Owner', value: '', show: true },
  { key: 'date', label: 'Prep Date', value: new Date().toISOString().slice(0, 10), show: true },
  { key: 'expiry', label: 'Expires', value: '', show: true },
  { key: 'storage', label: 'Storage', value: '', show: false },
  { key: 'lot', label: 'Lot #', value: '', show: false },
  { key: 'hazard', label: 'Hazard', value: '', show: false },
  { key: 'concentration', label: 'Concentration', value: '', show: false },
  { key: 'volume', label: 'Volume', value: '', show: false },
];

// ─── Drop-down choices for each label field (every list also has "+ Custom…") ───
const FIELD_OPTIONS: Record<string, string[]> = {
  type: ['Blood', 'Plasma', 'Serum', 'Whole blood', 'Tissue', 'Biopsy', 'DNA', 'RNA', 'Protein', 'Cell line', 'Urine', 'Saliva', 'Stool', 'Bacterial culture', 'Plasmid'],
  origin: ['Human', 'Mouse', 'Rat', 'Rabbit', 'Zebrafish', 'Pig', 'Bacterial', 'Yeast', 'Plant', 'Cell culture', 'Synthetic'],
  purpose: ['Research', 'Diagnostic', 'Long-term storage', 'Control', 'Standard', 'Quality control', 'Training', 'Shipment'],
  lab: [],
  storage: ['-80 °C freezer', '-20 °C freezer', '4 °C refrigerator', 'Room temperature', 'Liquid nitrogen', 'Dry ice'],
  hazard: ['None', 'Biohazard (BSL-1)', 'Biohazard (BSL-2)', 'Biohazard (BSL-3)', 'Flammable', 'Corrosive', 'Toxic', 'Oxidizer', 'Radioactive', 'Carcinogen'],
  concentration: ['1 mg/mL', '10 mg/mL', '100 ng/µL', '1 M', '100 mM', '10 mM', '1X', '10X'],
  volume: ['50 µL', '100 µL', '200 µL', '500 µL', '1 mL', '2 mL', '5 mL', '10 mL', '50 mL'],
};

/** Expiry: quick choices counted from the prep date, or any date. */
function ExpiryPicker({ value, prep, onChange }: { value: string; prep: string; onChange: (v: string) => void }) {
  const base = new Date(prep && !Number.isNaN(Date.parse(prep)) ? prep : Date.now());
  const add = (days: number) => { const d = new Date(base); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10); };
  const presets = ([[30, '30 days'], [90, '90 days'], [180, '180 days'], [365, '1 year'], [730, '2 years']] as const).map(([d, l]) => ({ v: add(d), l: `${l} (${add(d)})` }));
  const [custom, setCustom] = useState(false);
  const isCustom = custom || (!!value && !presets.some(p => p.v === value));
  const box: React.CSSProperties = { padding: '5px 8px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 12, width: '100%' };
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <select aria-label="Expiry" value={isCustom ? '__custom__' : value} style={box}
        onChange={e => { if (e.target.value === '__custom__') setCustom(true); else { setCustom(false); onChange(e.target.value); } }}>
        <option value="">No expiry</option>
        {presets.map(p => <option key={p.v} value={p.v}>{p.l}</option>)}
        <option value="__custom__">+ Custom date…</option>
      </select>
      {isCustom && <input type="date" aria-label="Custom expiry date" value={value} onChange={e => onChange(e.target.value)} style={box} />}
    </div>
  );
}

/** The value box for one label field: a drop-down with a custom entry where there are common choices, a date picker for dates. */
function FieldValue({ f, extra, prep, onChange }: { f: LabelField; extra?: string[]; prep: string; onChange: (v: string) => void }) {
  const box: React.CSSProperties = { padding: '5px 8px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 12, width: '100%' };
  if (f.key === 'date') return <input type="date" aria-label={f.label} value={f.value} onChange={e => onChange(e.target.value)} style={box} />;
  if (f.key === 'expiry') return <ExpiryPicker value={f.value} prep={prep} onChange={onChange} />;
  const base = FIELD_OPTIONS[f.key];
  const opts = base ? [...new Set([...(extra ?? []), ...base])] : undefined;
  if (!opts?.length) return <input value={f.value} placeholder={`${f.label.toLowerCase()}…`} onChange={e => onChange(e.target.value)} style={box} />;
  return <SelectOrCustom label={f.label} noneLabel="Not set" options={f.value && !opts.includes(f.value) ? [f.value, ...opts] : opts} value={f.value} onChange={onChange} style={{ fontSize: 12 }} />;
}

// ─── Presets by entity type ───────────────────────────────────────────────────
const ENTITY_PRESETS: Record<string, { label: string; emoji: string; fields: Partial<Record<string, { value?: string; show?: boolean }>> }> = {
  sample: {
    label: 'Sample / Specimen', emoji: '🧪',
    fields: { name: { show: true }, type: { show: true }, origin: { show: true }, purpose: { show: true }, date: { show: true }, storage: { show: true }, hazard: { show: true } },
  },
  reagent: {
    label: 'Reagent / Chemical', emoji: '⚗️',
    fields: { name: { show: true }, type: { show: true }, lot: { show: true }, expiry: { show: true }, concentration: { show: true }, storage: { show: true }, hazard: { show: true } },
  },
  plasmid: {
    label: 'Plasmid / Vector', emoji: '🧬',
    fields: { name: { show: true }, type: { show: true }, origin: { show: true }, owner: { show: true }, date: { show: true }, storage: { show: true } },
  },
  freezerbox: {
    label: 'Freezer / Box', emoji: '🧊',
    fields: { name: { show: true }, type: { show: true }, owner: { show: true }, date: { show: true }, storage: { show: true } },
  },
  equipment: {
    label: 'Equipment', emoji: '🔭',
    fields: { name: { show: true }, type: { show: true }, owner: { show: true }, date: { show: true }, lot: { show: true } },
  },
  custom: {
    label: 'Blank / Custom', emoji: '🏷️',
    fields: {},
  },
};

// ─── Known printer models ─────────────────────────────────────────────────────
const KNOWN_PRINTERS = [
  { id: 'dymo',    name: 'Dymo LabelWriter', models: '450 · 550 · 4XL',             vendorId: 0x0922, accent: '#e74c3c', icon: '🔴' },
  { id: 'brother', name: 'Brother QL Series', models: 'QL-800 · 820NWB · 1110NWB',  vendorId: 0x04f9, accent: '#2980b9', icon: '🔵' },
  { id: 'zebra',   name: 'Zebra GX / ZD / ZT', models: 'GX430t · GX420t · ZD420 · ZT230', vendorId: 0x0a5f, accent: '#27ae60', icon: '🟢' },
  { id: 'any',     name: 'Other / Generic',  models: 'Any USB label printer',        vendorId: null,   accent: '#8e44ad', icon: '🔌' },
] as const;

// USB vendor ids of common label/thermal printers, used to recognise a printer the browser already has access to.
const PRINTER_VENDORS: Record<number, string> = {
  0x0922: 'Dymo', 0x04f9: 'Brother', 0x0a5f: 'Zebra', 0x04b8: 'Epson', 0x1203: 'TSC', 0x195f: 'Godex', 0x0dd4: 'Custom', 0x20d1: 'Munbyn',
};
const printerLabel = (d: { vendorId: number; productName?: string | null }): string =>
  d.productName || `${PRINTER_VENDORS[d.vendorId] ?? 'USB'} label printer`;

// A sample sent to this page: its code (the sample ID) and the text for each label field key.
interface LabelHandoff { code: string; details: Record<string, string> }
const LABEL_HANDOFF_KEY = 'labos_label_handoff';

const pad2 = (n: number) => String(n).padStart(2, '0');
/** "YYYY-MM-DD HH:MM" in local time, printed on serial-numbered labels. */
const fmtStamp = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

// ─── Unique ID generator ──────────────────────────────────────────────────────
function generateLabId(prefix = 'LAB'): string {
  const yr = new Date().getFullYear();
  const ABC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  // Unbiased: keep only bytes below 252 (7 × 36) before taking % 36.
  let rand = '';
  while (rand.length < 6) for (const b of crypto.getRandomValues(new Uint8Array(8))) if (b < 252 && rand.length < 6) rand += ABC[b % 36];
  return `${prefix}-${yr}-${rand}`;
}

// ─── Typography & color settings ─────────────────────────────────────────────
interface Typography {
  namePt: number;
  fieldPt: number;
  uidPt: number;
  qrPct: number;
  fontFamily: string;
  nameColor: string;
  fieldColor: string;
  fieldLabelColor: string;
  labelBg: string;
  borderColor: string;
  brandColor: string;
  fontCustom: string;          // any installed font name, tried before the chosen family
  nameWeight: number;
  fieldWeight: number;
  italicName: boolean;
  lineHeight: number;
  letterSpacing: number;       // px
  align: 'left' | 'center' | 'right';
  qrSide: 'left' | 'right';
  showHeader: boolean;
  showFieldLabels: boolean;
  upperLabels: boolean;
  borderStyle: 'dashed' | 'solid' | 'none';
  radius: number;              // px
  spacing: number;             // % of the automatic padding and gaps
  layout: LabelLayout;         // minimal: code, name and ID only, fits every label size
}

const DEFAULT_TYPOGRAPHY: Typography = {
  namePt: 8, fieldPt: 6, uidPt: 5, qrPct: 60,
  fontFamily: 'system',
  nameColor: '#0f172a',
  fieldColor: '#1e293b',
  fieldLabelColor: '#94a3b8',
  labelBg: '#ffffff',
  borderColor: '#94a3b8',
  brandColor: '#94a3b8',
  fontCustom: '',
  nameWeight: 800, fieldWeight: 600, italicName: false,
  lineHeight: 1.12, letterSpacing: 0,
  align: 'left', qrSide: 'left',
  showHeader: true, showFieldLabels: true, upperLabels: false,
  borderStyle: 'dashed', radius: 0, spacing: 100, layout: 'full',
};
/** Older saved labels and templates lack the newer options, so fill them from the defaults. */
const withTypoDefaults = (t?: Partial<Typography>): Typography => ({ ...DEFAULT_TYPOGRAPHY, ...(t ?? {}) });

const FONT_FAMILIES: Record<string, { label: string; css: string }> = {
  system:    { label: 'System (default)',  css: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  mono:      { label: 'Monospace',         css: 'ui-monospace, "Courier New", monospace' },
  serif:     { label: 'Serif',             css: 'Georgia, "Times New Roman", serif' },
  condensed: { label: 'Condensed',         css: '"Arial Narrow", Arial, sans-serif' },
  rounded:   { label: 'Rounded',           css: '"Trebuchet MS", Tahoma, sans-serif' },
};

// ─── Saved template ───────────────────────────────────────────────────────────
interface LabelTemplate {
  id: string;
  name: string;
  createdAt: string;
  entityType: string;
  sizeId: string;
  customW?: string;
  customH?: string;
  codeType?: 'qrcode' | 'datamatrix';
  qrLink?: boolean;
  showQr: boolean;
  showBarcode: boolean;
  brand: string;
  fields: LabelField[];
  copies: number;
  typo: Typography;
}

const MIN_FIT = 0.3;
/** Text shrunk below this share of its normal size is too small to read on a printed label. */
const SMALL_FIT = 0.8;
// Label details are saved this long after the last change; big serial runs are saved when printed instead.
const AUTOSAVE_MS = 800;
const AUTOSAVE_MAX = 100;

// The label you were working on is remembered in this browser, so it is still there next visit.
const DRAFT_KEY = 'labos_label_draft';
type LabelDraft = Partial<Pick<LabelTemplate, 'entityType' | 'sizeId' | 'customW' | 'customH' | 'codeType' | 'qrLink' | 'showQr' | 'showBarcode' | 'brand' | 'fields' | 'copies' | 'typo'>>;
const readDraft = (): LabelDraft => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') ?? {}; } catch { return {}; } };

// ─── Single-label preview (used both on-screen and in print) ──────────────────
type LabelCardProps = React.ComponentProps<typeof LabelInner>;

/** Remounts the label whenever its content or size changes, so the auto-fit below starts again from full size. */
function LabelCard(props: LabelCardProps) {
  const sig = JSON.stringify([props.qrLink, props.size.widthMm, props.size.heightMm, props.fields, props.uid, props.serial, props.stamp, props.codeType, props.showQr, props.showBarcode, props.brand, props.typo]);
  return <LabelInner key={sig} {...props} />;
}

function LabelInner({
  size, fields, uid, codeType, showQr, showBarcode, brand, typo, serial, stamp, onClip, qrLink,
}: {
  size: LabelSize;
  fields: LabelField[];
  uid: string;
  serial?: string; // "3/100"
  stamp?: string;  // "2026-11-29 21:30"
  codeType: 'qrcode' | 'datamatrix'; // the 2D code drawn when "2D code" is on
  showQr: boolean;
  showBarcode: boolean;
  brand: string;
  typo: Typography;
  qrLink?: boolean; // the QR holds a LabOS link (phone cameras open it) instead of the bare code
  onClip?: (clipped: boolean) => void; // told once the fit settles: is some text still cut off?
}) {
  const pxPerMm = 3.78;
  // Auto-fit: shrink text (and the code a little) in small steps until everything fits the label.
  const [fit, setFit] = useState(1);
  const textRef = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || !el.clientHeight) return; // hidden: nothing to measure
    // The details column clips its own overflow, so check it as well as the whole label.
    const clipped = (e: HTMLElement | null) => !!e && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1);
    const over = clipped(el) || clipped(colRef.current);
    if (over && fit > MIN_FIT) setFit(+(fit - 0.05).toFixed(2));
    else onClip?.(over || fit < SMALL_FIT); // cut off, or shrunk too small to read
  }, [fit]);
  const w = size.widthMm * pxPerMm;
  const h = size.heightMm * pxPerMm;

  const isTiny = size.heightMm < 14;
  const visibleFields = fields.filter(f => f.show && f.value.trim());
  const minimal = typo.layout === 'minimal';

  // Everything scales with the label: 50 × 30 mm is the reference, so big labels get bigger text and small ones smaller.
  const base = Math.min(2.4, Math.max(0.55, Math.min(w / 189, h / 113)));
  const pad = Math.max(2, Math.round(Math.min(w, h) * 0.05 * (typo.spacing / 100)));
  const showHeader = typo.showHeader && !isTiny && !minimal;
  const hasCode = showQr || showBarcode;
  const barcodeOnly = showBarcode && !showQr;
  const stripH = Math.max(10, h * 0.13);

  // QR: as tall as the label allows (leaving room for the header/strip), never more than ~42% of the width.
  // Minimal shows the 2D code alone; its barcode strip appears only when there is no 2D code.
  const showStrip = showBarcode && hasCode && !isTiny && (!minimal || barcodeOnly);
  const roomH = h - 2 - pad * 2 - (showHeader ? base * typo.uidPt * 2.6 : 0) - (showQr && showStrip ? stripH + 3 : 0);
  const qrSize = qrSide({ w, roomH, qrPct: typo.qrPct, minimal });
  const quiet = Math.max(1, Math.round(qrSize * 0.06)); // white margin scanners need round the code

  const baseFf = FONT_FAMILIES[typo.fontFamily]?.css ?? FONT_FAMILIES.system.css;
  const custom = typo.fontCustom.replace(/["';{}\\]/g, '').trim();
  const ff = custom ? `"${custom}", ${baseFf}` : baseFf;
  const sz = (pt: number) => `${(pt * base * fit).toFixed(2)}pt`;
  const rule = `${Math.max(1, Math.round(base))}px solid ${typo.fieldLabelColor}55`;

  const rest = minimal ? [] : visibleFields.filter(f => f !== fields[0]);

  return (
    <div
      ref={textRef}
      className="label-card"
      style={{
        width: w, height: h,
        background: typo.labelBg,
        color: typo.nameColor,
        border: typo.borderStyle === 'none' ? 'none' : `1px ${typo.borderStyle} ${typo.borderColor}`,
        borderRadius: typo.radius,
        fontFamily: ff,
        letterSpacing: typo.letterSpacing || undefined,
        boxSizing: 'border-box',
        padding: pad,
        overflow: 'hidden',
        display: 'flex', flexDirection: 'column', gap: Math.max(1, Math.round(pad * 0.6)),
      }}
    >
      {/* Header: brand on the left, label ID on the right */}
      {showHeader && (
        <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6, paddingBottom: Math.max(1, Math.round(pad * 0.4)), borderBottom: rule, fontSize: sz(typo.uidPt), lineHeight: 1.1, color: typo.brandColor }}>
          <span style={{ fontWeight: 700, letterSpacing: 0.6, textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{brand}</span>
          <span style={{ fontFamily: FONT_FAMILIES.mono.css, minWidth: 0, wordBreak: 'break-all', textAlign: 'right' }}>{uid}</span>
        </div>
      )}

      {/* Body: code on the left, details on the right */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: typo.qrSide === 'right' ? 'row-reverse' : 'row', alignItems: 'center', gap: Math.max(3, pad), overflow: 'hidden' }}>
        {showQr && (
          <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', background: '#fff', padding: quiet }}>
            {/* White behind the code keeps it readable on any label colour. Instrument codes always hold their booking link. */}
            <Barcode value={uid.startsWith(INST_PREFIX) ? qrValueFor(uid) : labelQrText(uid, !!qrLink)} type={codeType} width={qrSize - quiet * 2} height={qrSize - quiet * 2} />
          </div>
        )}
        <div ref={colRef} style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', display: 'flex', flexDirection: 'column', justifyContent: 'safe center', gap: Math.max(1, Math.round(pad * 0.35)), overflow: 'hidden', textAlign: typo.align }}>
          {isTiny && !minimal && (
            <div style={{ fontSize: sz(typo.uidPt), lineHeight: 1.05, color: typo.fieldLabelColor, wordBreak: 'break-all' }}>{brand} · {uid.split('-').slice(-1)[0]}</div>
          )}
          {fields[0]?.show && fields[0]?.value && (
            <div style={{ fontSize: sz(typo.namePt), fontWeight: typo.nameWeight, fontStyle: typo.italicName ? 'italic' : 'normal', lineHeight: typo.lineHeight, color: typo.nameColor, overflowWrap: 'break-word' }}>
              {fields[0].value}
            </div>
          )}
          {minimal && (
            <div style={{ fontSize: sz(typo.fieldPt), fontFamily: FONT_FAMILIES.mono.css, lineHeight: 1.1, color: typo.fieldColor, wordBreak: 'break-all' }}>{uid}</div>
          )}
          <div style={isTiny ? { display: 'flex', flexWrap: 'wrap', columnGap: 5, rowGap: 0, justifyContent: typo.align === 'center' ? 'center' : typo.align === 'right' ? 'flex-end' : 'flex-start' } : { display: 'contents' }}>
          {rest.map(f => (
            <div key={f.key} style={{ fontSize: sz(typo.fieldPt), fontWeight: typo.fieldWeight, lineHeight: typo.lineHeight, color: typo.fieldColor, overflowWrap: 'break-word' }}>
              {typo.showFieldLabels && <span style={{ color: typo.fieldLabelColor, fontWeight: 400, textTransform: typo.upperLabels ? 'uppercase' : 'none' }}>{f.label}: </span>}{f.value}
            </div>
          ))}
          {serial && (
            <div style={{ fontSize: sz(typo.fieldPt), fontWeight: 700, lineHeight: typo.lineHeight, color: typo.fieldColor, fontFamily: FONT_FAMILIES.mono.css }}>
              {serial}{stamp ? ` · ${stamp}` : ''}
            </div>
          )}
          </div>
        </div>
      </div>

      {/* Barcode strip along the bottom (when on) */}
      {showStrip && (
        <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
          <Barcode value={uid} type="barcode" width={w - pad * 2} height={barcodeOnly ? stripH * 1.6 : stripH} showText={barcodeOnly} textSize={typo.uidPt * base} />
        </div>
      )}
    </div>
  );
}

function StyleChips<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{label}</div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {options.map(([v, l]) => (
          <button key={String(v)} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
            style={{ padding: '3px 9px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer', border: '1px solid',
              borderColor: value === v ? 'var(--accent, #6366f1)' : 'var(--border)', background: value === v ? 'rgba(99,102,241,0.12)' : 'transparent', color: value === v ? 'var(--accent, #6366f1)' : 'var(--text-muted)' }}>{l}</button>
        ))}
      </div>
    </div>
  );
}

function StyleSlider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>{label}</label>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{value}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(parseFloat(e.target.value))} style={{ width: '100%' }} />
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function LabelPrinterPage() {
  const { token, hasRole, user } = useAuth();
  const labFreezers = useQuery(api.freezer.list, token ? { token } : 'skip');
  const myName: string = user?.full_name || '';
  // Instrument codes (Equipment): managers/admins pick an instrument; its label opens that instrument's booking when scanned.
  const canMakeInstrumentCodes = hasRole('manager');
  const instData = useQuery(api.instrumentBooking.overview, token && canMakeInstrumentCodes ? { token } : 'skip');
  const instrumentList = instData?.instruments ?? [];
  const ALL = '__all__';
  const NEW = 'new:';
  const [instPick, setInstPick] = useState('');
  const draft = useRef<LabelDraft>(readDraft()).current;
  const [entityType, setEntityType] = useState(draft.entityType ?? 'sample');
  const [sizeId, setSizeId] = useState(draft.sizeId ?? 'cryo');
  const [customW, setCustomW] = useState(draft.customW ?? '40');
  const [customH, setCustomH] = useState(draft.customH ?? '20');
  const [codeType, setCodeType] = useState<'qrcode' | 'datamatrix'>(draft.codeType ?? 'qrcode');
  const [showQr, setShowQr] = useState(draft.showQr ?? true);
  const [showBarcode, setShowBarcode] = useState(draft.showBarcode ?? false);
  // The QR holds a LabOS link so any phone camera opens the sample. Phones can't reach localhost, so only on a public address.
  const [qrLink, setQrLink] = useState(draft.qrLink ?? true);
  const canLink = isPublicAppBase();
  const qrOpensApp = qrLink && canLink;
  const [brand, setBrand] = useState(draft.brand ?? 'LabOS');
  const [fields, setFields] = useState<LabelField[]>(draft.fields ?? DEFAULT_FIELDS);
  const [uid, setUid] = useState(generateLabId());
  // Samples sent from Sample Hub: one label each, with the details already typed there (entered once).
  const [batch, setBatch] = useState<LabelHandoff[]>(() => {
    try { return JSON.parse(sessionStorage.getItem(LABEL_HANDOFF_KEY) || '[]'); } catch { return []; }
  });
  useEffect(() => { try { sessionStorage.removeItem(LABEL_HANDOFF_KEY); } catch { /* ignore */ } }, []);
  /** Equipment: one label per chosen instrument (or all), with QR link + Code128 barcode. */
  const createInstrument = useMutation(api.instruments.create);
  const instLabel = (i: { _id: string; name: string; location?: string }) => ({ code: `${INST_PREFIX}${i._id}`, details: { name: i.name, storage: i.location ?? '', notes: 'Scan to book' } });
  const pickInstrument = async (v: string) => {
    // "new:<type>": the instrument isn't in the lab yet — add it (so scans can book it), then make its code.
    if (v.startsWith(NEW)) {
      const preset = v.slice(NEW.length);
      const name = (preset === OTHER ? window.prompt('Instrument name') : preset)?.trim();
      if (!name || !token) return;
      const location = window.prompt(`Room or location of ${name} (optional)`)?.trim() || undefined;
      try {
        const id = await createInstrument({ token, name, location, status: 'active' });
        setInstPick(id); setBatch([instLabel({ _id: id, name, location })]); setShowBarcode(true);
        toast.success(`${name} added — its code is ready to print`);
      } catch (e) { toast.error(errText(e)); }
      return;
    }
    setInstPick(v);
    const list = v === ALL ? instrumentList : instrumentList.filter(i => i._id === v);
    setBatch(list.map(instLabel));
    if (v) setShowBarcode(true);
  };
  const [copies, setCopies] = useState(draft.copies ?? 1);
  // Serial numbers (1/100, 2/100 …), each with its own date and time.
  const [serialOn, setSerialOn] = useState(false);
  const [serialPrefix, setSerialPrefix] = useState('SN');
  const [serialFirst, setSerialFirst] = useState('1');
  const [serialDigits, setSerialDigits] = useState('4'); // 0001
  const [serialShowTotal, setSerialShowTotal] = useState(true); // 0001/0005
  const [serialStamp, setSerialStamp] = useState(false); // date and time on each label
  const [serialStart, setSerialStart] = useState(() => fmtStamp(new Date()).replace(' ', 'T'));
  const [serialStep, setSerialStep] = useState('0');
  const [typo, setTypo] = useState<Typography>(withTypoDefaults(draft.typo));
  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ entityType, sizeId, customW, customH, codeType, qrLink, showQr, showBarcode, brand, fields, copies, typo })); } catch { /* storage full or blocked */ }
  }, [entityType, sizeId, customW, customH, codeType, qrLink, showQr, showBarcode, brand, fields, copies, typo]);
  const [printerStatus, setPrinterStatus] = useState<'unknown' | 'browser' | 'connected'>('unknown');
  const [connectedPrinterName, setConnectedPrinterName] = useState<string | null>(null);
  const [showPrinterModal, setShowPrinterModal] = useState(false);
  // A paired Zebra printer: "Print to Zebra" sends ZPL over USB, no print dialog. GX430t is 300 dpi; GX420t / ZD420 are 203.
  const [zebra, setZebra] = useState<any>(null);
  const [dpi, setDpi] = useState<Dpi>(300);
  const [usbBusy, setUsbBusy] = useState(false);
  // 'sheet' = fill each page with a grid of labels; 'single' = one label per page (page cut to the label size).
  const [printMode, setPrintMode] = useState<'sheet' | 'single'>('sheet');
  const printAreaRef = useRef<HTMLDivElement>(null);

  // Auto-detect: pick up a printer the browser was already allowed to use, and follow plug/unplug.
  useEffect(() => {
    const usb = (navigator as any).usb;
    if (!usb) return;
    const isKnown = (d: any) => d.vendorId in PRINTER_VENDORS;
    const refresh = async () => {
      try {
        const found = (await usb.getDevices()).find(isKnown);
        setZebra(found?.vendorId === ZEBRA_VENDOR_ID ? found : null); // a Zebra can be printed to directly (ZPL over USB)
        if (found) { setConnectedPrinterName(printerLabel(found)); setPrinterStatus('connected'); }
        else { setConnectedPrinterName(null); setPrinterStatus(s => (s === 'connected' ? 'browser' : s)); }
      } catch { /* no USB permission available: stay on browser print */ }
    };
    refresh();
    usb.addEventListener('connect', refresh);
    usb.addEventListener('disconnect', refresh);
    return () => { usb.removeEventListener('connect', refresh); usb.removeEventListener('disconnect', refresh); };
  }, []);

  // ── Saved templates ──────────────────────────────────────────────────────────
  const [savedTemplates, setSavedTemplates] = useState<LabelTemplate[]>(() => {
    try { return JSON.parse(localStorage.getItem('labos_label_templates') || '[]'); }
    catch { return []; }
  });
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [templateName, setTemplateName] = useState('');
  // Editing a saved template: rename it, and optionally replace its settings with what is on screen now.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [replaceSettings, setReplaceSettings] = useState(false);

  // Named looks you can save once and apply to any label later (kept in this browser).
  const [stylePresets, setStylePresets] = useState<{ name: string; typo: Typography }[]>(() => {
    try { return JSON.parse(localStorage.getItem('labos_label_styles') || '[]'); } catch { return []; }
  });
  const persistStyles = (next: { name: string; typo: Typography }[]) => {
    setStylePresets(next);
    try { localStorage.setItem('labos_label_styles', JSON.stringify(next)); } catch { /* ignore */ }
  };
  const saveStyle = () => {
    const name = window.prompt('Name this style (saving the same name replaces it)')?.trim();
    if (!name) return;
    persistStyles([...stylePresets.filter(x => x.name.toLowerCase() !== name.toLowerCase()), { name, typo }]);
    toast.success(`Style "${name}" saved`);
  };
  const updateTypo = (patch: Partial<Typography>) => setTypo(prev => ({ ...prev, ...patch }));
  const [clipped, setClipped] = useState(false);

  // "Custom" lets the user type any size in mm (kept between 5 and 300 so a typo can't break the page).
  const clampMm = (s: string, fallback: number) => { const n = Number(s); return Number.isFinite(n) ? Math.min(300, Math.max(5, n)) : fallback; };
  const size = useMemo<LabelSize>(() => sizeId === 'custom'
    ? { id: 'custom', name: 'Custom size', description: 'Any size you type, in millimetres', widthMm: clampMm(customW, 40), heightMm: clampMm(customH, 20), layout: 'roll' }
    : LABEL_SIZES.find(s => s.id === sizeId) ?? LABEL_SIZES[0], [sizeId, customW, customH]);

  // Apply preset visibility when entity type changes
  const presetReady = useRef(false);
  useEffect(() => {
    // Skip the first run so fields restored from the saved draft keep the user's edits.
    if (!presetReady.current) { presetReady.current = true; if (draft.fields) return; }
    const preset = ENTITY_PRESETS[entityType];
    setFields(prev => prev.map(f => {
      const override = preset.fields[f.key];
      if (!override) return f;
      return { ...f, show: override.show ?? f.show, value: override.value ?? f.value };
    }));
  }, [entityType]);

  const updateField = (key: string, patch: Partial<LabelField>) => {
    setFields(prev => prev.map(f => f.key === key ? { ...f, ...patch } : f));
  };

  const addCustomField = () => {
    const i = fields.length + 1;
    setFields(prev => [...prev, { key: `custom${i}`, label: `Custom ${i}`, value: '', show: true }]);
  };

  // Save each label (code + what's written on it) so scanning it later finds the details.
  const registerLabels = useMutation(api.labels.registerMany);
  /** Sends the labels to the paired Zebra over USB as ZPL. Same scan-matching registration as the normal print. */
  const handlePrintUsb = async () => {
    if (!zebra) return;
    setUsbBusy(true);
    try {
      await registerLabels({ token: token ?? undefined, labels: labelsToSave(labelsToPrint, INST_PREFIX) })
        .catch((e) => toast.error(`Printing anyway, but these labels can't be matched when scanned: ${errText(e)}`));
      const minimal = typo.layout === 'minimal';
      const zpl = labelsToZpl(
        labelsToPrint.map(l => ({
          code: l.uid,
          qr: l.uid.startsWith(INST_PREFIX) ? qrValueFor(l.uid) : qrOpensApp ? labelQrText(l.uid, true) : undefined,
          lines: printedLines(l.fields, l.uid, typo.layout, l.serial, l.stamp),
        })),
        { widthMm: size.widthMm, heightMm: size.heightMm, dpi, qr: showQr, barcode: showBarcode && (!minimal || !showQr), brand: minimal ? undefined : brand.trim() || undefined },
      );
      await sendZpl(zebra, zpl);
      toast.success(`Sent ${labelsToPrint.length} label${labelsToPrint.length === 1 ? '' : 's'} to the Zebra`);
    } catch (e) {
      toast.error(errText(e));
    } finally { setUsbBusy(false); }
  };

  const handlePrint = async () => {
    try {
      await registerLabels({
        token: token ?? undefined,
        // Instrument labels open the instrument itself, so they aren't saved as sample labels.
        labels: labelsToSave(labelsToPrint, INST_PREFIX),
      });
    } catch (e) {
      toast.error(`Printing anyway, but these labels can't be matched when scanned: ${errText(e)}`);
    }
    setTimeout(() => window.print(), 50);
  };

  const handleNewUid = () => setUid(generateLabId());

  const persistTemplates = (list: LabelTemplate[]) => {
    setSavedTemplates(list);
    localStorage.setItem('labos_label_templates', JSON.stringify(list));
  };

  const saveTemplate = () => {
    const name = templateName.trim();
    if (!name) return;
    if (editingId) {
      if (savedTemplates.some(t => t.id !== editingId && t.name.toLowerCase() === name.toLowerCase())) { toast.error(`A template called "${name}" already exists`); return; }
      persistTemplates(savedTemplates.map(t => t.id !== editingId ? t : {
        ...t, name,
        ...(replaceSettings ? { entityType, sizeId, customW, customH, codeType, qrLink, showQr, showBarcode, brand, fields, copies, typo } : {}),
      }));
      setEditingId(null); setReplaceSettings(false); setTemplateName(''); setShowSaveModal(false);
      toast.success(`Template "${name}" updated`);
      return;
    }
    const tpl: LabelTemplate = {
      id: Date.now().toString(),
      name,
      createdAt: new Date().toISOString(),
      entityType, sizeId, customW, customH, codeType, qrLink, showQr, showBarcode, brand, fields, copies, typo,
    };
    persistTemplates([...savedTemplates, tpl]);
    setTemplateName('');
    setShowSaveModal(false);
    toast.success(`Template "${name}" saved`);
  };

  const loadTemplate = (tpl: LabelTemplate) => {
    setEntityType(tpl.entityType);
    setSizeId(tpl.sizeId);
    if (tpl.customW) setCustomW(tpl.customW);
    if (tpl.customH) setCustomH(tpl.customH);
    setCodeType(tpl.codeType ?? 'qrcode');
    setQrLink(tpl.qrLink ?? true);
    setShowQr(tpl.showQr);
    setShowBarcode(tpl.showBarcode);
    setBrand(tpl.brand);
    setFields(tpl.fields);
    setCopies(tpl.copies);
    setTypo(withTypoDefaults(tpl.typo));
    setUid(generateLabId());
    toast.success(`Loaded "${tpl.name}"`);
  };

  const deleteTemplate = (id: string) => {
    const t = savedTemplates.find(x => x.id === id);
    if (!window.confirm(`Delete the saved template "${t?.name ?? ''}"? This can't be undone.`)) return;
    persistTemplates(savedTemplates.filter(x => x.id !== id));
    toast.success('Template deleted');
  };

  const editTemplate = (tpl: LabelTemplate) => { setEditingId(tpl.id); setReplaceSettings(false); setTemplateName(tpl.name); setShowSaveModal(true); };
  const closeSaveModal = () => { setShowSaveModal(false); setEditingId(null); setReplaceSettings(false); };

  const tryConnectPrinter = async (vendorId: number | null) => {
    setShowPrinterModal(false);
    const nav: any = navigator;
    if (!nav.usb) {
      setPrinterStatus('browser');
      alert('Web USB is not available in this browser. Use Chrome or Edge for USB printer pairing. The system print dialog will work for any printer your OS sees.');
      return;
    }
    try {
      const filters = vendorId
        ? [{ vendorId }]
        : [{ vendorId: 0x0922 }, { vendorId: 0x04f9 }, { vendorId: 0x0a5f }];
      const device = await nav.usb.requestDevice({ filters });
      await device.open();
      setZebra(device.vendorId === ZEBRA_VENDOR_ID ? device : null);
      setConnectedPrinterName(printerLabel(device));
      setPrinterStatus('connected');
    } catch (e) {
      setPrinterStatus('browser');
      const why = pairErrorMessage(e);
      if (why) toast.error(why);
    }
  };

  // Sheet grid only when the size is a sheet AND the user wants full sheets; otherwise one label per page.
  const asSheet = size.layout === 'sheet' && printMode === 'sheet';

  // Generate the sheet/roll for printing
  // Serial numbers: label i of n reads "SN 3/100" with its own date and time; its code is unique either way.
  const firstNo = Math.max(0, Math.floor(Number(serialFirst)) || 0);
  const digits = Math.min(12, Math.max(1, Math.floor(Number(serialDigits)) || 1));
  const numFor = (i: number) => String(firstNo + i).padStart(digits, '0');
  const serialInfo = (i: number, n: number): { serial?: string; stamp?: string } => {
    if (!serialOn) return {};
    const num = serialShowTotal ? `${numFor(i)}/${numFor(n - 1)}` : numFor(i);
    const out: { serial?: string; stamp?: string } = { serial: `${serialPrefix.trim()} ${num}`.trim() };
    if (serialStamp) {
      const start = new Date(serialStart).getTime();
      const base = Number.isNaN(start) ? Date.now() : start;
      out.stamp = fmtStamp(new Date(base + i * (Number(serialStep) || 0) * 60_000));
    }
    return out;
  };
  const labelsToPrint: { uid: string; fields: LabelField[]; serial?: string; stamp?: string }[] = batch.length
    ? batch.map((b, i) => ({
        uid: b.code,
        fields: fields.map(f => (b.details[f.key] ? { ...f, value: b.details[f.key], show: true } : f)),
        ...serialInfo(i, batch.length),
      }))
    : Array.from({ length: copies }, (_, i) => ({
        // The code's number follows the serial format (start, digits) when serial numbers are on, so code and label agree.
        uid: copies === 1 && !serialOn ? uid : `${uid}-${serialOn ? numFor(i) : (i + 1).toString().padStart(Math.max(2, String(copies).length), '0')}`,
        fields,
        ...serialInfo(i, copies),
      }));
  // Save each label's details as they are typed, so scanning its code finds them even before it is printed.
  const toSave = labelsToSave(labelsToPrint, INST_PREFIX);
  const saveKey = token && toSave.length > 0 && toSave.length <= AUTOSAVE_MAX ? JSON.stringify(toSave) : '';
  const [saved, setSaved] = useState<{ key: string; error?: string }>({ key: '' });
  useEffect(() => {
    if (!saveKey) return;
    const timer = setTimeout(() => {
      registerLabels({ token: token ?? undefined, labels: JSON.parse(saveKey) })
        .then(() => setSaved({ key: saveKey }), (e) => setSaved({ key: saveKey, error: errText(e) }));
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [saveKey, token, registerLabels]);
  const saveStatus = !saveKey ? (toSave.length > AUTOSAVE_MAX ? 'These labels are saved for scanning when you print them.' : '')
    : saved.key !== saveKey ? 'Saving the details…'
    : saved.error ? `Could not save the details, so a scan won't find them yet: ${saved.error}`
    : `Saved. Scanning ${toSave.length === 1 ? 'this code' : 'these codes'} shows every detail, even ones that don't fit on the label.`;

  // Sheet grid layout (for Avery-style sheets)
  let printGridStyle: React.CSSProperties = {};
  if (asSheet) {
    printGridStyle = {
      display: 'grid',
      gridTemplateColumns: `repeat(${size.cols || 1}, ${size.widthMm}mm)`,
      gridAutoRows: `${size.heightMm}mm`,
      columnGap: `${size.gutterX || 0}mm`,
      rowGap: `${size.gutterY || 0}mm`,
      padding: `${size.sheetMarginY || 0}mm ${size.sheetMarginX || 0}mm`,
    };
  }

  return (
    <div className="page" style={{ maxWidth: 1400, margin: '0 auto' }}>
      <style>{`
        .label-print-area { position: absolute; left: -10000px; top: 0; }
        @media print {
          /* Only the labels print. display:none, not visibility, so the hidden app takes no room: no blank pages. */
          body > *:not(.label-print-area) { display: none !important; }
          html, body { margin: 0 !important; padding: 0 !important; }
          .label-print-area { position: static; width: 100%; padding: 0 !important; border: 0 !important; border-radius: 0 !important; background: none !important; }
          .label-print-area .label-card { border: 0 !important; }
          @page {
            size: ${asSheet ? '8.5in 11in' : `${size.widthMm}mm ${size.heightMm}mm`};
            margin: 0;
          }
          .page-break { break-after: page; }
        }
      `}</style>

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 700, margin: 0 }}><EmojiIcon glyph="🏷️" /> Label Printer</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: '4px 0 0' }}>
            Generate QR-coded and barcoded labels for samples, reagents, plasmids, equipment, and freezer boxes
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Status only (not a button): which printer path Print uses */}
          <div role="status"
            title={zebra ? 'Zebra printer paired. "Print to Zebra (USB)" sends the labels straight to it.' : printerStatus === 'connected' ? 'A USB label printer was detected. Print still opens your system print dialog.' : 'Print opens your browser print dialog. Pick your printer there. Use Connect printer to pair a USB label printer.'}
            style={{
              padding: '6px 12px', borderRadius: 20, fontSize: 12, fontWeight: 600,
              border: `1px solid ${printerStatus === 'connected' ? '#22c55e' : 'var(--border)'}`,
              background: printerStatus === 'connected' ? 'rgba(34,197,94,0.15)' : 'var(--surface2)',
              color: printerStatus === 'connected' ? '#15803d' : 'var(--text)',
            }}>
            {printerStatus === 'connected'
              ? <><EmojiIcon glyph="🖨️" /> Printer found: {connectedPrinterName ?? 'USB printer'}</>
              : <><EmojiIcon glyph="🖨️" />{" Printing via: browser print dialog"}</>}
          </div>
          <button onClick={() => setShowPrinterModal(true)}
            style={{ padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 600, border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)', cursor: 'pointer' }}>
            Connect printer
          </button>
          <button onClick={() => { setTemplateName(''); setShowSaveModal(true); }}
            style={{ padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, border: '1px solid #22c55e', background: 'rgba(34,197,94,0.1)', color: '#22c55e', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
            <EmojiIcon glyph="💾" /> Save Template
          </button>
          {zebra && (
            <>
              <select aria-label="Printer resolution" value={dpi} onChange={e => setDpi(Number(e.target.value) as Dpi)} title="GX430t = 300 dpi; GX420t / ZD420 = 203 dpi"
                style={{ padding: '8px 10px', borderRadius: 8, fontSize: 13, border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)' }}>
                <option value={300}>300 dpi (GX430t)</option>
                <option value={203}>203 dpi (GX420t, ZD420)</option>
              </select>
              <button onClick={handlePrintUsb} disabled={usbBusy}
                style={{ padding: '8px 20px', borderRadius: 8, fontSize: 13, fontWeight: 700, border: 'none', background: '#16a34a', color: '#fff', cursor: 'pointer' }}>
                <EmojiIcon glyph="🦓" /> {usbBusy ? 'Sending…' : `Print to Zebra (USB)${copies > 1 ? ` × ${copies}` : ''}`}
              </button>
            </>
          )}
          <button onClick={handlePrint}
            style={{ padding: '8px 20px', borderRadius: 8, fontSize: 13, fontWeight: 700, border: zebra ? '1px solid var(--border)' : 'none', background: zebra ? 'var(--surface2)' : 'var(--primary, #6366f1)', color: zebra ? 'var(--text)' : '#fff', cursor: 'pointer' }}>
            <EmojiIcon glyph="🖨️" /> {zebra ? 'Print dialog' : 'Print'} {copies > 1 ? `× ${copies}` : ''}
          </button>
        </div>
      </div>

      {/* ── Printer Selection Modal ─────────────────────────────────────────── */}
      {showPrinterModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 999,
          background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center',
        }} onClick={() => setShowPrinterModal(false)}>
          <div style={{
            background: 'var(--surface)', borderRadius: 16, padding: 28, width: 480, maxWidth: '92vw',
            boxShadow: '0 20px 60px rgba(0,0,0,0.4)', border: '1px solid var(--border)',
          }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>Select printer</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  Choose your label printer model to filter the USB device picker
                </div>
              </div>
              <button onClick={() => setShowPrinterModal(false)}
                style={{ background: 'transparent', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--text-muted)', lineHeight: 1 }}>
                ✕
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
              {KNOWN_PRINTERS.map(p => (
                <button key={p.id} onClick={() => tryConnectPrinter(p.vendorId ?? null)}
                  style={{
                    padding: '14px 16px', borderRadius: 10, textAlign: 'left', cursor: 'pointer',
                    border: `1px solid ${p.accent}44`,
                    background: `${p.accent}11`,
                    color: 'var(--text)',
                    transition: 'all 0.15s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = `${p.accent}22`)}
                  onMouseLeave={e => (e.currentTarget.style.background = `${p.accent}11`)}
                >
                  <div style={{ fontSize: 22, marginBottom: 6 }}><EmojiIcon glyph={p.icon} /></div>
                  <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 2 }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.models}</div>
                </button>
              ))}
            </div>

            <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '10px 12px', background: 'rgba(99,102,241,0.07)', borderRadius: 8 }}>
              <strong>Auto-detect:</strong> once a printer is paired, LabOS recognises it on every visit and when you plug or unplug it (Chrome or Edge).
              <br /><strong>Drivers:</strong> install your printer's driver so it shows in the print dialog — Dymo Connect (Dymo), Brother P-touch / b-PAC driver (Brother), Zebra Setup Utilities (Zebra). In the print dialog choose the printer, set paper size to your label, scale <em>100% / Actual size</em>, margins <em>None</em>, and the highest quality (300 dpi+) for small barcodes.
            </div>
          </div>
        </div>
      )}

      {/* ── Save Template Modal ──────────────────────────────────────────────── */}
      {showSaveModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 999, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={closeSaveModal}>
          <div style={{ background: 'var(--surface)', borderRadius: 14, padding: 28, width: 360, boxShadow: '0 20px 60px rgba(0,0,0,0.4)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}><EmojiIcon glyph="💾" /> {editingId ? 'Edit Label Template' : 'Save Label Template'}</div>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
              {editingId ? 'Rename this template, or replace what it saved with the label on screen now.' : 'Save your current label setup — size, fields, font settings — so you can reload it instantly next time.'}
            </p>
            {editingId && (
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
                <input type="checkbox" checked={replaceSettings} onChange={e => setReplaceSettings(e.target.checked)} />
                Also replace its settings with the current label
              </label>
            )}
            <div style={{ marginBottom: 8, fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>Template name</div>
            <input
              autoFocus
              value={templateName}
              onChange={e => setTemplateName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && saveTemplate()}
              placeholder={`e.g. "Cryo Vial – Human Tissue" or "Ampicillin Reagent"`}
              style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)', fontSize: 13, marginBottom: 6, boxSizing: 'border-box' }}
            />
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 18 }}>
              Saving: <strong><EmojiIcon glyph={ENTITY_PRESETS[entityType]?.emoji} /> {ENTITY_PRESETS[entityType]?.label}</strong> · {size.name} · {fields.filter(f => f.show).length} fields
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={closeSaveModal}
                style={{ flex: 1, padding: '9px 0', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 600 }}>
                Cancel
              </button>
              <button onClick={saveTemplate} disabled={!templateName.trim()}
                style={{ flex: 2, padding: '9px 0', borderRadius: 8, border: 'none', background: templateName.trim() ? '#22c55e' : 'var(--border)', color: templateName.trim() ? '#fff' : 'var(--text-muted)', cursor: templateName.trim() ? 'pointer' : 'default', fontWeight: 700, fontSize: 14 }}>
                <EmojiIcon glyph="💾" /> Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Saved Templates Panel ────────────────────────────────────────────── */}
      {savedTemplates.length > 0 && (
        <div style={{ marginBottom: 20, background: 'var(--surface)', borderRadius: 12, border: '1px solid var(--border)', padding: '14px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}><EmojiIcon glyph="📂" /> Saved Templates <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-muted)' }}>({savedTemplates.length})</span></div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Click a template to load it instantly</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {savedTemplates.map(tpl => {
              const preset = ENTITY_PRESETS[tpl.entityType];
              const tplSize = LABEL_SIZES.find(s => s.id === tpl.sizeId);
              const date = new Date(tpl.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
              return (
                <div key={tpl.id} style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  background: 'var(--surface2)', borderRadius: 10, padding: '10px 14px',
                  border: '1px solid var(--border)', flex: '0 0 auto', maxWidth: 260,
                  transition: 'border-color 0.15s',
                }}>
                  <span style={{ fontSize: 22, flexShrink: 0 }}>{preset?.emoji || <><EmojiIcon glyph="🏷️" /></>}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tpl.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{tplSize?.name || tpl.sizeId} · {date}</div>
                  </div>
                  <button onClick={() => loadTemplate(tpl)}
                    style={{ padding: '5px 10px', borderRadius: 6, border: 'none', background: 'var(--accent, #6366f1)', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}>
                    Load
                  </button>
                  <button onClick={() => editTemplate(tpl)} title="Edit template (rename or update)"
                    style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', flexShrink: 0 }}>
                    Edit
                  </button>
                  <button onClick={() => deleteTemplate(tpl.id)} title="Delete template"
                    style={{ width: 24, height: 24, borderRadius: 6, border: 'none', background: 'rgba(239,68,68,0.12)', color: '#ef4444', fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, padding: 0 }}>
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: 24 }}>
        {/* LEFT: Configuration */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Entity preset */}
          <Fold title={"What are you labelling?"}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
              {Object.entries(ENTITY_PRESETS).map(([key, p]) => (
                <button key={key} onClick={() => setEntityType(key)}
                  style={{
                    padding: '10px 4px', border: '1px solid ' + (entityType === key ? 'var(--primary)' : 'var(--border)'),
                    borderRadius: 8, background: entityType === key ? 'rgba(99,102,241,0.1)' : 'transparent',
                    cursor: 'pointer', color: 'var(--text)', fontSize: 11, fontWeight: 600, textAlign: 'center',
                  }}>
                  <div style={{ fontSize: 20, marginBottom: 2 }}><EmojiIcon glyph={p.emoji} /></div>
                  {p.label}
                </button>
              ))}
            </div>
            {/* Admin: one-time QR / barcode for each instrument. Stick it on the machine; scanning it opens that instrument's booking. */}
            {entityType === 'equipment' && (
              <div style={{ marginTop: 12 }}>
                <label htmlFor="lp-inst" style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Instrument code (for booking by scan)</label>
                {!canMakeInstrumentCodes ? (
                  <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 0' }}>Only a lab manager or admin can make instrument codes.</p>
                ) : (
                  <>
                    <select id="lp-inst" value={instPick} onChange={e => pickInstrument(e.target.value)}
                      style={{ width: '100%', marginTop: 6, padding: '7px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}>
                      <option value="">Choose an instrument…</option>
                      {instrumentList.length > 1 && <option value={ALL}>All instruments ({instrumentList.length})</option>}
                      <optgroup label="Your lab's instruments">
                        {instrumentList.map(i => <option key={i._id} value={i._id}>{i.name}{i.location ? ` (${i.location})` : ''}</option>)}
                      </optgroup>
                      <optgroup label="Add an instrument and make its code">
                        {PRESETS.filter(p => !instrumentList.some(i => i.name === p)).map(p => <option key={p} value={`${NEW}${p}`}>+ {p}</option>)}
                        <option value={`${NEW}${OTHER}`}>+ Other (type a name)…</option>
                      </optgroup>
                    </select>
                    <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 0' }}>
                      Makes a QR (2D) that opens this instrument's booking page on any phone, plus a Code128 barcode for USB scanners. Choose QR or Data Matrix and the label size below. Print once and stick it on the instrument.
                    </p>
                  </>
                )}
              </div>
            )}
          </Fold>

          {/* Label size */}
          <div className="card">
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>Label format</div>
            <select value={sizeId} onChange={e => setSizeId(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}>
              <option value="custom">Custom size…</option>
              {LABEL_SIZES.map(s => (
                <option key={s.id} value={s.id}>{s.name} — {s.widthMm} × {s.heightMm} mm</option>
              ))}
            </select>
            {sizeId === 'custom' && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                <input aria-label="Width in mm" type="number" min={5} max={300} value={customW} onChange={e => setCustomW(e.target.value)} style={{ width: 70, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)' }} />
                <span>×</span>
                <input aria-label="Height in mm" type="number" min={5} max={300} value={customH} onChange={e => setCustomH(e.target.value)} style={{ width: 70, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)' }} />
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>mm (width × height)</span>
              </div>
            )}
            <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '6px 0 0' }}>{size.description}</p>
            <div style={{ marginTop: 12 }}>
              <StyleChips label="What prints on the label" value={typo.layout} options={[['full', 'All details'], ['minimal', 'Minimal: code, name and ID']]} onChange={v => updateTypo({ layout: v })} />
              <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '6px 0 0' }}>
                Minimal fits every size, even cryo vials. Every detail is still saved and shows when the code is scanned.
              </p>
            </div>
          </div>

          {/* Label Style Customisation */}
          <Fold title={<><EmojiIcon glyph="🎨" /> Label Style & Font</>} actions={<button onClick={() => setTypo(DEFAULT_TYPOGRAPHY)} style={{ fontSize: 10, padding: '2px 8px', borderRadius: 4, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}>Reset all</button>}>

            {/* My styles */}
            <div style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>My styles</div>
                <button type="button" onClick={saveStyle} style={{ fontSize: 10, padding: '2px 8px', borderRadius: 4, border: '1px solid #22c55e', background: 'rgba(34,197,94,0.1)', color: '#22c55e', cursor: 'pointer', fontWeight: 600 }}>Save current style</button>
              </div>
              {stylePresets.length === 0
                ? <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Set the look you like, then save it to use again on any label.</div>
                : <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {stylePresets.map(sp => (
                      <span key={sp.name} style={{ display: 'inline-flex', alignItems: 'center', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden', background: sp.typo.labelBg }}>
                        <button type="button" onClick={() => { setTypo(withTypoDefaults(sp.typo)); toast.success(`Applied "${sp.name}"`); }}
                          style={{ padding: '3px 9px', fontSize: 11, fontWeight: 600, cursor: 'pointer', border: 0, background: 'transparent', color: sp.typo.nameColor }}>{sp.name}</button>
                        <button type="button" aria-label={`Delete style ${sp.name}`} onClick={() => { if (window.confirm(`Delete the style "${sp.name}"?`)) persistStyles(stylePresets.filter(x => x.name !== sp.name)); }}
                          style={{ padding: '3px 6px', fontSize: 11, cursor: 'pointer', border: 0, borderLeft: '1px solid var(--border)', background: 'rgba(239,68,68,0.1)', color: '#ef4444' }}>✕</button>
                      </span>
                    ))}
                  </div>}
            </div>

            {/* Font family */}
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>Font family</div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {Object.entries(FONT_FAMILIES).map(([key, ff]) => (
                  <button key={key} onClick={() => updateTypo({ fontFamily: key })}
                    style={{
                      padding: '4px 10px', borderRadius: 6, fontSize: 11, cursor: 'pointer', border: '1px solid',
                      borderColor: typo.fontFamily === key ? 'var(--accent, #6366f1)' : 'var(--border)',
                      background: typo.fontFamily === key ? 'rgba(99,102,241,0.12)' : 'transparent',
                      color: typo.fontFamily === key ? 'var(--accent, #6366f1)' : 'var(--text-muted)',
                      fontFamily: ff.css, fontWeight: 600,
                    }}>
                    {ff.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Font sizes */}
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>Font sizes</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {([
                  { label: 'Name size (pt)', key: 'namePt', min: 4, max: 32, color: typo.nameColor },
                  { label: 'Fields size (pt)', key: 'fieldPt', min: 3, max: 20, color: typo.fieldColor },
                  { label: 'UID size (pt)', key: 'uidPt', min: 3, max: 16, color: typo.fieldLabelColor },
                  { label: 'QR / barcode (%)', key: 'qrPct', min: 20, max: 95, color: '#6366f1' },
                ] as { label: string; key: keyof Typography; min: number; max: number; color: string }[]).map(row => (
                  <div key={row.key}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>{row.label}</label>
                      <input
                        type="number" min={row.min} max={row.max} value={typo[row.key] as number}
                        onChange={e => updateTypo({ [row.key]: Math.max(row.min, Math.min(row.max, parseInt(e.target.value) || row.min)) })}
                        style={{ width: 46, padding: '2px 4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 11, textAlign: 'center' }}
                      />
                    </div>
                    <input type="range" min={row.min} max={row.max} value={typo[row.key] as number}
                      onChange={e => updateTypo({ [row.key]: parseInt(e.target.value) })}
                      style={{ width: '100%', accentColor: row.color }} />
                  </div>
                ))}
              </div>
            </div>

            {/* Text style */}
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>Your own font</div>
              <input list="lp-fonts" value={typo.fontCustom} onChange={e => updateTypo({ fontCustom: e.target.value })} placeholder="Type any font installed on your computer, e.g. Arial, Verdana, Courier New"
                style={{ width: '100%', boxSizing: 'border-box', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 12 }} />
              <datalist id="lp-fonts">{['Arial', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Consolas', 'Menlo', 'Impact', 'Futura', 'Gill Sans', 'Avenir', 'Calibri', 'Cambria'].map(f => <option key={f} value={f} />)}</datalist>
              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>Used first; if your printer computer doesn't have it, the family above is used.</div>
            </div>

            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>Text style</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <StyleChips label="Name weight" value={typo.nameWeight} options={[[400, 'Regular'], [600, 'Semi'], [800, 'Bold']]} onChange={v => updateTypo({ nameWeight: v })} />
                <StyleChips label="Field weight" value={typo.fieldWeight} options={[[400, 'Regular'], [600, 'Semi'], [800, 'Bold']]} onChange={v => updateTypo({ fieldWeight: v })} />
                <StyleChips label="Text align" value={typo.align} options={[['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]} onChange={v => updateTypo({ align: v })} />
                <StyleChips label="Code position" value={typo.qrSide} options={[['left', 'Left'], ['right', 'Right']]} onChange={v => updateTypo({ qrSide: v })} />
              </div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', margin: '10px 0' }}>
                {([
                  ['showHeader', 'Brand & ID header'], ['showFieldLabels', 'Show field names'], ['upperLabels', 'CAPITAL field names'], ['italicName', 'Italic name'],
                ] as [keyof Typography, string][]).map(([k, l]) => (
                  <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={!!typo[k]} onChange={e => updateTypo({ [k]: e.target.checked })} /> {l}
                  </label>
                ))}
              </div>
              {([
                { label: 'Line spacing', key: 'lineHeight', min: 0.9, max: 1.8, step: 0.02 },
                { label: 'Letter spacing (px)', key: 'letterSpacing', min: 0, max: 3, step: 0.1 },
              ] as { label: string; key: keyof Typography; min: number; max: number; step: number }[]).map(({ key, ...r }) => <StyleSlider key={key} {...r} value={typo[key] as number} onChange={v => updateTypo({ [key]: v })} />)}
            </div>

            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>Border &amp; spacing</div>
              <StyleChips label="Border" value={typo.borderStyle} options={[['dashed', 'Dashed'], ['solid', 'Solid'], ['none', 'None']]} onChange={v => updateTypo({ borderStyle: v })} />
              <div style={{ height: 8 }} />
              <StyleSlider label="Corner radius (px)" value={typo.radius} min={0} max={20} step={1} onChange={v => updateTypo({ radius: v })} />
              <StyleSlider label="Spacing (%)" value={typo.spacing} min={40} max={220} step={5} onChange={v => updateTypo({ spacing: v })} />
              <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>The border is only for the preview — it is not printed.</div>
            </div>

            {/* Colors */}
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>Colors</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {([
                  { label: 'Label background', key: 'labelBg' },
                  { label: 'Border color', key: 'borderColor' },
                  { label: 'Name text', key: 'nameColor' },
                  { label: 'Field values', key: 'fieldColor' },
                  { label: 'Field labels', key: 'fieldLabelColor' },
                  { label: 'Brand & ID line', key: 'brandColor' },
                ] as { label: string; key: keyof Typography }[]).map(row => (
                  <div key={row.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="color"
                      value={typo[row.key] as string}
                      onChange={e => updateTypo({ [row.key]: e.target.value })}
                      style={{ width: 32, height: 32, padding: 2, borderRadius: 6, border: '1px solid var(--border)', cursor: 'pointer', background: 'none' }}
                    />
                    <label style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.3 }}>{row.label}</label>
                  </div>
                ))}
                {/* Quick color presets */}
                <div style={{ gridColumn: '1/-1', marginTop: 4 }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 5 }}>Quick themes</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {[
                      { label: 'White', bg: '#ffffff', border: '#94a3b8', name: '#0f172a', field: '#1e293b', fl: '#94a3b8' },
                      { label: 'Cream', bg: '#fffbeb', border: '#d97706', name: '#92400e', field: '#78350f', fl: '#d97706' },
                      { label: 'Ice Blue', bg: '#eff6ff', border: '#3b82f6', name: '#1e3a8a', field: '#1e40af', fl: '#93c5fd' },
                      { label: 'Mint', bg: '#f0fdf4', border: '#16a34a', name: '#14532d', field: '#166534', fl: '#86efac' },
                      { label: 'Dark', bg: '#0f172a', border: '#334155', name: '#f1f5f9', field: '#cbd5e1', fl: '#64748b' },
                      { label: 'Pink', bg: '#fdf2f8', border: '#db2777', name: '#831843', field: '#9d174d', fl: '#f9a8d4' },
                    ].map(theme => (
                      <button key={theme.label} onClick={() => updateTypo({ labelBg: theme.bg, borderColor: theme.border, nameColor: theme.name, fieldColor: theme.field, fieldLabelColor: theme.fl, brandColor: theme.fl })}
                        style={{
                          padding: '4px 8px', borderRadius: 6, fontSize: 10, fontWeight: 600, cursor: 'pointer',
                          background: theme.bg, color: theme.name,
                          border: `1.5px solid ${theme.border}`,
                        }}>
                        {theme.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </Fold>

          {/* Code options */}
          <div className="card">
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>Code & ID</div>
            <div style={{ display: 'flex', gap: 12, marginBottom: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={showQr} onChange={e => setShowQr(e.target.checked)} />
                2D code
              </label>
              <select aria-label="2D code type" value={codeType} onChange={e => setCodeType(e.target.value as 'qrcode' | 'datamatrix')} disabled={!showQr}
                style={{ padding: '2px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 12 }}>
                <option value="qrcode">QR code</option>
                <option value="datamatrix">Data Matrix</option>
              </select>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={showBarcode} onChange={e => setShowBarcode(e.target.checked)} />
                Code128 barcode
              </label>
            </div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 13, cursor: canLink ? 'pointer' : 'default', marginBottom: 10 }}>
              <input type="checkbox" checked={qrOpensApp} disabled={!canLink || !showQr} onChange={e => setQrLink(e.target.checked)} style={{ marginTop: 2 }} />
              <span>
                Phone camera opens the sample in LabOS
                <span style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)' }}>
                  {canLink
                    ? 'The QR holds a LabOS link. Turn off to hold only the short code: the smallest QR, best for tiny labels read by a USB scanner.'
                    : "Needs LabOS's web address: a phone can't open this computer (localhost). It is on automatically in your online LabOS."}
                </span>
              </span>
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={uid} onChange={e => setUid(e.target.value.toUpperCase())}
                style={{ flex: 1, padding: '8px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 12, fontFamily: 'ui-monospace, monospace' }} />
              <button onClick={handleNewUid}
                style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)', cursor: 'pointer', fontSize: 12 }}>
                ↻ New ID
              </button>
            </div>
            <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '6px 0 0' }}>
              Every detail is saved in LabOS under this ID. A scan opens Freezer / Biobank → Store scanned sample with all of them: use a USB scanner on any LabOS page, the camera under Labels → Scan & Store, or (with the link on) any phone camera.
            </p>
          </div>

          {/* Fields */}
          <Fold title={"Label fields"} actions={<button onClick={addCustomField} style={{ padding: '2px 8px', borderRadius: 4, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 11 }}>+ Add field</button>}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
              {fields.map(f => (
                <div key={f.key} style={{ display: 'grid', gridTemplateColumns: 'auto 90px 1fr', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={f.show} onChange={e => updateField(f.key, { show: e.target.checked })} />
                  <input value={f.label} onChange={e => updateField(f.key, { label: e.target.value })}
                    style={{ padding: '5px 8px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text-muted)', fontSize: 11, fontWeight: 600 }} />
                  <FieldValue f={f} prep={fields.find(x => x.key === 'date')?.value ?? ''}
                    extra={f.key === 'storage' ? (labFreezers ?? []).map(z => z.name) : f.key === 'owner' ? [myName].filter(Boolean) : undefined}
                    onChange={v => updateField(f.key, { value: v })} />
                </div>
              ))}
            </div>
          </Fold>

          {batch.length > 0 && (
            <div className="card" role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
              <span><strong>{batch.length}</strong> label{batch.length > 1 ? 's' : ''} ready: one each, details filled in.</span>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => { setBatch([]); setInstPick(''); }}>Clear</button>
            </div>
          )}

          {/* Copies + branding */}
          <div className="card">
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>Print options</div>
            {size.layout === 'sheet' && (
              <div style={{ display: 'flex', gap: 6, marginBottom: 10 }} role="group" aria-label="Print layout">
                {([['sheet', 'Full sheet'], ['single', 'One label per page']] as const).map(([m, t]) => (
                  <button key={m} type="button" onClick={() => setPrintMode(m)} aria-pressed={printMode === m}
                    style={{ flex: 1, padding: '6px 8px', borderRadius: 6, fontSize: 12, cursor: 'pointer',
                      border: `1px solid ${printMode === m ? 'var(--accent, #6366f1)' : 'var(--border)'}`,
                      background: printMode === m ? 'rgba(99,102,241,0.12)' : 'var(--surface)', color: 'var(--text)' }}>{t}</button>
                ))}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Copies</label>
                <input type="number" min={1} max={500} value={copies} onChange={e => {
                  const n = Math.max(1, Math.min(500, parseInt(e.target.value) || 1));
                  // Going from one copy to several: number them (SN 0001/0010 …) so each label is told apart at a glance.
                  if (copies === 1 && n > 1) setSerialOn(true);
                  setCopies(n);
                }}
                  style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Brand text</label>
                <input value={brand} onChange={e => setBrand(e.target.value)}
                  style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
              </div>
            </div>
            <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '8px 0 0' }}>
              Multiple copies get sequential suffixes (-01, -02…) so each label stays uniquely scannable.
            </p>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginTop: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={serialOn} onChange={e => setSerialOn(e.target.checked)} />
              Serial number on each label
              {serialOn && labelsToPrint[0]?.serial && <span style={{ color: 'var(--text-muted)' }}> (first: {labelsToPrint[0].serial}, last: {labelsToPrint[labelsToPrint.length - 1].serial})</span>}
            </label>
            {serialOn && (() => {
              const inp: React.CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 };
              const lab: React.CSSProperties = { fontSize: 11, color: 'var(--text-muted)' };
              const chk = (on: boolean, set: (v: boolean) => void, text: string) => (
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={on} onChange={e => set(e.target.checked)} /> {text}
                </label>
              );
              const DIGIT_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8];
              return (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 8 }}>
                  <div>
                    <label style={lab}>Text before the number</label>
                    <input value={serialPrefix} maxLength={12} placeholder="SN (or leave empty)" onChange={e => setSerialPrefix(e.target.value)} style={inp} />
                  </div>
                  <div>
                    <label style={lab}>Start at</label>
                    <input type="number" min={0} value={serialFirst} onChange={e => setSerialFirst(e.target.value)} style={inp} />
                  </div>
                  <div>
                    <label style={lab}>Number of digits</label>
                    <select value={DIGIT_CHOICES.includes(Number(serialDigits)) ? serialDigits : 'custom'} style={inp}
                      onChange={e => setSerialDigits(e.target.value === 'custom' ? '9' : e.target.value)}>
                      {DIGIT_CHOICES.map(d => <option key={d} value={d}>{d} digit{d > 1 ? 's' : ''} ({String(1).padStart(d, '0')})</option>)}
                      <option value="custom">Custom…</option>
                    </select>
                    {!DIGIT_CHOICES.includes(Number(serialDigits)) && (
                      <input type="number" min={1} max={12} aria-label="Custom number of digits" value={serialDigits} onChange={e => setSerialDigits(e.target.value)} style={{ ...inp, marginTop: 6 }} />
                    )}
                  </div>
                  <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 6 }}>
                    {chk(serialShowTotal, setSerialShowTotal, 'Show the total after the number (e.g. 0001/0005)')}
                    {chk(serialStamp, setSerialStamp, 'Print a date and time on each label')}
                  </div>
                  {serialStamp && (
                    <>
                      <div>
                        <label style={lab}>First label date and time</label>
                        <input type="datetime-local" value={serialStart} onChange={e => setSerialStart(e.target.value)} style={inp} />
                      </div>
                      <div>
                        <label style={lab}>Minutes between labels</label>
                        <input type="number" min={0} max={10080} value={serialStep} onChange={e => setSerialStep(e.target.value)} style={inp} />
                      </div>
                    </>
                  )}
                  <p style={{ gridColumn: '1 / -1', fontSize: 11, color: 'var(--text-muted)', margin: 0 }}>
                    Numbers run from the start for as many copies as you print. Each label has its own number and QR code, so every tube can be traced on its own.
                  </p>
                </div>
              );
            })()}
          </div>

        </div>

        {/* RIGHT: Live preview + print area */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Preview</div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                <EmojiIcon glyph={ENTITY_PRESETS[entityType].emoji} /> {size.name} — {size.widthMm} × {size.heightMm} mm
              </div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {labelsToPrint.length} label{labelsToPrint.length > 1 ? 's' : ''} will print
              {asSheet && size.cols && size.rows && (
                <> ({Math.ceil(labelsToPrint.length / (size.cols * size.rows))} sheet{Math.ceil(labelsToPrint.length / (size.cols * size.rows)) > 1 ? 's' : ''})</>
              )}
            </div>
          </div>

          {/* Single big preview */}
          <div className="card" style={{ display: 'flex', justifyContent: 'center', padding: 30, background: 'var(--surface2)' }}>
            <div style={{ transform: size.widthMm < 30 ? 'scale(2.5)' : size.widthMm < 60 ? 'scale(1.6)' : 'scale(1)', transformOrigin: 'center' }}>
              <LabelCard onClip={setClipped} size={size} fields={labelsToPrint[0].fields} uid={labelsToPrint[0].uid} serial={labelsToPrint[0].serial} stamp={labelsToPrint[0].stamp}codeType={codeType} showQr={showQr} showBarcode={showBarcode} brand={brand} typo={typo} qrLink={qrOpensApp} />
            </div>
          </div>
          {clipped && typo.layout === 'full' && (
            <div role="status" className="card" style={{ background: 'var(--warn-bg)', color: 'var(--warn-text)', display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', fontSize: 13 }}>
              <span>Not every detail fits on this label size: some text is cut off or too small to read. Every detail is still saved and shows when the code is scanned.</span>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => updateTypo({ layout: 'minimal' })}>Use Minimal</button>
            </div>
          )}
          {saveStatus && <p aria-live="polite" style={{ fontSize: 12, margin: 0, color: saved.error && saved.key === saveKey ? 'var(--bad-text)' : 'var(--text-muted)' }}>{saveStatus}</p>}

          {/* Every label that will print, each with its own serial and code, at real size. */}
          {labelsToPrint.length > 1 && (
            <div className="card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>All {labelsToPrint.length} labels <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 12 }}>· actual size, each with its own code</span></div>
                <button className="btn btn-primary btn-sm" onClick={handlePrint}>Print all {labelsToPrint.length}</button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, maxHeight: 640, overflowY: 'auto', padding: 4 }}>
                {labelsToPrint.map((l, j) => (
                  <figure key={l.uid} style={{ margin: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                    <LabelCard size={size} fields={l.fields} uid={l.uid} serial={l.serial} stamp={l.stamp} codeType={codeType} showQr={showQr} showBarcode={showBarcode} brand={brand} typo={typo} qrLink={qrOpensApp} />
                    <figcaption style={{ fontSize: 10, color: 'var(--text-muted)' }}>{j + 1}. {l.uid}</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}

          {/* Print-only area, placed straight in <body> so printing can drop the rest of the app entirely */}
          {createPortal(<div ref={printAreaRef} className="label-print-area" style={{
            background: '#ffffff', padding: asSheet ? 0 : 4,
            borderRadius: 8, border: '1px solid var(--border)',
          }}>
            {asSheet ? (
              // Group labels into pages
              Array.from({ length: Math.ceil(labelsToPrint.length / ((size.cols || 1) * (size.rows || 1))) }, (_, pageIdx) => {
                const start = pageIdx * (size.cols || 1) * (size.rows || 1);
                const end = Math.min(start + (size.cols || 1) * (size.rows || 1), labelsToPrint.length);
                return (
                  <div key={pageIdx} style={printGridStyle} className={pageIdx < Math.ceil(labelsToPrint.length / ((size.cols || 1) * (size.rows || 1))) - 1 ? 'page-break' : ''}>
                    {labelsToPrint.slice(start, end).map((l, j) => (
                      <LabelCard key={j} size={size} fields={l.fields} uid={l.uid} serial={l.serial} stamp={l.stamp}codeType={codeType} showQr={showQr} showBarcode={showBarcode} brand={brand} typo={typo} qrLink={qrOpensApp} />
                    ))}
                  </div>
                );
              })
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {labelsToPrint.map((l, j) => (
                  <div key={j} className={j < labelsToPrint.length - 1 ? 'page-break' : ''}>
                    <LabelCard size={size} fields={l.fields} uid={l.uid} serial={l.serial} stamp={l.stamp}codeType={codeType} showQr={showQr} showBarcode={showBarcode} brand={brand} typo={typo} qrLink={qrOpensApp} />
                  </div>
                ))}
              </div>
            )}
          </div>, document.body)}
        </div>
      </div>
    </div>
  );
}

