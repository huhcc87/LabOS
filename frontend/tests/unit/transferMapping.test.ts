import { describe, expect, test } from 'vitest';
import { autoMap, buildRows, guessTarget, parseDay, parsePosition, splitLocation, usesDayFirst } from '../../src/features/transfer/mapping';
import { csvToTable, gridToTable } from '../../src/features/transfer/readFiles';

const HEAD = ['ID', 'Item name', 'Location', 'Item type', 'Last modified on', 'Added on', 'Expires on', 'Price', 'Concentration', 'Vol/Mass', 'Notes', 'Source', 'Lot #'];
const table = (rows: string[][], headers: string[]) => ({ name: 'f', file: 'f.csv', headers, rows });
const OPTS = { dayFirst: false, createStorage: true };

describe('reading files', () => {
  test('keeps leading zeros and gene-like text exactly as written', () => {
    const t = csvToTable('﻿Catalog #,Name\r\n00123,MARCH1\r\n="0045",SEPT2\r\n,\r\n', 'a.csv')!;
    expect(t.headers).toEqual(['Catalog #', 'Name']);
    expect(t.rows).toEqual([['00123', 'MARCH1'], ['0045', 'SEPT2']]);
  });
  test('finds the heading row under a title and tells repeated headings apart', () => {
    const t = gridToTable([['My lab export', '', ''], ['', '', ''], ['Name', 'Notes', 'Notes'], ['A', 'x', 'y']], 'a', 'a')!;
    expect(t.headers).toEqual(['Name', 'Notes', 'Notes (2)']);
    expect(t.rows).toEqual([['A', 'x', 'y']]);
  });
});

describe('matching columns', () => {
  test('matches a freezer list, and keeps unknown columns as extra fields', () => {
    expect(guessTarget(HEAD)).toBe('samples');
    const m = autoMap(HEAD, 'samples');
    expect(m).toMatchObject({ ID: 'sample_id', 'Item name': 'name', Location: 'location', 'Item type': 'type', 'Added on': 'collected', 'Expires on': 'expires', 'Vol/Mass': 'quantity', Notes: 'notes' });
    expect(m.Concentration).toBe('custom');
    expect(m['Lot #']).toBe('custom');
  });
  test('tells stock, orders and equipment apart', () => {
    expect(guessTarget(['Item Name', 'Vendor', 'Catalog #', 'Amount in Stock', 'Price'])).toBe('inventory');
    expect(guessTarget(['Item Name', 'Vendor', 'Requested By', 'Date Ordered', 'Status', 'Total Price'])).toBe('orders');
    expect(guessTarget(['Name', 'Model', 'Serial Number', 'Next calibration'])).toBe('equipment');
  });
  test('uses each LabOS field once', () => {
    const m = autoMap(['Name', 'Item name', 'Catalog #', 'SKU'], 'inventory');
    expect(Object.values(m).filter((v) => v === 'name')).toHaveLength(1);
    expect(Object.values(m).filter((v) => v === 'catalog_number')).toHaveLength(1);
  });
});

describe('reading values', () => {
  test('positions and locations', () => {
    expect(parsePosition('A1')).toEqual({ row: 0, col: 0 });
    expect(parsePosition('h-12')).toEqual({ row: 7, col: 11 });
    expect(parsePosition('12', 10)).toEqual({ row: 1, col: 1 });
    expect(parsePosition('somewhere')).toBeNull();
    expect(splitLocation('Freezer 1 > Rack 2 > Box 3 > B4')).toEqual({ freezer: 'Freezer 1', rack: 'Rack 2', box: 'Box 3', position: 'B4' });
    expect(splitLocation('F1 / S1 / R1 / Box 1')).toEqual({ freezer: 'F1', shelf: 'S1', rack: 'R1', box: 'Box 1' });
    expect(splitLocation('Cold room')).toBeNull();
  });
  test('works out day-first dates from the column, and says when it cannot tell', () => {
    expect(usesDayFirst(['25/12/2025', '01/02/2025'])).toBe(true);
    expect(usesDayFirst(['12/25/2025'])).toBe(false);
    expect(usesDayFirst(['01/02/2025'])).toBeNull();
    expect(usesDayFirst(['2025-01-02'])).toBe(false);
    const d = new Date(parseDay('03/04/2025', true)!);
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2025, 4, 3]);
    expect(parseDay('31/02/2025', true)).toBeUndefined();
    expect(parseDay('tbd', false)).toBeUndefined();
  });
});

describe('checking rows before anything is saved', () => {
  test('builds samples with a freezer place and extra fields', () => {
    const t = table([['S-1', 'Plasma 1', 'F1 > R1 > Box 1 > C3', '50 uL', '10 mg/mL']], ['ID', 'Item name', 'Location', 'Vol/Mass', 'Concentration']);
    const [r] = buildRows(t, 'samples', autoMap(t.headers, 'samples'), OPTS);
    expect(r.problems).toEqual([]);
    expect(r.record).toMatchObject({ sample_id: 'S-1', name: 'Plasma 1', quantity: '50', unit: 'uL', place: { freezer: 'F1', rack: 'R1', box: 'Box 1', row: 2, col: 2 } });
    expect(r.record.custom_fields).toEqual([{ label: 'Concentration', value: '10 mg/mL' }]);
  });
  test('gives samples without an ID a new one, and makes one sample per aliquot', () => {
    const t = table([['Serum', '3']], ['Name', 'Aliquots']);
    const rows = buildRows(t, 'samples', autoMap(t.headers, 'samples'), { ...OPTS, prefix: 'OLD' });
    expect(rows.map((r) => r.record.sample_id)).toEqual(['OLD-0001-1', 'OLD-0001-2', 'OLD-0001-3']);
  });
  test('blocks a stock row with no name, and never drops a value it cannot read', () => {
    const t = table([['', 'V', '1', ''], ['EtOH', 'V', 'lots', 'soon']], ['Name', 'Vendor', 'Quantity', 'Expiration Date']);
    const rows = buildRows(t, 'inventory', autoMap(t.headers, 'inventory'), OPTS);
    expect(rows[0].problems).toEqual(['No item name']);
    expect(rows[1].problems).toEqual([]);
    expect(rows[1].warnings).toHaveLength(2);
    expect(rows[1].record.custom_fields).toEqual([{ label: 'Quantity', value: 'lots' }, { label: 'Expiration Date', value: 'soon' }]);
  });
  test('flags the same sample ID twice in one file', () => {
    const t = table([['S1'], ['s1']], ['Sample ID']);
    const rows = buildRows(t, 'samples', autoMap(t.headers, 'samples'), OPTS);
    expect(rows[0].problems).toEqual([]);
    expect(rows[1].problems[0]).toMatch(/also on row 1/);
  });
  test('two samples cannot take one freezer position', () => {
    const t = table([['S1', 'F', 'B', 'A1'], ['S2', 'F', 'B', 'A1']], ['Sample ID', 'Freezer', 'Box', 'Position']);
    const rows = buildRows(t, 'samples', autoMap(t.headers, 'samples'), OPTS);
    expect(rows[0].record.place).toBeTruthy();
    expect(rows[1].record.place).toMatchObject({ row: undefined });
    expect(rows[1].warnings[0]).toMatch(/A1/);
  });
  test('reads order status and total price', () => {
    const t = table([['Tips', '2', '$40.00', 'Received'], ['Tubes', '1', '5', 'Weird']], ['Item Name', 'Quantity', 'Total Price', 'Status']);
    const rows = buildRows(t, 'orders', autoMap(t.headers, 'orders'), OPTS);
    expect(rows[0].record).toMatchObject({ quantity: 2, unit_price: 20, status: 'received' });
    expect(rows[1].record.status).toBe('received');
    expect(rows[1].warnings[0]).toMatch(/Weird/);
  });
});
