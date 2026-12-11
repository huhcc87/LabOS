import { expect, test } from 'vitest';
import { csvToTable } from '../../src/features/transfer/readFiles';
import { emptyItem, fillFrom, sheetToItems } from '../../src/features/cart/requestSheet';
import { groupSpend, spendBuckets, type SpendLine } from '../../src/features/cart/spendMath';

const read = (text: string) => sheetToItems(csvToTable(text, 'pasted.csv'));

test('cells copied from a spreadsheet become items', () => {
  const r = read('Item\tVendor\tCatalog #\tQty\tPrice\tType\nTaq polymerase\tNEB\t0273\t2\t$1,100.50\tEnzyme\nTips\t\t\t\t\t\n');
  expect(r.items).toMatchObject([
    { name: 'Taq polymerase', vendor: 'NEB', catalog: '0273', quantity: '2', price: '1100.5', type: 'Enzyme' },
    { name: 'Tips', quantity: '1', price: '' },
  ]);
  expect(r.error).toBeUndefined();
});

test('a line total is turned into a price each, and rows without a name are counted', () => {
  const r = read('Item name,Quantity,Total price\nBuffer,4,100\n,2,50\n');
  expect(r.items).toMatchObject([{ name: 'Buffer', quantity: '4', price: '25' }]);
  expect(r.skipped).toBe(1);
});

test('text without headings says what is missing', () => {
  expect(read('').error).toMatch(/nothing/i);
  expect(read('abc,def\n1,2\n').error).toMatch(/heading/i);
});

const line = (at: string, total: number, vendor = 'NEB'): SpendLine => ({ id: at, at: new Date(`${at}T12:00`).getTime(), name: 'x', quantity: 1, total, hasPrice: true, shipping: 0, status: 'ordered', vendor, type: '', grant: '', project: '', budget_code: '', person: 'A', po_number: '' });
const day = (d: string) => new Date(`${d}T00:00`).getTime();

test('spend is grouped largest first, with a name for what is missing', () => {
  expect(groupSpend([line('2026-01-02', 10), line('2026-01-03', 30, ''), line('2026-01-04', 5)], 'vendor')).toEqual([{ name: 'Not given', total: 30, count: 1 }, { name: 'NEB', total: 15, count: 2 }]);
});

test('months with no spend are still shown, and short periods use weeks', () => {
  const months = spendBuckets([line('2026-01-31', 10), line('2026-04-01', 7)], day('2026-01-15'), day('2026-05-01'));
  expect(months.map((b) => b.total)).toEqual([10, 0, 0, 7]);
  const weeks = spendBuckets([line('2026-03-09', 4)], day('2026-03-01'), day('2026-03-29'));
  expect(weeks).toHaveLength(4);
  expect(weeks[1].total).toBe(4);
});

test('choosing another product replaces what LabOS filled in and keeps what was typed', () => {
  const taq = fillFrom(emptyItem({ name: 'Taq', size: '1 mL' }), { vendor: 'NEB', catalog: 'M0273', size: '500 U', price: '100' });
  expect(taq).toMatchObject({ vendor: 'NEB', catalog: 'M0273', size: '1 mL', price: '100' });
  expect(fillFrom({ ...taq, price: '90' }, { vendor: 'Fisher', catalog: 'E-1', size: '', price: '12' })).toMatchObject({ vendor: 'Fisher', catalog: 'E-1', size: '1 mL', price: '90' });
});
