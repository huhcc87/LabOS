/**
 * Turns an exported sheet into LabOS records: guesses which column is which, reads the values, and reports every
 * problem before anything is saved. A value LabOS can't read is never dropped: it stays on the record as an extra field.
 */
import type { SheetTable } from './readFiles';

export type Target = 'samples' | 'inventory' | 'orders' | 'equipment' | 'notebook';
export const TARGETS: { key: Target; label: string; about: string }[] = [
  { key: 'samples', label: 'Samples and freezers', about: 'Tubes, vials, cell lines, DNA, plasmids, with where each one is stored' },
  { key: 'inventory', label: 'Stock and supplies', about: 'Reagents, chemicals and consumables you buy and use up' },
  { key: 'orders', label: 'Orders and requests', about: 'What was asked for, ordered and received' },
  { key: 'equipment', label: 'Equipment', about: 'Instruments people book and calibrate' },
  { key: 'notebook', label: 'Notebook pages', about: 'Entries from another lab notebook' },
];

/** What a column can become: a LabOS field, an extra field with its own heading, or left out. */
export type Mapping = Record<string, string>;
export const CUSTOM = 'custom';
export const SKIP = 'skip';

interface Field { key: string; label: string; also: string[] }
const f = (key: string, label: string, ...also: string[]): Field => ({ key, label, also });

export const FIELDS: Record<Target, Field[]> = {
  samples: [
    f('sample_id', 'Sample ID', 'id', 'sampleid', 'sampleno', 'samplenumber', 'itemid', 'uniqueid', 'uid', 'registryid', 'labid', 'tubeid'),
    f('name', 'Name', 'name', 'itemname', 'samplename', 'entityname', 'description', 'title', 'label'),
    f('type', 'Type', 'type', 'itemtype', 'sampletype', 'category', 'schema', 'sampletypename', 'materialtype'),
    f('status', 'Status', 'status', 'samplestatus', 'state'),
    f('quantity', 'Amount', 'quantity', 'amount', 'volume', 'volmass', 'vol', 'mass', 'volumeremaining', 'amountremaining'),
    f('unit', 'Unit', 'unit', 'units', 'quantityunit', 'volumeunit', 'amountunit'),
    f('count', 'Number of aliquots', 'aliquots', 'count', 'numberofaliquots', 'numberoftubes', 'vials', 'noofvials', 'tubes', 'copies'),
    f('location', 'Location (whole path)', 'location', 'storagelocation', 'storage', 'locationpath', 'storedin', 'fulllocation'),
    f('freezer', 'Freezer', 'freezer', 'freezername', 'fridge', 'equipmentname', 'storageunit'),
    f('shelf', 'Shelf', 'shelf', 'shelfname', 'level', 'level1', 'drawer', 'compartment'),
    f('rack', 'Rack', 'rack', 'rackname', 'tower', 'level2'),
    f('box', 'Box', 'box', 'boxname', 'plate', 'container', 'containername'),
    f('position', 'Position in box', 'position', 'well', 'boxposition', 'slot', 'cell', 'coordinates', 'coordinate', 'pos'),
    f('collected', 'Date collected or added', 'datecollected', 'collectiondate', 'collected', 'collectedon', 'addedon', 'dateadded', 'createdon', 'datecreated', 'createdat', 'created', 'registeredon', 'date'),
    f('expires', 'Expiry date', 'expireson', 'expirationdate', 'expirydate', 'expiry', 'expires', 'expdate', 'useby'),
    f('owner', 'Owner', 'owner', 'collectedby', 'createdby', 'creator', 'addedby', 'user', 'responsible', 'author'),
    f('parent', 'Parent sample ID', 'parent', 'parentid', 'parentsample', 'parentsampleid', 'derivedfrom', 'sourcesample'),
    f('barcode', 'Barcode', 'barcode', 'barcodeid', 'barcodenumber'),
    f('temperature', 'Storage temperature', 'temperature', 'storagetemperature', 'storagetemp', 'temp'),
    f('notes', 'Notes', 'notes', 'note', 'comments', 'comment', 'remarks', 'details'),
  ],
  inventory: [
    f('name', 'Item name', 'name', 'itemname', 'item', 'productname', 'product', 'description', 'title', 'reagent'),
    f('catalog_number', 'Catalog number', 'catalog', 'catalogno', 'catalognumber', 'catno', 'cat', 'catnumber', 'sku', 'partnumber', 'productnumber', 'itemnumber'),
    f('supplier', 'Supplier', 'supplier', 'vendor', 'manufacturer', 'company', 'brand', 'vendorname', 'source'),
    f('category', 'Category', 'category', 'type', 'itemtype', 'class', 'group'),
    f('quantity', 'Amount in stock', 'quantity', 'amountinstock', 'instock', 'stock', 'qty', 'amount', 'onhand', 'count', 'quantityinstock', 'currentstock', 'stocklevel'),
    f('unit', 'Unit', 'unit', 'units', 'unitsize', 'uom', 'packsize', 'size'),
    f('location', 'Location', 'location', 'storagelocation', 'storage', 'sublocation', 'room'),
    f('minimum_quantity', 'Reorder when below', 'minimum', 'minimumquantity', 'minquantity', 'minimumstock', 'minstock', 'reorderpoint', 'reorderlevel', 'reorderat', 'threshold', 'lowstock', 'alertat', 'par'),
    f('cost_per_unit', 'Price each', 'price', 'unitprice', 'cost', 'unitcost', 'costperunit', 'priceperunit', 'listprice'),
    f('lot', 'Lot number', 'lot', 'lotno', 'lotnumber', 'batch', 'batchnumber', 'batchno'),
    f('expiry_date', 'Expiry date', 'expireson', 'expirationdate', 'expirydate', 'expiry', 'expires', 'expdate', 'useby'),
    f('barcode', 'Barcode', 'barcode', 'serialnumber', 'barcodeid'),
    f('sds_url', 'Safety sheet link', 'sds', 'sdsurl', 'msds', 'msdsurl', 'safetydatasheet', 'sdslink'),
    f('hazards', 'Hazards', 'hazards', 'hazard', 'hazardclass', 'ghs', 'hazardcategory'),
    f('notes', 'Notes', 'notes', 'note', 'comments', 'comment', 'remarks', 'technicaldetails', 'details'),
  ],
  orders: [
    f('name', 'Item name', 'itemname', 'name', 'item', 'request', 'product', 'productname', 'description', 'title'),
    f('catalog_number', 'Catalog number', 'catalog', 'catalogno', 'catalognumber', 'catno', 'cat', 'sku', 'partnumber', 'productnumber'),
    f('supplier', 'Supplier', 'supplier', 'vendor', 'company', 'manufacturer', 'vendorname'),
    f('quantity', 'Quantity', 'quantity', 'qty', 'amount', 'count', 'units'),
    f('unit', 'Unit', 'unit', 'unitsize', 'size', 'uom', 'packsize'),
    f('unit_price', 'Price each', 'unitprice', 'price', 'priceeach', 'unitcost', 'costperunit'),
    f('total', 'Total price', 'totalprice', 'total', 'cost', 'totalcost', 'ordertotal', 'linetotal', 'extendedprice'),
    f('status', 'Status', 'status', 'orderstatus', 'requeststatus', 'state'),
    f('requested_by', 'Requested by', 'requestedby', 'requester', 'requestor', 'orderedby', 'user', 'person', 'createdby'),
    f('po_number', 'Order or PO number', 'po', 'pono', 'ponumber', 'purchaseorder', 'orderno', 'ordernumber', 'order', 'confirmationnumber'),
    f('requested_at', 'Date requested', 'daterequested', 'requesteddate', 'requestedon', 'requestdate', 'createdon', 'datecreated', 'date', 'addedon'),
    f('ordered_at', 'Date ordered', 'dateordered', 'ordereddate', 'orderedon', 'orderdate', 'purchasedate'),
    f('received_at', 'Date received', 'datereceived', 'receiveddate', 'receivedon', 'deliverydate'),
    f('grant', 'Grant', 'grant', 'grantid', 'fund', 'fundingsource', 'grantnumber'),
    f('project', 'Project', 'project', 'projectname'),
    f('budget_code', 'Budget or account code', 'budgetcode', 'account', 'accountcode', 'costcenter', 'costcode', 'speedtype', 'chargecode'),
    f('cas', 'CAS number', 'cas', 'casnumber', 'casno'),
    f('url', 'Product link', 'url', 'link', 'producturl', 'website', 'productlink'),
    f('notes', 'Notes', 'notes', 'note', 'comments', 'comment', 'remarks'),
  ],
  equipment: [
    f('name', 'Name', 'name', 'equipmentname', 'instrument', 'instrumentname', 'equipment', 'title', 'description', 'item', 'itemname'),
    f('model', 'Model', 'model', 'modelnumber', 'modelno', 'modelname'),
    f('serial_number', 'Serial number', 'serial', 'serialnumber', 'serialno', 'sn'),
    f('location', 'Location', 'location', 'room', 'lab', 'building'),
    f('status', 'Status', 'status', 'state', 'condition'),
    f('last_calibrated', 'Last calibrated', 'lastcalibrated', 'lastcalibration', 'calibrationdate', 'calibratedon', 'lastservice', 'lastserviced'),
    f('next_calibration', 'Next calibration', 'nextcalibration', 'calibrationdue', 'calibrationduedate', 'nextservice', 'servicedue', 'nextcalibrationdate'),
    f('notes', 'Notes', 'notes', 'note', 'comments', 'comment', 'remarks'),
  ],
  notebook: [
    f('title', 'Title', 'title', 'name', 'entryname', 'entry', 'experiment', 'experimentname', 'page'),
    f('content', 'Text', 'content', 'text', 'body', 'notes', 'description', 'entrytext'),
    f('date', 'Date', 'date', 'createdon', 'datecreated', 'createdat', 'created', 'entrydate'),
    f('author', 'Author', 'author', 'createdby', 'owner', 'user', 'creator'),
    f('tags', 'Tags', 'tags', 'keywords', 'labels', 'folder', 'notebook'),
  ],
};

const norm = (h: string) => h.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/#/g, '').replace(/[^a-z0-9]/g, '');

/** First guess of which column is which. Each LabOS field is used once; every other column becomes an extra field. */
export function autoMap(headers: string[], target: Target, saved?: Mapping | null): Mapping {
  const valid = new Set([...FIELDS[target].map((x) => x.key), CUSTOM, SKIP]);
  const out: Mapping = {};
  const used = new Set<string>();
  const take = (h: string, key: string) => { out[h] = key; if (key !== CUSTOM && key !== SKIP) used.add(key); };
  for (const h of headers) {
    const s = saved?.[h];
    if (s && valid.has(s) && !used.has(s)) take(h, s);
  }
  // Best names first: "Item name" beats "Description" when a sheet has both.
  for (const field of FIELDS[target]) {
    if (used.has(field.key)) continue;
    const hit = field.also.map((a) => headers.find((h) => !(h in out) && norm(h) === a)).find(Boolean);
    if (hit) take(hit, field.key);
  }
  for (const h of headers) if (!(h in out)) out[h] = CUSTOM;
  return out;
}

const SIGNS: Record<Target, Record<string, number>> = {
  samples: { freezer: 3, box: 3, boxname: 3, position: 3, rack: 2, sampleid: 4, samplename: 3, sampletype: 4, itemtype: 1, volmass: 3, concentration: 2, aliquots: 3, parentsample: 3, passage: 2, storedin: 2, location: 1, id: 1 },
  inventory: { vendor: 2, supplier: 2, catalog: 2, catalognumber: 2, catalogno: 2, amountinstock: 5, instock: 4, quantity: 1, reorderpoint: 4, minimumquantity: 3, unitsize: 1, price: 1, lotnumber: 1, expirationdate: 1 },
  orders: { requestedby: 5, dateordered: 5, orderdate: 4, ordereddate: 4, orderno: 5, ordernumber: 5, ponumber: 5, po: 4, totalprice: 3, ordertotal: 5, daterequested: 5, datereceived: 4, request: 4, vendor: 1, catalog: 1 },
  equipment: { model: 4, modelnumber: 4, serialnumber: 2, nextcalibration: 6, lastcalibrated: 6, calibrationdue: 6, calibrationdate: 5, instrument: 5, equipment: 4, equipmentname: 5 },
  notebook: { content: 6, body: 5, entryname: 5, text: 3, title: 2, entry: 3, originalfile: 6 },
};

/** Which kind of data a sheet looks like. The person confirms it before anything else happens. */
export function guessTarget(headers: string[]): Target {
  const have = headers.map(norm);
  const score = (t: Target) => have.reduce((n, h) => n + (SIGNS[t][h] ?? 0), 0);
  return TARGETS.map((t) => ({ t: t.key, s: score(t.key) })).reduce((a, b) => (b.s > a.s ? b : a)).t;
}

// ── Reading values ────────────────────────────────────────────────────────────

/** "A1", "h-12" or a running number ("12" in a 10-wide box is B2). Rows and columns count from 0. */
export function parsePosition(text: string, cols?: number): { row: number; col: number } | null {
  const m = /^([a-z])\s*[-:.]?\s*(\d{1,2})$/i.exec(text.trim());
  if (m) {
    const at = { row: m[1].toUpperCase().charCodeAt(0) - 65, col: Number(m[2]) - 1 };
    return at.col >= 0 && at.col < 26 ? at : null;
  }
  const n = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 0;
  return cols && n > 0 ? { row: Math.floor((n - 1) / cols), col: (n - 1) % cols } : null;
}

export interface PathParts { freezer?: string; shelf?: string; rack?: string; box?: string; position?: string }

/** "Freezer 1 > Rack 2 > Box 3 > B4" in its parts, or null when the text is only a place name. */
export function splitLocation(text: string): PathParts | null {
  const cut = /[>›»→|]/.test(text) ? /[>›»→|]+/ : /[/\\;]/.test(text) ? /[/\\;]+/ : /,.*,/.test(text) ? /,/ : null;
  if (!cut) return null;
  const parts = text.split(cut).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1];
  const position = parts.length > 2 && (parsePosition(last) || /^\d{1,3}$/.test(last)) ? last : undefined;
  const path = position ? parts.slice(0, -1) : parts;
  const at = position ? { position } : {};
  if (path.length === 2) return { freezer: path[0], box: path[1], ...at };
  if (path.length === 3) return { freezer: path[0], rack: path[1], box: path[2], ...at };
  return { freezer: path[0], shelf: path[1], rack: path.slice(2, -1).join(' / '), box: path[path.length - 1], ...at };
}

const NUMERIC_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?!\d)/;

/** true: day first (25/12/2025). false: month first or unambiguous. null: the values fit both, so ask. */
export function usesDayFirst(values: string[]): boolean | null {
  const parts = values.map((v) => NUMERIC_DATE.exec(v.trim())).filter((m): m is RegExpExecArray => !!m);
  if (parts.some((m) => Number(m[1]) > 12)) return true;
  if (!parts.length || parts.some((m) => Number(m[2]) > 12)) return false;
  return parts.every((m) => m[1] === m[2]) ? false : null;
}

const day = (y: number, m: number, d: number): number | undefined => {
  const at = new Date(y, m - 1, d, 12); // midday, so a time zone change can't move it to another day
  return at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === d && y > 1900 && y < 2200 ? at.getTime() : undefined;
};

export function parseDay(text: string, dayFirst: boolean): number | undefined {
  const s = text.trim();
  const iso = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)/.exec(s);
  if (iso) return day(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const num = NUMERIC_DATE.exec(s);
  if (num) {
    const y = num[3].length === 2 ? Number(num[3]) + (Number(num[3]) > 79 ? 1900 : 2000) : Number(num[3]);
    return dayFirst ? day(y, Number(num[2]), Number(num[1])) : day(y, Number(num[1]), Number(num[2]));
  }
  if (!/[a-z]{3}/i.test(s) || !/\d/.test(s)) return undefined;
  const t = new Date(Date.parse(s));
  return Number.isNaN(t.getTime()) ? undefined : day(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

/** "$1,200.50", "1.200,50", "5 boxes" -> the number and any words after it. */
export function parseAmount(text: string): { n: number; unit: string } | null {
  const m = /^[^\d.,-]{0,4}(-?\d[\d.,\s]*|\.\d+)\s*(.*)$/.exec(text.trim());
  if (!m) return null;
  let d = m[1].replace(/\s/g, '').replace(/[.,]$/, '');
  if (d.includes(',') && d.includes('.')) d = d.lastIndexOf(',') > d.lastIndexOf('.') ? d.replace(/\./g, '').replace(',', '.') : d.replace(/,/g, '');
  else if (d.includes(',')) d = /^-?\d{1,3}(,\d{3})+$/.test(d) ? d.replace(/,/g, '') : d.replace(',', '.');
  const n = Number(d);
  return Number.isFinite(n) ? { n, unit: m[2].trim() } : null;
}

// ── Building records ──────────────────────────────────────────────────────────

export interface Custom { label: string; value: string }
export interface Place extends PathParts { freezer: string; box: string; rows: number; cols: number; row?: number; col?: number; index?: number }
export type ImportRecord = Record<string, unknown> & { custom_fields?: Custom[]; place?: Place };
export interface CheckedRow { row: number; record: ImportRecord; problems: string[]; warnings: string[] }
export interface BuildOptions { dayFirst: boolean; createStorage: boolean; prefix?: string; boxSize?: { rows: number; cols: number } }

const MAX_ALIQUOTS = 500;
const DATES = new Set(['collected', 'expires', 'expiry_date', 'requested_at', 'ordered_at', 'received_at', 'last_calibrated', 'next_calibration', 'date']);
const NUMBERS = new Set(['minimum_quantity', 'cost_per_unit', 'unit_price', 'total', 'count']);
export const dateColumns = (mapping: Mapping): string[] => Object.keys(mapping).filter((h) => DATES.has(mapping[h]));

const orderStatus = (s: string): string | null =>
  !s || /receiv|deliver|complete|fulfil|stock/i.test(s) ? 'received'
    : /cancel/i.test(s) ? 'cancelled' : /reject|den(y|ied)|declin/i.test(s) ? 'rejected'
      : /order|placed|purchas|ship|backorder/i.test(s) ? 'ordered' : /approv/i.test(s) ? 'approved'
        : /request|pending|need|new|submit/i.test(s) ? 'pending' : null;
const equipmentStatus = (s: string) => (/retire|dispos|decommission/i.test(s) ? 'retired' : /maint|repair|broken|out of|down|service/i.test(s) ? 'maintenance' : 'available');

/** Smallest usual box that fits the positions seen in it. */
function boxSizeFor(places: Place[]): { rows: number; cols: number } {
  const row = Math.max(-1, ...places.map((p) => p.row ?? -1)) + 1;
  const col = Math.max(-1, ...places.map((p) => p.col ?? -1)) + 1;
  const n = Math.max(0, ...places.map((p) => p.index ?? 0));
  if (row <= 8 && col > 10 && col <= 12) return { rows: 8, cols: 12 };
  if (row <= 9 && col <= 9 && n <= 81) return { rows: 9, cols: 9 };
  if (row <= 10 && col <= 10 && n <= 100) return { rows: 10, cols: 10 };
  const side = Math.ceil(Math.sqrt(n));
  return { rows: Math.min(26, Math.max(row, side, 8)), cols: Math.min(26, Math.max(col, side, 12)) };
}
const boxKey = (p: Place) => [p.freezer, p.shelf, p.rack, p.box].map((x) => (x ?? '').toLowerCase()).join('|');
export const placeText = (p: PathParts) => [p.freezer, p.shelf, p.rack, p.box, p.position].filter(Boolean).join(' / ');

function sampleRecords(v: Record<string, string>, base: ImportRecord, rowNo: number, opts: BuildOptions, warn: (t: string) => void): ImportRecord[] {
  const amount = /^([\d.,]+)\s*([^\d\s].*)?$/.exec(v.quantity ?? '');
  const parts: PathParts = { ...(splitLocation(v.location ?? '') ?? {}) };
  for (const k of ['freezer', 'shelf', 'rack', 'box', 'position'] as const) if (v[k]) parts[k] = v[k];
  // A whole-path column only names a box for certain when it ends in a position; separate Freezer and Box columns always do.
  const sure = !!(parts.freezer && parts.box && (parts.position || (v.freezer && v.box)));
  let place: Place | undefined;
  if (sure && opts.createStorage) {
    const pos = parts.position ? parsePosition(parts.position) : null;
    const index = !pos && /^\d{1,3}$/.test(parts.position ?? '') ? Number(parts.position) : undefined;
    if (parts.position && !pos && !index) warn(`Position "${parts.position}" is not like A1 or 12, so the sample is saved without a position`);
    place = { freezer: parts.freezer!, shelf: parts.shelf, rack: parts.rack, box: parts.box!, rows: 0, cols: 0, row: pos?.row, col: pos?.col, index };
  }
  const id = v.sample_id || `${opts.prefix || 'IMP'}-${String(rowNo).padStart(4, '0')}`;
  const location = v.location || placeText(parts) || undefined;
  const record: ImportRecord = {
    ...base, sample_id: id, auto_id: !v.sample_id || undefined, name: v.name || v.type || id, type: v.type || undefined,
    status: v.status?.toLowerCase() || (location ? 'stored' : 'collected'), location,
    quantity: amount ? amount[1] : v.quantity || undefined, unit: v.unit || amount?.[2]?.trim() || undefined,
    owner: v.owner || undefined, parent: v.parent || undefined, barcode: v.barcode || undefined, temperature: v.temperature || undefined, notes: v.notes || undefined, place,
  };
  const n = Math.floor((base.count as number | undefined) ?? 1);
  delete record.count;
  if (n > MAX_ALIQUOTS) warn(`${n} aliquots is more than ${MAX_ALIQUOTS}, so one sample is made`);
  if (n <= 1 || n > MAX_ALIQUOTS) return [record];
  // One sample per tube. Only the first can have the position that was written down.
  return Array.from({ length: n }, (_, i) => ({ ...record, sample_id: `${id}-${i + 1}`, barcode: i ? undefined : record.barcode, place: i && place ? { ...place, row: undefined, col: undefined, index: undefined } : place }));
}

/** Checks every row. Rows with `problems` are not imported; `warnings` are imported with the original text kept. */
export function buildRows(table: Pick<SheetTable, 'headers' | 'rows'>, target: Target, mapping: Mapping, opts: BuildOptions): CheckedRow[] {
  const out: CheckedRow[] = [];
  const seen = new Map<string, number>();
  table.rows.forEach((cells, i) => {
    const rowNo = i + 1;
    const problems: string[] = [];
    const warnings: string[] = [];
    const custom: Custom[] = [];
    const v: Record<string, string> = {};
    const base: ImportRecord = {};
    const label = (key: string) => FIELDS[target].find((x) => x.key === key)?.label ?? key;
    table.headers.forEach((h, c) => {
      const key = mapping[h] ?? CUSTOM;
      const text = (cells[c] ?? '').trim();
      if (!text || key === SKIP) return;
      if (key === CUSTOM) { custom.push({ label: h, value: text }); return; }
      const unread = (what: string) => { warnings.push(`${label(key)} "${text}" is not ${what}. It is kept as an extra field`); custom.push({ label: h, value: text }); };
      if (DATES.has(key)) { const d = parseDay(text, opts.dayFirst); if (d === undefined) unread('a date'); else base[key] = d; return; }
      if (NUMBERS.has(key) || (key === 'quantity' && target !== 'samples')) {
        const a = parseAmount(text);
        if (!a || a.n < 0) { unread('a number'); return; }
        base[key] = a.n;
        if (key === 'quantity' && a.unit) v.unit ??= a.unit;
        return;
      }
      v[key] = text;
    });

    let records: ImportRecord[];
    if (target === 'samples') {
      if (!v.sample_id && !v.name && !v.type) problems.push('No sample ID or name');
      records = sampleRecords(v, base, rowNo, opts, (t) => warnings.push(t));
    } else if (target === 'inventory') {
      if (!v.name) problems.push('No item name');
      records = [{ ...base, ...v, quantity: base.quantity ?? (warnings.length ? 0 : 1) }];
    } else if (target === 'orders') {
      if (!v.name) problems.push('No item name');
      const quantity = (base.quantity as number | undefined) || 1;
      const status = orderStatus(v.status ?? '');
      if (!status) { warnings.push(`Status "${v.status}" is new to LabOS, so the order is saved as received`); custom.push({ label: 'Status', value: v.status }); }
      const { total, ...rest } = base;
      records = [{ ...rest, ...v, quantity, unit_price: base.unit_price ?? (typeof total === 'number' ? Math.round((total / quantity) * 100) / 100 : undefined), status: status ?? 'received' }];
    } else if (target === 'equipment') {
      if (!v.name) problems.push('No equipment name');
      records = [{ ...base, ...v, status: equipmentStatus(v.status ?? '') }];
    } else {
      if (!v.title && !v.content) problems.push('No title or text');
      records = [{ ...base, ...v, title: v.title || `Page ${rowNo}` }];
    }
    for (const record of records) {
      const mine = [...problems];
      if (target === 'samples') {
        const key = String(record.sample_id).toLowerCase();
        if (seen.has(key)) mine.push(`Sample ID ${record.sample_id} is also on row ${seen.get(key)}`);
        else seen.set(key, rowNo);
      }
      out.push({ row: rowNo, record: { ...record, ...(custom.length ? { custom_fields: custom } : {}) }, problems: mine, warnings: [...warnings] });
    }
  });
  return target === 'samples' ? settlePlaces(out, opts) : out;
}

/** Gives every box one size and makes sure no two samples claim the same position. */
function settlePlaces(rows: CheckedRow[], opts: BuildOptions): CheckedRow[] {
  const boxes = new Map<string, Place[]>();
  for (const r of rows) if (r.record.place && !r.problems.length) { const k = boxKey(r.record.place); boxes.set(k, [...(boxes.get(k) ?? []), r.record.place]); }
  const sizes = new Map([...boxes].map(([k, places]) => [k, opts.boxSize ?? boxSizeFor(places)]));
  const taken = new Set<string>();
  return rows.map((r) => {
    const p = r.record.place;
    if (!p || r.problems.length) return r;
    const size = sizes.get(boxKey(p))!;
    const at = p.index ?? (p.row === undefined ? undefined : `${p.row}:${p.col}`);
    const key = `${boxKey(p)}|${at}`;
    if (at !== undefined && taken.has(key)) {
      const where = p.index ?? `${String.fromCharCode(65 + p.row!)}${p.col! + 1}`;
      return { ...r, record: { ...r.record, location: `${r.record.location ?? placeText(p)} (position not confirmed)`, place: { ...p, ...size, row: undefined, col: undefined, index: undefined } }, warnings: [...r.warnings, `Position ${where} in ${p.box} is used twice in this file, so this sample is saved without a position`] };
    }
    if (at !== undefined) taken.add(key);
    return { ...r, record: { ...r.record, place: { ...p, ...size } } };
  });
}

/** What the "already in LabOS?" check compares, per kind of data. Same fields as keyOf in convex/dataTransfer.ts. */
export const KEY_FIELDS: Record<Target, (keyof ImportRecord)[]> = {
  samples: ['sample_id'],
  inventory: ['name', 'catalog_number', 'supplier', 'location', 'expiry_date'],
  orders: ['name', 'catalog_number', 'supplier', 'quantity', 'po_number', 'requested_at', 'ordered_at'],
  equipment: ['name', 'serial_number', 'location'],
  notebook: ['title', 'content'],
};
