/**
 * View mode: Auto follows the screen; Mobile and Desktop force one layout.
 *
 * The app's layout is plain CSS media queries, which only ever look at the real window width.
 * To force a layout we rewrite each width-based media query so it answers as if the window were
 * 390px (Mobile) or 1280px (Desktop) wide, and put the originals back for Auto. On a real phone,
 * Desktop also asks the browser for a 1280px-wide page so it actually shows the full layout.
 */
export type ViewMode = 'auto' | 'mobile' | 'desktop';

const KEY = 'labos_view_mode';
const PRETEND_WIDTH: Record<Exclude<ViewMode, 'auto'>, number> = { mobile: 390, desktop: 1280 };
const WIDTH_TERM = /\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)/g;
const TRUE_TERM = '(min-width: 0px)';
const FALSE_TERM = '(min-width: 99999px)';

export const getViewMode = (): ViewMode => {
  const v = localStorage.getItem(KEY);
  return v === 'mobile' || v === 'desktop' ? v : 'auto';
};

const originals = new WeakMap<CSSMediaRule, string>();

function walk(rules: CSSRuleList, fn: (r: CSSMediaRule) => void) {
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSMediaRule) fn(rule);
    const inner = (rule as CSSGroupingRule).cssRules;
    if (inner) walk(inner, fn);
  }
}

function rewriteQueries(mode: ViewMode) {
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; } // cross-origin sheet: not ours to change
    walk(rules, (rule) => {
      if (!originals.has(rule)) originals.set(rule, rule.media.mediaText);
      const orig = originals.get(rule)!;
      if (mode === 'auto') { if (rule.media.mediaText !== orig) rule.media.mediaText = orig; return; }
      const w = PRETEND_WIDTH[mode];
      const next = orig.replace(WIDTH_TERM, (_m, kind: string, n: string) => ((kind === 'max' ? w <= Number(n) : w >= Number(n)) ? TRUE_TERM : FALSE_TERM));
      if (rule.media.mediaText !== next) rule.media.mediaText = next;
    });
  }
}

function setViewport(mode: ViewMode) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  if (!meta.dataset.original) meta.dataset.original = meta.content;
  meta.content = mode === 'desktop' ? 'width=1280, viewport-fit=cover' : meta.dataset.original;
}

let watching = false;
export function applyViewMode(mode: ViewMode) {
  localStorage.setItem(KEY, mode);
  document.documentElement.dataset.view = mode;
  setViewport(mode);
  // Phone layout on a wide screen: show it as a phone-width column in the middle.
  const s = document.documentElement.style;
  s.maxWidth = mode === 'mobile' ? '430px' : '';
  s.margin = mode === 'mobile' ? '0 auto' : '';
  s.boxShadow = mode === 'mobile' ? '0 0 0 1px var(--border, #333), 0 0 40px rgba(0,0,0,0.35)' : '';
  rewriteQueries(mode);
  // Styles added later (lazy pages) get the same treatment.
  if (!watching) {
    watching = true;
    let queued = false;
    new MutationObserver(() => {
      if (queued || getViewMode() === 'auto') return;
      queued = true;
      requestAnimationFrame(() => { queued = false; rewriteQueries(getViewMode()); });
    }).observe(document.head, { childList: true, subtree: true, characterData: true });
  }
}
