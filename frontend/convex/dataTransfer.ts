/**
 * Moving a lab's data in from another app. The browser reads and checks the exported file; this saves the rows the
 * person approved. Every record an import makes is written down, so the whole import can be undone. Undo leaves
 * alone anything people changed afterwards. Importing a file twice adds nothing the second time.
 */
import { query, mutation, type TenantMutationCtx } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hasRole, hubGuard, limitLeft, requireAuth, requireRole } from "./authHelper";
import { describe as slotPath } from "./freezer";
import { sha256Hex } from "./cryptoSecrets";
import type { Doc, Id } from "./_generated/dataModel";

// Each kind of data needs the hub it lands in, so a plan without Resources can still bring its samples.
const GUARDS: Record<string, ReturnType<typeof hubGuard>> = {
  samples: hubGuard("Sample Hub"), inventory: hubGuard("Resources"), orders: hubGuard("Resources"), equipment: hubGuard("Lab Hub"), notebook: hubGuard("Lab Hub"),
};
const manager = (ctx: any, token: string | undefined, target: string) => {
  if (!GUARDS[target]) throw new ConvexError("Choose what kind of data this is.");
  return GUARDS[target].requireRole(ctx, token, "manager");
};
const MAX_ROWS_PER_CALL = 100;
const UNDO_PER_CALL = 40;

const str = v.optional(v.string());
const num = v.optional(v.number());
const custom_fields = v.optional(v.array(v.object({ label: v.string(), value: v.string() })));
const place = v.object({ freezer: v.string(), shelf: str, rack: str, box: v.string(), position: str, rows: v.number(), cols: v.number(), row: num, col: num, index: num });

const sampleRow = v.object({
  row: v.number(), sample_id: v.string(), auto_id: v.optional(v.boolean()), name: v.string(), type: str, status: v.string(), location: str, quantity: str, unit: str,
  collected: num, expires: num, owner: str, parent: str, barcode: str, temperature: str, notes: str, place: v.optional(place), custom_fields,
});
const inventoryRow = v.object({
  row: v.number(), name: v.string(), catalog_number: str, supplier: str, category: str, quantity: v.number(), unit: str, location: str, minimum_quantity: num,
  cost_per_unit: num, lot: str, expiry_date: num, barcode: str, sds_url: str, hazards: str, notes: str, custom_fields,
});
const orderRow = v.object({
  row: v.number(), name: v.string(), catalog_number: str, supplier: str, quantity: v.number(), unit: str, unit_price: num, status: v.string(), requested_by: str, po_number: str,
  requested_at: num, ordered_at: num, received_at: num, grant: str, project: str, budget_code: str, cas: str, url: str, notes: str, custom_fields,
});
const equipmentRow = v.object({
  row: v.number(), name: v.string(), model: str, serial_number: str, location: str, status: v.string(), last_calibrated: num, next_calibration: num, notes: str, custom_fields,
});
const notebookRow = v.object({ row: v.number(), title: v.string(), content: str, date: num, author: str, tags: str, custom_fields });

type Row = { row: number } & Record<string, any>;
type Made = { table: string; id: string };
type Result = { row: number; state: "added" | "duplicate" | "failed"; note?: string };

const norm = (s?: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const dayOf = (ms?: number) => (ms === undefined ? "" : new Date(ms).toISOString().slice(0, 10));

/** What makes two rows "the same thing" for everything except samples, which go by their ID. */
const keyOf: Record<string, (r: any) => string> = {
  inventory: (r) => [norm(r.name), norm(r.catalog_number), norm(r.supplier), norm(r.location), dayOf(r.expiry_date)].join("|"),
  orders: (r) => [norm(r.name), norm(r.catalog_number), norm(r.supplier), r.quantity ?? "", norm(r.po_number), dayOf(r.requested_at ?? r.ordered_at ?? r.imported_day)].join("|"),
  equipment: (r) => [norm(r.name), norm(r.serial_number), norm(r.location)].join("|"),
  notebook: (r) => [norm(r.title), norm((r.content ?? "").slice(0, 400))].join("|"),
};
const TABLE: Record<string, "samples" | "inventory" | "reagent_cart" | "instruments" | "lab_notebook"> = { samples: "samples", inventory: "inventory", orders: "reagent_cart", equipment: "instruments", notebook: "lab_notebook" };

// ponytail: reads the whole table per call; fine for thousands of rows, needs a stored key and an index past ~20,000.
/** Keys already in the lab before `before` (a creation time), so rows of the running import don't count as duplicates of each other. */
async function existingKeys(ctx: { db: any }, target: string, before = Infinity): Promise<Set<string>> {
  const out = new Set<string>();
  if (target === "notebook") {
    // A saved page has a note about its origin added to it, so compare with what was imported, not with the saved text.
    for (const i of await ctx.db.query("transfer_items").collect()) {
      if (i.key && i._creationTime < before && (await ctx.db.get(i.records[0].id))) out.add(i.key);
    }
    return out;
  }
  for (const d of await ctx.db.query(TABLE[target]).collect()) {
    if (d._creationTime >= before) continue;
    if (target === "orders") out.add(keyOf.orders({ ...d, requested_at: d.imported_requested_at ?? undefined, ordered_at: d.ordered_at }));
    else out.add(keyOf[target](d));
  }
  return out;
}

/** The content of a record, without the parts that change on their own. */
async function fingerprint(doc: Record<string, unknown>): Promise<string> {
  const skip = new Set(["_id", "_creationTime", "lab_id", "updated_at"]);
  return (await sha256Hex(JSON.stringify(Object.keys(doc).filter((k) => !skip.has(k)).sort().map((k) => [k, doc[k]])))).slice(0, 24);
}

async function record(ctx: TenantMutationCtx, batch_id: Id<"transfer_batches">, made: Made[], key?: string) {
  const records = [];
  for (const m of made) records.push({ ...m, fingerprint: await fingerprint((await ctx.db.get(m.id as any)) as any) });
  await ctx.db.insert("transfer_items", { batch_id, records, key });
}

/** A box by its path, making whatever is missing. New freezers count against the lab's plan. */
async function findBox(ctx: TenantMutationCtx, me: Doc<"users">, batch_id: Id<"transfer_batches">, p: any): Promise<Doc<"freezer_boxes"> | string> {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const name = (s: string | undefined, or: string) => (s?.trim() || or).slice(0, 60);
  const now = Date.now();
  const add = async (table: "freezers" | "freezer_shelves" | "freezer_racks" | "freezer_boxes", row: any) => {
    const id = await ctx.db.insert(table, { ...row, created_at: now });
    await record(ctx, batch_id, [{ table, id }]);
    return (await ctx.db.get(id))!;
  };
  let freezer: Doc<"freezers"> | undefined = (await ctx.db.query("freezers").collect()).find((x) => same(x.name, name(p.freezer, "Freezer")));
  if (!freezer) {
    const { left, message } = await limitLeft(ctx, me, "freezers");
    if (left !== null && left <= 0) return message;
    freezer = (await add("freezers", { name: name(p.freezer, "Freezer"), notes: "Made by an import" })) as Doc<"freezers">;
  }
  const racks = await ctx.db.query("freezer_racks").withIndex("by_freezer", (q) => q.eq("freezer_id", freezer!._id)).collect();
  const shelves = await ctx.db.query("freezer_shelves").withIndex("by_freezer", (q) => q.eq("freezer_id", freezer!._id)).collect();
  const named = p.shelf ? shelves.find((s) => same(s.name, name(p.shelf, ""))) : undefined;
  let rack: Doc<"freezer_racks"> | undefined = racks.find((r) => same(r.name, name(p.rack, "Rack 1")) && (!p.shelf || r.shelf_id === named?._id));
  if (!rack) {
    const shelf = named ?? (!p.shelf ? shelves[0] : undefined)
      ?? ((await add("freezer_shelves", { freezer_id: freezer._id, name: name(p.shelf, "Shelf 1"), position: shelves.length })) as Doc<"freezer_shelves">);
    rack = (await add("freezer_racks", { freezer_id: freezer._id, shelf_id: shelf._id, name: name(p.rack, "Rack 1"), position: racks.filter((r) => r.shelf_id === shelf._id).length })) as Doc<"freezer_racks">;
  }
  const boxes = await ctx.db.query("freezer_boxes").withIndex("by_rack", (q) => q.eq("rack_id", rack!._id)).collect();
  const box = boxes.find((b) => same(b.name, name(p.box, "Box")));
  if (box) return box;
  const size = (n: number) => Math.min(26, Math.max(1, Math.floor(n) || 9));
  return (await add("freezer_boxes", { freezer_id: freezer._id, rack_id: rack._id, name: name(p.box, "Box"), rows: size(p.rows), cols: size(p.cols), position: boxes.length })) as Doc<"freezer_boxes">;
}

async function addSample(ctx: TenantMutationCtx, me: Doc<"users">, batch: Doc<"transfer_batches">, r: Row): Promise<Result> {
  const code = r.sample_id.trim();
  if (!code) return { row: r.row, state: "failed", note: "No sample ID" };
  const clash = await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", code)).first();
  if (clash) {
    if (r.auto_id && clash.name !== r.name) return { row: r.row, state: "failed", note: `The new ID ${code} is already used by another sample. Change the ID prefix and import again` };
    return { row: r.row, state: "duplicate", note: `${code} is already in LabOS` };
  }
  const now = Date.now();
  let note: string | undefined;
  let spot: { box: Doc<"freezer_boxes">; row: number; col: number } | undefined;
  let location: string | undefined = r.location;
  if (r.place) {
    const box = await findBox(ctx, me, batch._id, r.place);
    if (typeof box === "string") note = box;
    else {
      const at = r.place.index ? { row: Math.floor((r.place.index - 1) / box.cols), col: (r.place.index - 1) % box.cols } : { row: r.place.row, col: r.place.col };
      if (at.row !== undefined && at.col !== undefined) {
        const label = `${String.fromCharCode(65 + at.row)}${at.col + 1}`;
        const taken = await ctx.db.query("freezer_slots").withIndex("by_box", (q) => q.eq("box_id", box._id).eq("row", at.row!).eq("col", at.col!)).first();
        if (at.row < 0 || at.col < 0 || at.row >= box.rows || at.col >= box.cols) note = `${label} is not in ${box.name} (${box.rows} by ${box.cols}), so it has no position yet`;
        else if (taken) note = `${label} in ${box.name} already has a sample, so it has no position yet`;
        else spot = { box, row: at.row, col: at.col };
      }
    }
  }
  if (note && location) location = `${location} (position not confirmed)`; // the old app's words, not a LabOS position
  const made: Made[] = [];
  if (spot) {
    const slot = await ctx.db.insert("freezer_slots", {
      freezer_id: spot.box.freezer_id, box_id: spot.box._id, row: spot.row, col: spot.col, sample_id: code, label: r.name, sample_type: r.type, owner: r.owner,
      volume: r.quantity ? `${r.quantity} ${r.unit ?? ""}`.trim() : undefined, barcode: r.barcode, expiry_date: r.expires, updated_at: now,
    });
    made.push({ table: "freezer_slots", id: slot });
    location = await slotPath(ctx, (await ctx.db.get(slot))!);
  }
  const meta = { owner: r.owner, quantity: r.quantity, unit: r.unit, temperature: r.temperature, notes: r.notes, parentSampleId: r.parent };
  const id = await ctx.db.insert("samples", {
    sample_id: code, name: r.name.trim() || code, type: r.type, status: r.status, location, collected_at: r.collected, expires_at: r.expires, barcode: r.barcode,
    metadata: JSON.stringify(Object.fromEntries(Object.entries(meta).filter(([, x]) => x))), custom_fields: r.custom_fields, created_at: now, updated_at: now,
  });
  const event = await ctx.db.insert("sample_events", { sample_id: id, event_type: "Imported", description: `Imported from ${batch.source} (${batch.file_name})`, performed_by: me._id, performed_at: now });
  await record(ctx, batch._id, [{ table: "samples", id }, { table: "sample_events", id: event }, ...made]);
  return { row: r.row, state: "added", note };
}

async function addOther(ctx: TenantMutationCtx, me: Doc<"users">, batch: Doc<"transfer_batches">, r: Row, people: Doc<"users">[]): Promise<void> {
  const now = Date.now();
  const { row: _row, custom_fields, ...f } = r;
  const person = (name?: string) => people.find((p) => norm(p.full_name) === norm(name) && norm(name));
  const extra = [...(custom_fields ?? [])];
  const made: Made[] = [];
  if (batch.target === "inventory") {
    const { lot, ...item } = f;
    const id = await ctx.db.insert("inventory", { ...item, category: item.category?.toLowerCase(), custom_fields: extra.length ? extra : undefined, created_by: me._id, created_at: now, updated_at: now } as any);
    made.push({ table: "inventory", id });
    if (lot) made.push({ table: "inventory_lots", id: await ctx.db.insert("inventory_lots", { inventory_id: id, lot_number: lot, expiry_date: item.expiry_date, quantity_received: item.quantity, quantity_remaining: item.quantity, unit: item.unit, location: item.location, supplier: item.supplier, notes: `Imported from ${batch.source}`, received_by: me._id, received_at: now }) });
  } else if (batch.target === "orders") {
    const { requested_by, requested_at, received_at, ...o } = f;
    const who = person(requested_by);
    if (requested_by && !who) extra.push({ label: "Requested by", value: requested_by });
    const id = await ctx.db.insert("reagent_cart", {
      ...o, user_id: who?._id ?? me._id, received_at, received_quantity: o.status === "received" ? o.quantity : undefined, imported_requested_at: requested_at,
      custom_fields: extra.length ? extra : undefined, created_at: requested_at ?? o.ordered_at ?? now,
    } as any);
    made.push({ table: "reagent_cart", id });
  } else if (batch.target === "equipment") {
    made.push({ table: "instruments", id: await ctx.db.insert("instruments", { ...f, custom_fields: extra.length ? extra : undefined, created_at: now, updated_at: now } as any) });
  } else {
    const who = person(f.author);
    const head = [`Imported from ${batch.source}`, f.author && `written by ${f.author}`, f.date && `dated ${dayOf(f.date)}`].filter(Boolean).join(", ");
    const tail = extra.map((x) => `${x.label}: ${x.value}`).join("\n");
    made.push({ table: "lab_notebook", id: await ctx.db.insert("lab_notebook", { title: f.title, content: [`_${head}._`, f.content, tail].filter(Boolean).join("\n\n"), author_id: who?._id ?? me._id, tags: [f.tags, "imported"].filter(Boolean).join(", "), is_locked: false, created_at: f.date ?? now, updated_at: now }) });
  }
  await record(ctx, batch._id, made, batch.target === "notebook" ? keyOf.notebook(r) : undefined);
}

// ── Import ────────────────────────────────────────────────────────────────────

export const start = mutation({
  args: { token: str, source: v.string(), target: v.string(), file_name: v.string(), total_rows: v.number() },
  handler: async (ctx, { token, source, target, file_name, total_rows }) => {
    const me = await manager(ctx, token, target);
    return await ctx.db.insert("transfer_batches", { source: source.slice(0, 80), target, file_name: file_name.slice(0, 200), status: "importing", total_rows, added: 0, duplicates: 0, failed: 0, created_by: me._id, created_at: Date.now() });
  },
});

/** Saves up to 100 checked rows and says what happened to each one. */
export const addRows = mutation({
  args: {
    token: str, batch_id: v.id("transfer_batches"),
    samples: v.optional(v.array(sampleRow)), inventory: v.optional(v.array(inventoryRow)), orders: v.optional(v.array(orderRow)),
    equipment: v.optional(v.array(equipmentRow)), notebook: v.optional(v.array(notebookRow)),
  },
  handler: async (ctx, args) => {
    await requireRole(ctx, args.token, "manager");
    const batch = await ctx.db.get(args.batch_id);
    if (!batch) throw new ConvexError("Import not found.");
    const me = await manager(ctx, args.token, batch.target);
    if (batch.status !== "importing") throw new ConvexError("This import is already finished.");
    const rows = ((args as any)[batch.target] ?? []) as Row[];
    if (rows.length > MAX_ROWS_PER_CALL) throw new ConvexError(`Send at most ${MAX_ROWS_PER_CALL} rows at a time.`);
    const results: Result[] = [];
    if (batch.target === "samples") {
      const limit = await limitLeft(ctx, me, "samples");
      let left = limit.left ?? Infinity;
      for (const r of rows) {
        if (left <= 0) { results.push({ row: r.row, state: "failed", note: limit.message || "Your lab's plan has no room for more samples." }); continue; }
        const res = await addSample(ctx, me, batch, r);
        if (res.state === "added") left--;
        results.push(res);
      }
    } else {
      const have = await existingKeys(ctx, batch.target, batch._creationTime);
      const people = await ctx.db.query("users").collect();
      for (const r of rows) {
        if (have.has(keyOf[batch.target](r))) { results.push({ row: r.row, state: "duplicate", note: `${r.name ?? r.title} is already in LabOS` }); continue; }
        await addOther(ctx, me, batch, r, people);
        results.push({ row: r.row, state: "added" });
      }
    }
    const count = (s: Result["state"]) => results.filter((r) => r.state === s).length;
    await ctx.db.patch(batch._id, { added: batch.added + count("added"), duplicates: batch.duplicates + count("duplicate"), failed: batch.failed + count("failed") });
    return { results };
  },
});

export const finish = mutation({
  args: { token: str, batch_id: v.id("transfer_batches") },
  handler: async (ctx, { token, batch_id }) => {
    const me = await requireRole(ctx, token, "manager");
    const batch = await ctx.db.get(batch_id);
    if (!batch || batch.status !== "importing") return;
    await ctx.db.patch(batch_id, { status: "done", finished_at: Date.now() });
    await ctx.db.insert("audit_logs", { user_id: me._id, action: "import", entity_type: "transfer", entity_id: batch_id, details: `Imported ${batch.added} of ${batch.total_rows} ${batch.target} rows from ${batch.source} (${batch.file_name})`, created_at: Date.now() });
  },
});

/** Which of these rows LabOS already has, so the check screen can say so before anything is saved. */
export const precheck = query({
  args: { token: str, target: v.string(), rows: v.array(v.object({ sample_id: str, name: str, title: str, content: str, catalog_number: str, supplier: str, location: str, expiry_date: num, quantity: num, po_number: str, requested_at: num, ordered_at: num, serial_number: str })) },
  handler: async (ctx, { token, target, rows }) => {
    await manager(ctx, token, target);
    if (rows.length > 500) throw new ConvexError("Check at most 500 rows at a time.");
    if (target === "samples") {
      const out: boolean[] = [];
      for (const r of rows) out.push(!!(await ctx.db.query("samples").withIndex("by_sample_id", (q) => q.eq("sample_id", (r.sample_id ?? "").trim())).first()));
      return out;
    }
    const have = await existingKeys(ctx, target);
    return rows.map((r) => have.has(keyOf[target](r)));
  },
});

/** Offer the move-in popup? Only to someone who can import, while the lab is still nearly empty and has never imported. */
export const shouldOffer = query({
  args: { token: str },
  handler: async (ctx, { token }) => {
    const me = await requireAuth(ctx, token);
    if (!hasRole((await ctx.db.get(me))!.role, "manager")) return false;
    if (await ctx.db.query("transfer_batches").first()) return false;
    return (await ctx.db.query("samples").take(5)).length < 5 && (await ctx.db.query("inventory").take(5)).length < 5;
  },
});

// ── History and undo ──────────────────────────────────────────────────────────

export const history = query({
  args: { token: str },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "manager");
    const rows = await ctx.db.query("transfer_batches").order("desc").take(50);
    const names = new Map((await ctx.db.query("users").collect()).map((u) => [u._id as string, u.full_name]));
    return rows.map((r) => ({ ...r, by: names.get(r.created_by) ?? "Unknown" }));
  },
});

/** Has anyone used or changed this record since it was imported? */
async function isTouched(ctx: TenantMutationCtx, records: Doc<"transfer_items">["records"]): Promise<boolean> {
  const own = new Set(records.map((r) => r.id));
  const others = (rows: { _id: string }[]) => rows.some((x) => !own.has(x._id));
  for (const r of records) {
    const doc = (await ctx.db.get(r.id as any)) as any;
    if (!doc) { if (r.table === records[0].table) continue; return true; }
    if ((await fingerprint(doc)) !== r.fingerprint) return true;
    if (r.table === "samples" && others(await ctx.db.query("sample_events").withIndex("by_sample", (q) => q.eq("sample_id", r.id as Id<"samples">)).take(5))) return true;
    if (r.table === "inventory" && others(await ctx.db.query("inventory_lots").withIndex("by_inventory", (q) => q.eq("inventory_id", r.id as Id<"inventory">)).take(5))) return true;
    if (r.table === "instruments" && (await ctx.db.query("bookings").withIndex("by_instrument", (q) => q.eq("instrument_id", r.id as Id<"instruments">)).first())) return true;
    if (r.table === "freezer_boxes" && (await ctx.db.query("freezer_slots").withIndex("by_box", (q) => q.eq("box_id", r.id as Id<"freezer_boxes">)).first())) return true;
    if (r.table === "freezer_racks" && (await ctx.db.query("freezer_boxes").withIndex("by_rack", (q) => q.eq("rack_id", r.id as Id<"freezer_racks">)).first())) return true;
    if (r.table === "freezer_shelves" && (await ctx.db.query("freezer_racks").withIndex("by_shelf", (q) => q.eq("shelf_id", r.id as Id<"freezer_shelves">)).first())) return true;
    if (r.table === "freezers") {
      const id = r.id as Id<"freezers">;
      if (await ctx.db.query("freezer_shelves").withIndex("by_freezer", (q) => q.eq("freezer_id", id)).first()) return true;
      if (await ctx.db.query("freezer_slots").withIndex("by_freezer", (q) => q.eq("freezer_id", id)).first()) return true;
    }
  }
  return false;
}

/** Takes an import back, newest records first, a few at a time. Call again until `done`. */
export const undo = mutation({
  args: { token: str, batch_id: v.id("transfer_batches") },
  handler: async (ctx, { token, batch_id }) => {
    const me = await requireRole(ctx, token, "manager");
    const batch = await ctx.db.get(batch_id);
    if (!batch) throw new ConvexError("Import not found.");
    if (batch.status === "undone") throw new ConvexError("This import was already undone.");
    const items = (await ctx.db.query("transfer_items").withIndex("by_batch", (q) => q.eq("batch_id", batch_id)).order("desc").filter((q: any) => q.neq(q.field("kept"), true)).take(UNDO_PER_CALL)) as Doc<"transfer_items">[];
    let removed = 0, kept = 0;
    for (const item of items) {
      if (await isTouched(ctx, item.records)) { await ctx.db.patch(item._id, { kept: true }); kept++; continue; }
      for (const r of item.records) if (await ctx.db.get(r.id as any)) await ctx.db.delete(r.id as any);
      await ctx.db.delete(item._id);
      removed++;
    }
    const total = (batch.kept_on_undo ?? 0) + kept;
    const done = items.length < UNDO_PER_CALL;
    // From the first step the import is closed, so nothing can be added to a half-undone one.
    await ctx.db.patch(batch_id, { kept_on_undo: total, status: done ? "undone" : "undoing", undone_at: Date.now() });
    if (done) await ctx.db.insert("audit_logs", { user_id: me._id, action: "undo_import", entity_type: "transfer", entity_id: batch_id, details: `Undid the import of ${batch.file_name} from ${batch.source}; ${total} kept because they were in use or edited`, created_at: Date.now() });
    return { removed, kept: total, done };
  },
});

// ── Saved column matching ─────────────────────────────────────────────────────

export const mappings = query({
  args: { token: str },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "manager");
    return await ctx.db.query("transfer_mappings").collect();
  },
});

export const saveMapping = mutation({
  args: { token: str, source: v.string(), target: v.string(), mapping: v.string() },
  handler: async (ctx, { token, source, target, mapping }) => {
    await requireRole(ctx, token, "manager");
    if (mapping.length > 50_000) throw new ConvexError("Too many columns to remember.");
    const row = (await ctx.db.query("transfer_mappings").collect()).find((m) => m.source === source && m.target === target);
    if (row) await ctx.db.patch(row._id, { mapping, updated_at: Date.now() });
    else await ctx.db.insert("transfer_mappings", { source, target, mapping, updated_at: Date.now() });
  },
});
