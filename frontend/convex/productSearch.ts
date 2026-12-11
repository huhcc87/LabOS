/**
 * Live product search for purchase requests: find a product on vendor sites by name or catalog number.
 *
 * Search order: Brave Search API (when BRAVE_SEARCH_API_KEY is set and has quota), else DuckDuckGo's
 * no-key HTML results. Vendor sites themselves refuse server-side requests (403 / script-only pages),
 * so the fallback is a web search rather than a fetch of each vendor's own search page.
 *
 * Nothing here is invented: every row is a real search result, its link comes from the search
 * provider (never from the model), and a catalog number or pack size is only kept when that exact
 * text appears in the result. Prices are not available from search results, so none are returned.
 */
import { action } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { internal } from "./_generated/api";
import { callDeepSeek } from "./ai";

export interface WebResult { title: string; url: string; description: string }
export interface ProductHit { name: string; vendor: string; catalog: string; size: string; url: string; exact: boolean }

const MAX_QUERY = 200;
const MAX_HITS = 12;
const FETCH_TIMEOUT_MS = 9000;

/** Vendor display names by site. Results from these sites rank above marketplaces and news. */
const VENDORS: Record<string, string> = {
  "bio-rad.com": "Bio-Rad", "sigmaaldrich.com": "Sigma-Aldrich", "thermofisher.com": "Thermo Fisher Scientific",
  "fishersci.com": "Fisher Scientific", "avantorsciences.com": "VWR (Avantor)", "vwr.com": "VWR (Avantor)",
  "tcichemicals.com": "TCI Chemicals", "caymanchem.com": "Cayman Chemical", "medchemexpress.com": "MedChemExpress",
  "selleckchem.com": "Selleck Chemicals", "abcam.com": "Abcam", "scbt.com": "Santa Cruz Biotechnology",
  "cellsignal.com": "Cell Signaling Technology", "neb.com": "New England Biolabs", "qiagen.com": "QIAGEN",
  "promega.com": "Promega", "biolegend.com": "BioLegend", "bdbiosciences.com": "BD Biosciences",
  "rndsystems.com": "R&D Systems", "idtdna.com": "IDT", "takarabio.com": "Takara Bio", "corning.com": "Corning",
  "eppendorf.com": "Eppendorf", "atcc.org": "ATCC", "addgene.org": "Addgene", "invivogen.com": "InvivoGen",
  "stemcell.com": "STEMCELL Technologies", "miltenyibiotec.com": "Miltenyi Biotec", "licorbio.com": "LI-COR",
  "proteintech.com": "Proteintech", "genscript.com": "GenScript", "zymoresearch.com": "Zymo Research",
  "agilent.com": "Agilent", "cytivalifesciences.com": "Cytiva", "amazon.com": "Amazon",
};

const tokensOf = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9µ]+/).filter((t) => t.length > 0);

const decode = (s: string): string => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
  .replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

const siteOf = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
};

const vendorOf = (url: string): { vendor: string; known: boolean } => {
  const site = siteOf(url);
  const key = Object.keys(VENDORS).find((d) => site === d || site.endsWith(`.${d}`));
  return key ? { vendor: VENDORS[key], known: true } : { vendor: site, known: false };
};

/** A catalog number as vendors print it in a title: "#12010020", "Cat. No. A1234", "Catalog # 9998S". */
const catalogIn = (text: string): string => {
  const m = text.match(/(?:#|\bcat(?:alog)?\.?\s*(?:no\.?|number|#)?\s*:?\s*)([A-Z0-9][A-Z0-9-]{3,17})\b/i);
  return m && /\d/.test(m[1]) ? m[1] : "";
};

/** A pack size: "500 ml", "25 g", "100 tests", "5 x 1 mL". */
const sizeIn = (text: string): string => {
  const m = text.match(/\b(\d+\s?x\s?)?\d+(?:\.\d+)?\s?(?:ml|l|µl|ul|g|mg|µg|ug|kg|units?|tests?|rxns?|reactions?|preps?|pack|pk|ea)\b/i);
  return m ? m[0] : "";
};

/** Turn search results into product rows, best match first. Pure, so it can be tested without the network. */
export function toHits(query: string, results: WebResult[]): ProductHit[] {
  const want = tokensOf(query);
  const seen = new Set<string>();
  const rows = results.flatMap((r) => {
    if (!/^https:\/\//i.test(r.url) || seen.has(r.url)) return [];
    seen.add(r.url);
    const title = decode(r.title);
    // Vendors often keep the catalog number in the page address rather than the title, so both count.
    const inUrl = new Set(tokensOf(r.url));
    const have = new Set([...tokensOf(title), ...inUrl]);
    const matched = want.filter((t) => have.has(t)).length;
    if (want.length === 0 || matched === 0) return [];
    const { vendor, known } = vendorOf(r.url);
    const exact = matched === want.length;
    // The vendor suffix ("| Bio-Rad") and the catalog number are shown in their own columns.
    const name = title.replace(/^(.*)\s+[|–—-]\s+.{2,40}$/, "$1").replace(/\s*#[A-Z0-9-]{4,18}\b/i, "")
      .replace(/\s*\bcat(?:alog)?\.?\s*(?:no\.?|number)\s*:?\s*[A-Z0-9-]{4,18}\b/i, "").replace(/[™®]/g, "").trim() || title;
    // A catalog number the user typed that is in this page's address is this page's catalog number.
    const typed = query.split(/\s+/).find((w) => w.length >= 5 && /\d/.test(w) && /^[A-Za-z0-9-]+$/.test(w) && inUrl.has(w.toLowerCase())) ?? "";
    const hit: ProductHit = { name, vendor, catalog: catalogIn(title) || typed, size: sizeIn(title), url: r.url, exact };
    return [{ hit, score: (exact ? 100 : 0) + (known ? 80 : 0) + (hit.catalog ? 20 : 0) + (matched / want.length) * 10 }];
  });
  return rows.sort((a, b) => b.score - a.score).slice(0, MAX_HITS).map((r) => r.hit);
}

async function fetchText(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    return { status: response.status, body: await response.text() };
  } finally { clearTimeout(timer); }
}

/** Brave Search. Returns null when there is no key, the quota is used up, or the call fails: the caller falls back. */
async function braveSearch(query: string): Promise<WebResult[] | null> {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return null;
  try {
    const { status, body } = await fetchText(`https://api.search.brave.com/res/v1/web/search?count=20&q=${encodeURIComponent(query)}`,
      { Accept: "application/json", "X-Subscription-Token": key });
    if (status !== 200) return null;
    const rows = (JSON.parse(body) as { web?: { results?: { title?: string; url?: string; description?: string }[] } }).web?.results ?? [];
    return rows.map((r) => ({ title: r.title ?? "", url: r.url ?? "", description: decode(r.description ?? "") }));
  } catch { return null; }
}

/** DuckDuckGo's HTML results page: no key. Unofficial, so it can change or rate-limit without notice. */
export function parseDuckDuckGo(html: string): WebResult[] {
  const links = [...html.matchAll(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
  const snippets = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)];
  return links.flatMap((m, i) => {
    const target = m[1].match(/[?&]uddg=([^&]+)/);
    if (!target) return []; // adverts carry no plain target link
    let url = "";
    try { url = decodeURIComponent(target[1]); } catch { return []; }
    return [{ title: m[2], url, description: decode(snippets[i]?.[1] ?? "") }];
  });
}

async function duckDuckGoSearch(query: string): Promise<WebResult[]> {
  const { status, body } = await fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    { "User-Agent": "Mozilla/5.0 (compatible; LabOS product search)", Accept: "text/html" });
  if (status !== 200) throw new ConvexError("Vendor search is unavailable right now. Try again in a minute, or use the vendor links below.");
  return parseDuckDuckGo(body);
}

/**
 * Ask DeepSeek for catalog numbers and pack sizes the title patterns missed. A value is kept only if that
 * exact text is in the search result, so the model can point at details but cannot make one up.
 */
async function refine(hits: ProductHit[], byUrl: Map<string, WebResult>): Promise<ProductHit[]> {
  const gaps = hits.filter((h) => !h.catalog || !h.size);
  if (!process.env.DEEPSEEK_API_KEY || gaps.length === 0) return hits;
  try {
    const listing = hits.map((h, i) => `${i}. ${decode(byUrl.get(h.url)?.title ?? "")} :: ${byUrl.get(h.url)?.description ?? ""}`).join("\n");
    const text = await callDeepSeek([{ role: "user", content: listing }],
      'Each line is a web search result for a lab product. Reply with only a JSON array of {"i": line number, "catalog": catalog number, "size": pack size}. Copy values exactly as written in the line. Use "" when the line does not state it.', 700);
    const parsed: unknown = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
    if (!Array.isArray(parsed)) return hits;
    const found = new Map<number, { catalog: string; size: string }>();
    for (const row of parsed as { i?: unknown; catalog?: unknown; size?: unknown }[]) {
      if (typeof row?.i === "number") found.set(row.i, { catalog: typeof row.catalog === "string" ? row.catalog.trim() : "", size: typeof row.size === "string" ? row.size.trim() : "" });
    }
    return hits.map((h, i) => {
      const source = byUrl.get(h.url);
      const haystack = `${decode(source?.title ?? "")} ${source?.description ?? ""}`.toLowerCase();
      const stated = (value: string) => value.length > 1 && value.length <= 24 && haystack.includes(value.toLowerCase());
      const extra = found.get(i);
      return { ...h, catalog: h.catalog || (extra && stated(extra.catalog) ? extra.catalog : ""), size: h.size || (extra && stated(extra.size) ? extra.size : "") };
    });
  } catch { return hits; } // refinement is optional: the plain rows are still correct
}

export const search = action({
  args: { token: v.optional(v.string()), query: v.string() },
  returns: v.object({
    provider: v.union(v.literal("brave"), v.literal("duckduckgo")),
    hits: v.array(v.object({ name: v.string(), vendor: v.string(), catalog: v.string(), size: v.string(), url: v.string(), exact: v.boolean() })),
  }),
  handler: async (ctx, { token, query }) => {
    if (!token) throw new ConvexError("Unauthorized");
    const session = await ctx.runQuery(internal.customAuth.getSessionByToken, { token });
    if (!session || session.expires_at < Date.now()) throw new ConvexError("Unauthorized");
    const q = query.trim().replace(/\s+/g, " ");
    if (q.length < 2) throw new ConvexError("Type at least 2 characters to search.");
    if (q.length > MAX_QUERY) throw new ConvexError("That search is too long.");

    const brave = await braveSearch(q);
    const results = brave ?? (await duckDuckGoSearch(q));
    const byUrl = new Map(results.map((r) => [r.url, r] as const));
    const hits = await refine(toHits(q, results), byUrl);
    return { provider: brave ? ("brave" as const) : ("duckduckgo" as const), hits };
  },
});
