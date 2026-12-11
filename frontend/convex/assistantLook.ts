/**
 * Finds the lab records that answer a question. Plain helpers used by assistant.ts: no AI here.
 * Every read goes through a lab-scoped ctx.db, and only through the hubs this person may open.
 * People appear as codes ({P1}) so the text can be sent to an AI provider without anyone's name in it.
 */
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { assertHub, assertPlan } from "./authHelper";
import type { Hub } from "./hubs";
import { DAY, findMatches, when } from "./alertMatch";
import { describe } from "./freezer";

type Db = Pick<QueryCtx, "db">;
export interface Fact { id: string; type: string; title: string; line: string; page: string }
interface Group { label: string; total: number; facts: Fact[] }
export interface Look {
  facts: Fact[]; groups: { label: string; total: number; from: number; count: number }[]; counts: string[]; terms: string[]; me: string;
  /** Swaps names for codes. First names only in what the person typed: in records "Grant" or "May" is usually not a person. */
  hide: (text: string, firstNames?: boolean) => string;
  /** Puts the names back. */
  show: (text: string) => string;
}

const CAP = 4000; // ponytail: rows read per table; a lab with more needs a search index on samples and stock
const PER_GROUP = 25;
const OPEN_ORDER = ["pending", "approved", "ordered"];
const GONE = ["cancelled", "rejected", "no_show"];

const STOP = new Set(("a about add all am an and any are as ask at available be been before book booked booking bookings but by can check checked close could count counted day days did do does due each expire expired expires expiring find for from free get give go good had has have help here how i if in into is it item items its just know lab last left list long look low lowest make many me meeting meetings month months more most much my need needed needs next no not now number of off on or order ordered orders our out over overdue please put record records reorder report reserve reserved run running sample samples say see short should show so some soon stock still supplies take tell than that the their them then there these they this those time to today tomorrow total under until up us use used using want was we week weeks were what whats when where which who whose why will with would year you your anything everything task tasks thing things instrument instruments protocol protocols sop sops inventory reagent reagents calibration calibrated incident incidents alert alerts alarm alarms experiment experiments entry entries notebook").split(" "));

/** The words worth searching for. */
export function termsOf(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.\-/]*/gu) ?? [];
  return [...new Set(words.map((w) => w.replace(/[.\-/]+$/, "")).filter((w) => !STOP.has(w) && (w.length > 2 || /\d/.test(w))))].slice(0, 12);
}

/** "in 2 weeks" in a question, as days. */
const daysIn = (q: string): number => {
  const m = /(\d+)\s*(day|week|month)/.exec(q);
  if (m) return Math.min(730, Number(m[1]) * ({ day: 1, week: 7, month: 30 } as const)[m[2] as "day" | "week" | "month"]);
  return /this week|next week/.test(q) ? 7 : 30;
};

export async function look(ctx: Db, user: Doc<"users">, question: string, tz: string, now: number): Promise<Look> {
  const q = question.toLowerCase();
  const terms = termsOf(question);
  const hubs = new Map<Hub, boolean>();
  for (const hub of ["Resources", "Sample Hub", "Lab Hub", "Safety & Quality"] as Hub[]) {
    try { assertHub(user, hub); await assertPlan(ctx as QueryCtx, user, hub); hubs.set(hub, true); } catch { hubs.set(hub, false); }
  }
  const may = (hub: Hub) => hubs.get(hub)!;
  const names = new Map((await ctx.db.query("users").take(1000)).map((u) => [u._id as string, u.full_name]));
  const codes = new Map<string, string>();
  const who = (id?: string, name?: string) => {
    const n = (id && names.get(id)) || name || "someone";
    if (!codes.has(n)) codes.set(n, `{P${codes.size + 1}}`);
    return codes.get(n)!;
  };
  const me = who(user._id, user.full_name);
  const at = (ms: number) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
  const clock = (ms: number) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(ms);
  const bits = (...x: (string | false | undefined | null)[]) => x.filter(Boolean).join(", ");
  const has = (text: string, term: string) => (term.length > 2 ? text.includes(term) : new RegExp(`(^|[^a-z0-9])${term}([^a-z0-9]|$)`).test(text));

  // ── One line per kind of record ──
  const stock = (i: Doc<"inventory">): Fact => ({ id: i._id, type: "Stock", title: i.name, page: "inventory", line: bits(`${i.quantity} left${i.unit ? ` (${i.unit})` : ""}`, i.minimum_quantity !== undefined && `minimum ${i.minimum_quantity}`, i.location && `kept in ${i.location}`, i.supplier && `from ${i.supplier}`, i.catalog_number && `cat. ${i.catalog_number}`, i.expiry_date !== undefined && `expires ${when(i.expiry_date, now)}`) });
  const sample = (s: Doc<"samples">): Fact => ({ id: s._id, type: "Sample", title: s.sample_id, page: "samples", line: bits(s.name !== s.sample_id && s.name, s.type, s.status, s.location && `in ${s.location}`, s.expires_at !== undefined && `expires ${when(s.expires_at, now)}`) });
  const instrument = (i: Doc<"instruments">): Fact => ({ id: i._id, type: "Instrument", title: i.name, page: "bookings", line: bits(i.model, i.status, i.location && `in ${i.location}`, i.next_calibration !== undefined && `calibration due ${when(i.next_calibration, now)}`) });
  const order = (r: Doc<"reagent_cart">): Fact => ({ id: r._id, type: "Order", title: r.name, page: "requests", line: bits(`${r.quantity}${r.unit ? ` ${r.unit}` : ""}`, r.status === "pending" ? "waiting for approval" : r.status, r.supplier && `from ${r.supplier}`, `asked for by ${who(r.user_id)} ${when(r.created_at, now)}`) });
  const task = (t: Doc<"tasks">): Fact => ({ id: t._id, type: "Task", title: t.title, page: "tasks", line: bits(t.status.replace(/_/g, " "), t.assigned_to && `for ${who(t.assigned_to)}`, t.due_date !== undefined && `due ${when(t.due_date, now)}`, t.priority && `${t.priority} priority`) });

  const read = {
    stock: may("Resources") ? await ctx.db.query("inventory").take(CAP) : [],
    samples: may("Sample Hub") ? await ctx.db.query("samples").take(CAP) : [],
    instruments: may("Lab Hub") ? (await ctx.db.query("instruments").take(CAP)).filter((i) => i.status !== "retired") : [],
    orders: may("Resources") ? await ctx.db.query("reagent_cart").order("desc").take(500) : [],
    tasks: await ctx.db.query("tasks").order("desc").take(1000),
    freezers: may("Sample Hub") ? await ctx.db.query("freezers").take(200) : [],
  };
  const groups: Group[] = [];
  /** `strict`: "who booked the confocal" must not answer with bookings of other instruments. */
  const group = (label: (n: number) => string, all: Fact[], strict = false) => {
    const named = all.filter((f) => terms.some((t) => has(`${f.title} ${f.line}`.toLowerCase(), t)));
    const facts = named.length ? named : strict && terms.length ? [] : all;
    groups.push({ label: `${label(facts.length)}${strict && terms.length && !facts.length ? ` matching "${terms.join(" ")}"` : ""}`, total: facts.length, facts: facts.slice(0, PER_GROUP) });
  };
  const many = (n: number, one: string, more = `${one}s`) => `${n || "No"} ${n === 1 ? one : more}`;

  // ── Topics: lists people ask for without naming a record ──
  const stockById = new Map(read.stock.map((i) => [i._id as string, i]));
  const sampleById = new Map(read.samples.map((s) => [s._id as string, s]));
  if (may("Resources") && /\blow\b|run(ning)? out|re-?order|out of stock|short of|shortage/.test(q)) {
    const low = await findMatches(ctx, { kind: "stock_low", below: 0 }, now);
    group((n) => `${many(n, "item")} at or under the minimum`, low.map((m) => stock(stockById.get(m.key) ?? ({ _id: m.key, name: m.name } as never))));
  }
  if (/expir|out of date|shelf life/.test(q)) {
    const days = daysIn(q), soon = `expired or expiring within ${days} days`;
    if (may("Resources")) group((n) => `${many(n, "stock item")} ${soon}`, (await findMatches(ctx, { kind: "stock_expiry", days }, now)).map((m) => ({ id: m.key, type: "Stock", title: m.name, line: m.detail, page: "inventory" })));
    if (may("Sample Hub")) group((n) => `${many(n, "sample")} ${soon}`, (await findMatches(ctx, { kind: "sample_expiry", days }, now)).map((m) => sample(sampleById.get(m.key)!)).filter(Boolean));
  }
  if (may("Lab Hub") && /calibrat/.test(q)) group((n) => `${many(n, "instrument")} due for calibration`, (await findMatches(ctx, { kind: "calibration", days: daysIn(q) }, now)).map((m) => ({ id: m.key, type: "Instrument", title: m.name, line: m.detail, page: "equipment" })));
  if (may("Lab Hub") && /\bbook|reserv|availab|\bfree\b|who has|who is using|schedule/.test(q)) {
    const label = new Map(read.instruments.map((i) => [i._id as string, i.name]));
    const coming = (await ctx.db.query("bookings").withIndex("by_start", (x) => x.gte("start_time", now - 14 * DAY)).take(1000)).filter((b) => b.end_time > now && b.start_time < now + 30 * DAY && !GONE.includes(b.status) && label.has(b.instrument_id));
    group((n) => `${many(n, "booking")} coming up`, coming.sort((a, b) => a.start_time - b.start_time).map((b) => ({ id: b._id, type: "Booking", title: label.get(b.instrument_id)!, page: "bookings", line: bits(`${at(b.start_time)} to ${b.end_time - b.start_time < DAY ? clock(b.end_time) : at(b.end_time)}`, `${who(b.user_id, b.person_name)}`, b.status === "pending_approval" && "waiting for approval") })), true);
  }
  if (may("Sample Hub") && /check(ed)?.?out|who has|overdue|due back|\btaken\b/.test(q)) {
    const out = (await ctx.db.query("sample_checkouts").withIndex("by_status", (x) => x.eq("status", "out")).take(500)).filter((c) => sampleById.get(c.sample_id)?.status === "checked out");
    group((n) => `${many(n, "sample")} checked out`, out.map((c) => ({ id: c.sample_id, type: "Sample", title: sampleById.get(c.sample_id)!.sample_id, page: "samples", line: bits(`with ${who(c.user_id)}`, `${c.due_at < now ? "was due" : "due"} back ${at(c.due_at)}`, c.purpose) })), true);
  }
  if (may("Resources") && /\border|request|purchas|deliver|arriv/.test(q)) group((n) => `${many(n, "open order")}`, read.orders.filter((r) => OPEN_ORDER.includes(r.status)).map(order), true);
  if (/\btasks?\b|to.?do\b|assigned|overdue|my work/.test(q)) {
    const open = read.tasks.filter((t) => !["completed", "cancelled", "done"].includes(t.status) && (!/\bmy\b|\bme\b|\bi\b/.test(q) || t.assigned_to === user._id || (!t.assigned_to && t.created_by === user._id)) && (!/overdue/.test(q) || (t.due_date ?? now) < now));
    group((n) => `${many(n, /overdue/.test(q) ? "overdue task" : "open task")}`, open.sort((a, b) => (a.due_date ?? 9e15) - (b.due_date ?? 9e15)).map(task), true);
  }
  if (may("Resources") && /meeting|huddle|calendar/.test(q)) {
    const next = (await ctx.db.query("meetings").order("desc").take(500)).filter((m) => m.scheduled_at > now && m.status !== "cancelled").sort((a, b) => a.scheduled_at - b.scheduled_at);
    group((n) => `${many(n, "meeting")} coming up`, next.map((m) => ({ id: m._id, type: "Meeting", title: m.title, page: "lab-meetings", line: bits(at(m.scheduled_at), m.location) })));
  }
  if (may("Resources") && /alarm|\balerts?\b|sensor|temperature/.test(q)) {
    const open = (await ctx.db.query("iot_alerts").order("desc").take(300)).filter((a) => !a.is_acknowledged);
    group((n) => `${many(n, "open sensor alert")}`, open.map((a) => ({ id: a._id, type: "Alert", title: a.message, page: "iot-dashboard", line: bits(a.severity, at(a.created_at)) })));
  }
  if (may("Safety & Quality") && /incident|accident|spill|safety/.test(q)) {
    const open = (await ctx.db.query("incidents").order("desc").take(300)).filter((i) => !["closed", "resolved"].includes(i.status));
    group((n) => `${many(n, "open incident")}`, open.map((i) => ({ id: i._id, type: "Incident", title: i.title, page: "incidents", line: bits(i.severity, i.status, i.location) })));
  }

  // ── Records the question names ──
  if (terms.length) {
    const hit = (...fields: (string | undefined)[]) => { const text = fields.filter(Boolean).join(" ").toLowerCase(); return terms.filter((t) => has(text, t)); };
    const found: { fact: () => Fact; hits: string[] }[] = [
      ...read.samples.map((s) => ({ fact: () => sample(s), hits: hit(s.sample_id, s.name, s.type, s.location, s.barcode) })),
      ...read.stock.map((i) => ({ fact: () => stock(i), hits: hit(i.name, i.catalog_number, i.supplier, i.category, i.location, i.barcode, i.notes, ...(i.custom_fields ?? []).map((c) => c.value)) })),
      ...read.instruments.map((i) => ({ fact: () => instrument(i), hits: hit(i.name, i.model, i.location) })),
      ...read.freezers.map((f) => ({ fact: (): Fact => ({ id: f._id, type: "Freezer", title: f.name, page: "storage-map", line: bits(f.temperature !== undefined && `${f.temperature} °C`, f.location) }), hits: hit(f.name, f.location) })),
      ...read.orders.map((r) => ({ fact: () => order(r), hits: hit(r.name, r.catalog_number, r.supplier) })),
      ...read.tasks.map((t) => ({ fact: () => task(t), hits: hit(t.title, t.description) })),
    ].filter((f) => f.hits.length);
    const words = terms.join(" ");
    if (may("Lab Hub")) {
      for (const p of await ctx.db.query("protocols").withSearchIndex("search_title", (x) => x.search("title", words)).take(8)) found.push({ fact: () => ({ id: p._id, type: "Protocol", title: p.title, page: "protocols", line: bits(`version ${p.version}`, p.status) }), hits: hit(p.title) });
      for (const p of await ctx.db.query("sops").withSearchIndex("search_title", (x) => x.search("title", words)).take(8)) found.push({ fact: () => ({ id: p._id, type: "SOP", title: p.title, page: "sops", line: bits(`version ${p.version}`, p.status) }), hits: hit(p.title) });
      for (const e of await ctx.db.query("lab_notebook").withSearchIndex("search_title", (x) => x.search("title", words)).take(8)) found.push({ fact: () => ({ id: e._id, type: "Notebook", title: e.title, page: "lab-notebook", line: bits(`by ${who(e.author_id)}`, at(e.created_at), e.signed_at ? "signed" : "not signed") }), hits: hit(e.title) });
    }
    // The records that mention the most of the question, plus any for a word those don't cover.
    const most = Math.max(0, ...found.map((f) => f.hits.length));
    const covered = new Set(found.filter((f) => f.hits.length === most).flatMap((f) => f.hits));
    const keep = found.filter((f) => f.hits.length && (f.hits.length === most || f.hits.some((h) => !covered.has(h))));
    const shown = new Set(groups.flatMap((g) => g.facts.map((f) => f.id)));
    const facts = keep.map((f) => f.fact()).filter((f) => !shown.has(f.id));
    if (facts.length) groups.push({ label: `${many(facts.length, "record")} matching "${words}"`, total: facts.length, facts: facts.slice(0, PER_GROUP) });
  }

  // Exact freezer places, looked up once and only for the samples being shown.
  const shownSamples = groups.flatMap((g) => g.facts).filter((f) => f.type === "Sample");
  if (shownSamples.length) {
    const slots = new Map((await ctx.db.query("freezer_slots").take(CAP)).filter((s) => s.sample_id).map((s) => [s.sample_id!, s]));
    for (const f of shownSamples) { const s = slots.get(f.title); if (s) f.line = bits(f.line, `place ${await describe(ctx as QueryCtx, s)}`); }
  }

  const plus = (rows: unknown[], cap = CAP) => `${rows.length}${rows.length === cap ? "+" : ""}`;
  const counts = ([
    [/sample/, may("Sample Hub") && read.samples, "sample", "samples"], [/freezer/, may("Sample Hub") && read.freezers, "freezer", "freezers"],
    [/stock|inventor|reagent|item/, may("Resources") && read.stock, "stock item", "stock items"], [/instrument|equipment/, may("Lab Hub") && read.instruments, "instrument", "instruments"],
    [/order|request/, may("Resources") && read.orders.filter((r) => OPEN_ORDER.includes(r.status)), "open order", "open orders"],
    [/task/, read.tasks.filter((t) => !["completed", "cancelled", "done"].includes(t.status)), "open task", "open tasks"],
  ] as [RegExp, unknown[] | false, string, string][]).filter((c): c is [RegExp, unknown[], string, string] => !!c[1]);
  const asked = counts.filter(([re]) => re.test(q));
  let from = 0;
  return {
    facts: groups.flatMap((g) => g.facts),
    groups: groups.map((g) => ({ label: g.label, total: g.total, from: (from += g.facts.length) - g.facts.length, count: g.facts.length })),
    counts: (asked.length ? asked : counts).map(([, rows, one, more]) => `${plus(rows)} ${rows.length === 1 ? one : more}`),
    terms, me,
    hide: (text, firstNames = false) => {
      let out = text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "(email)");
      for (const [id, name] of names) {
        const first = name.split(/\s+/)[0];
        for (const n of firstNames && first.length > 2 ? [name, first] : [name]) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), () => who(id));
      }
      return out;
    },
    show: (text) => [...codes].reduce((out, [name, code]) => out.split(code).join(name), text),
  };
}

/** The answer LabOS gives by itself, with [n] pointing at the records. */
export function plainAnswer(l: Look, question: string): string {
  const total = `You have ${l.counts.join(", ").replace(/, ([^,]*)$/, " and $1")}.`;
  const wantsTotals = /how many|\btotal|overview|summary/.test(question.toLowerCase());
  if (!l.groups.length) {
    if (wantsTotals && !l.terms.length) return total;
    if (l.terms.length) return `I couldn't find anything in LabOS matching "${l.terms.join(" ")}". Try a name, a sample ID or a catalog number.`;
    return `${total} Ask me what is running low, what expires soon, who booked an instrument, where a sample is, or say "order 2 ethanol" or "remind me to…".`;
  }
  return l.groups.map((g) => {
    const shown = l.facts.slice(g.from, g.from + Math.min(8, g.count));
    const more = g.total - shown.length;
    return `**${g.label}**\n${shown.map((f, i) => `${f.title}: ${f.line} [${g.from + i + 1}]`).join("\n")}${more > 0 ? `\nand ${more} more` : ""}`;
  }).join("\n\n");
}

export type RawAction = { kind?: unknown; record?: unknown; name?: unknown; title?: unknown; quantity?: unknown; due_in_days?: unknown; hours?: unknown; start?: unknown; purpose?: unknown };

/** Plain commands LabOS understands without any AI: "order 4 ethanol", "remind me to… tomorrow", "check out S-1 for 3 hours". */
export function command(question: string): { action: RawAction; find?: string; findIn?: "Stock" | "Sample" } | null {
  const q = question.trim().replace(/^(please|can you|could you)\s+/i, "").replace(/[.?!]+$/, "");
  let m = /^(?:re-?order|order|buy|request)\s+(?:(\d+(?:\.\d+)?)\s*(?:x|×|of|more)?\s+)?(?:more\s+)?(.{2,80})$/i.exec(q);
  if (m && !/^(status|list|history|that|which|who|from)\b/i.test(m[2])) return { action: { kind: "order", quantity: Number(m[1] ?? 1), name: m[2] }, find: m[2], findIn: "Stock" };
  m = /^(?:remind me to|(?:add|create|make)(?: a)?(?: new)? task(?: to)?:?)\s+(.{2,200})$/i.exec(q);
  if (m) {
    const d = /\s+(?:(today)|(tomorrow)|in (\d+) days?|(next week))$/i.exec(m[1]);
    return { action: { kind: "task", title: d ? m[1].slice(0, d.index) : m[1], due_in_days: !d ? undefined : d[1] ? 0 : d[2] ? 1 : d[4] ? 7 : Number(d[3]) } };
  }
  m = /^check ?out\s+(?:sample\s+)?(\S{1,60})(?:\s+for\s+(\d+(?:\.\d+)?)\s*(hour|day)s?)?$/i.exec(q);
  if (m) return { action: { kind: "checkout", hours: m[2] ? Number(m[2]) * (m[3].toLowerCase() === "day" ? 24 : 1) : 4 }, find: m[1], findIn: "Sample" };
  return null;
}
