import { describe, expect, test } from 'vitest';
import { parseDuckDuckGo, toHits, type WebResult } from '../../convex/productSearch';

const RESULTS: WebResult[] = [
  { title: 'Bio-Rad Introduces EveryBlot Blocking Buffer that Offers 5-Minute Blocking', url: 'https://www.labmanager.com/news/everyblot', description: '' },
  { title: 'EveryBlot Blocking Buffer, 500 ml #12010020 | Bio-Rad', url: 'https://www.bio-rad.com/en-us/sku/12010020-everyblot-blocking-buffer-500-ml?ID=12010020', description: '' },
  { title: 'EveryBlot Blocking Buffer - Bio-Rad', url: 'https://www.bio-rad.com/en-us/product/everyblot-blocking-buffer', description: '' },
  { title: 'Western blot tips', url: 'https://example.org/tips', description: '' },
  { title: 'Insecure page EveryBlot', url: 'http://example.org/everyblot', description: '' },
];

describe('toHits', () => {
  test('ranks the exact vendor SKU page first and reads its catalog number and size', () => {
    const hits = toHits('EveryBlot Blocking Buffer, 500 ml', RESULTS);

    expect(hits[0]).toEqual({
      name: 'EveryBlot Blocking Buffer, 500 ml', vendor: 'Bio-Rad', catalog: '12010020', size: '500 ml',
      url: 'https://www.bio-rad.com/en-us/sku/12010020-everyblot-blocking-buffer-500-ml?ID=12010020', exact: true,
    });
  });

  test('marks a partial title match as not exact and never invents a catalog number', () => {
    const hits = toHits('EveryBlot Blocking Buffer, 500 ml', RESULTS);
    const product = hits.find((h) => h.url.endsWith('/everyblot-blocking-buffer'));

    expect(product).toMatchObject({ exact: false, catalog: '', size: '' });
  });

  test('puts the vendor page above a reseller when the typed catalog number is only in the page address', () => {
    const results: WebResult[] = [
      { title: 'DMEM, high glucose, Gibco Catalog No. 11965092', url: 'https://www.chemicalbook.com/ProductDetail_EN_11965092.htm', description: '' },
      { title: 'DMEM, high glucose 1 x 500 mL - Gibco™', url: 'https://www.thermofisher.com/order/catalog/product/11965092', description: '' },
    ];

    const hits = toHits('Gibco DMEM high glucose 11965092', results);

    expect(hits[0]).toMatchObject({ vendor: 'Thermo Fisher Scientific', catalog: '11965092', size: '1 x 500 mL', exact: true, name: 'DMEM, high glucose 1 x 500 mL' });
    expect(hits[1]).toMatchObject({ vendor: 'chemicalbook.com', name: 'DMEM, high glucose, Gibco' });
  });

  test('drops results that share no word with the search, and non-https links', () => {
    const urls = toHits('EveryBlot Blocking Buffer', RESULTS).map((h) => h.url);

    expect(urls).not.toContain('https://example.org/tips');
    expect(urls).not.toContain('http://example.org/everyblot');
  });
});

describe('parseDuckDuckGo', () => {
  test('reads the real target link and skips adverts', () => {
    const html = `
      <a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_provider=x">Advert</a>
      <a class="result__snippet" href="#">buy now</a>
      <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.bio-rad.com%2Fsku%2F12010020&amp;rut=abc">EveryBlot <b>Blocking</b> Buffer</a>
      <a class="result__snippet" href="#">Blocks in 5 minutes &amp; more</a>`;

    const results = parseDuckDuckGo(html);

    expect(results).toEqual([{ title: 'EveryBlot <b>Blocking</b> Buffer', url: 'https://www.bio-rad.com/sku/12010020', description: 'Blocks in 5 minutes & more' }]);
  });
});
