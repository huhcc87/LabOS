import { describe, expect, it } from 'vitest';
import { DEFAULT_LABEL_SIZE, labelsHtml } from '../../src/lib/labelPrint';

describe('4x6 shipping labels (Zebra GX430t)', () => {
  it('is the default size for quick print', () => {
    expect(DEFAULT_LABEL_SIZE).toBe('4x6');
  });

  it('prints a 4in x 6in page', () => {
    const html = labelsHtml([{ title: 'A', code: '1' }], ['d1'], '4x6');
    expect(html).toContain('size: 4in 6in');
    expect(html).toContain('width: 4in; height: 6in');
  });

  it('scales text up so it stays readable on the bigger label', () => {
    const big = labelsHtml([{ title: 'A', code: '1' }], ['d1'], '4x6');
    const small = labelsHtml([{ title: 'A', code: '1' }], ['d1'], '2x1');
    expect(big).toContain('.t { font-size: 18pt');
    expect(small).toContain('.t { font-size: 9pt');
  });
});

describe('labelsHtml', () => {
  it('escapes text so a hostile item name cannot inject markup', () => {
    const html = labelsHtml([{ title: '<img src=x onerror=alert(1)>', sub: 'a"b', code: 'LOT:abc' }], ['data:image/png;base64,AAAA'], '2x1');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
    expect(html).toContain('a&quot;b');
  });

  it('makes one label per entry at the requested size', () => {
    const html = labelsHtml([{ title: 'A', code: '1' }, { title: 'B', code: '2' }], ['d1', 'd2'], '3x2');
    expect(html.match(/class="label"/g)).toHaveLength(2);
    expect(html).toContain('size: 3in 2in');
  });
});
