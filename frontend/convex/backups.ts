/** Copies of the lab's records as CSV files, made on a schedule and kept for managers to download. */
import { query, mutation } from "./tenant";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import { hasRole, requireRole } from "./authHelper";
import { hitRateLimit } from "./security";
import { emailConfigured } from "./inviteEmail";
import { csvText } from "./csv";
import { scopeDb } from "./tenant";
import type { QueryCtx } from "./_generated/server";

const PLAN = "backup_plan", KEEP = 15, DAY = 86_400_000;
const kind = v.union(v.literal("inventory"), v.literal("samples"), v.literal("orders"));
const pace = v.union(v.literal("never"), v.literal("weekly"), v.literal("monthly"));
type Kind = "inventory" | "samples" | "orders";
type Plan = Record<Kind, "never" | "weekly" | "monthly">;
const KINDS: Kind[] = ["inventory", "samples", "orders"];
const LABEL: Record<Kind, string> = { inventory: "Inventory", samples: "Samples", orders: "Requests and orders" };
const NONE: Plan = { inventory: "never", samples: "never", orders: "never" };
const readPlan = (text?: string): Plan => { try { return { ...NONE, ...(JSON.parse(text ?? "{}") as Partial<Plan>) }; } catch { return NONE; } };

export const overview = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "manager");
    const row = await ctx.db.query("settings").withIndex("by_key", (q) => q.eq("key", PLAN)).first();
    const copies = (await ctx.db.query("lab_backups").collect()).sort((a, b) => b.created_at - a.created_at);
    return {
      plan: readPlan(row?.value), hasEmail: emailConfigured(),
      copies: await Promise.all(copies.map(async (c) => ({ id: c._id, kind: c.kind, name: c.name, rows: c.rows, size: c.size, at: c.created_at, isAutomatic: c.is_automatic, url: await ctx.storage.getUrl(c.storage_id) }))),
    };
  },
});

export const save = mutation({
  args: { token: v.optional(v.string()), plan: v.object({ inventory: pace, samples: pace, orders: pace }) },
  handler: async (ctx, { token, plan }) => {
    await requireRole(ctx, token, "manager");
    const now = Date.now(), value = JSON.stringify(plan);
    const row = await ctx.db.query("settings").withIndex("by_key", (q) => q.eq("key", PLAN)).first();
    if (row) await ctx.db.patch(row._id, { value, updated_at: now });
    else await ctx.db.insert("settings", { key: PLAN, value, category: "backups", label: "Scheduled copies", created_at: now, updated_at: now });
  },
});

export const makeNow = mutation({
  args: { token: v.optional(v.string()), kind },
  handler: async (ctx, a) => {
    await requireRole(ctx, a.token, "manager");
    await hitRateLimit(ctx.db, `backup:${ctx.labId}`, 10, 3_600_000);
    await ctx.scheduler.runAfter(0, internal.backups.make, { lab_id: ctx.labId!, kind: a.kind, is_automatic: false });
  },
});

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("lab_backups") },
  handler: async (ctx, { token, id }) => {
    await requireRole(ctx, token, "manager");
    const c = await ctx.db.get(id);
    if (!c) throw new ConvexError("That copy is gone already.");
    await ctx.storage.delete(c.storage_id);
    await ctx.db.delete(id);
  },
});

/** Daily. Weekly copies are made when the last one is 7 days old, monthly ones once the month changes, so a missed day catches up. */
export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now(), month = new Date(now).toISOString().slice(0, 7);
    for (const s of await ctx.db.query("settings").withIndex("by_key", (q) => q.eq("key", PLAN)).collect()) {
      if (!s.lab_id) continue;
      const plan = readPlan(s.value);
      const made = (await ctx.db.query("lab_backups").withIndex("by_lab", (q) => q.eq("lab_id", s.lab_id)).collect()).filter((c) => c.is_automatic);
      for (const k of KINDS) {
        const last = Math.max(0, ...made.filter((c) => c.kind === k).map((c) => c.created_at));
        const isDue = plan[k] === "weekly" ? now - last > 7 * DAY - 3_600_000 : plan[k] === "monthly" ? new Date(last).toISOString().slice(0, 7) !== month : false;
        if (isDue) await ctx.scheduler.runAfter(0, internal.backups.make, { lab_id: s.lab_id, kind: k, is_automatic: true });
      }
    }
  },
});

export const make = internalAction({
  args: { lab_id: v.id("labs"), kind, is_automatic: v.boolean() },
  handler: async (ctx, a): Promise<void> => {
    const { text, rows }: { text: string; rows: number } = await ctx.runQuery(internal.backups.csv, { lab_id: a.lab_id, kind: a.kind });
    const blob = new Blob(["﻿", text], { type: "text/csv;charset=utf-8" }); // the mark makes Excel read accents correctly
    const storage_id = await ctx.storage.store(blob);
    await ctx.runMutation(internal.backups.keep, { ...a, storage_id, rows, size: blob.size });
  },
});

const day = (t?: number) => (t ? new Date(t).toISOString().slice(0, 10) : "");
const extras = (f?: { label: string; value: string }[]) => (f ?? []).map((x) => `${x.label}: ${x.value}`).join("; ");

// ponytail: one read per table; split into pages if a lab outgrows Convex's read limit (about 16 MB).
export const csv = internalQuery({
  args: { lab_id: v.id("labs"), kind },
  handler: async (ctx, a) => {
    const db = scopeDb(ctx.db, a.lab_id, null) as QueryCtx["db"];
    if (a.kind === "inventory") {
      const rows = await db.query("inventory").collect();
      return { rows: rows.length, text: csvText(["Name", "Vendor", "Catalog number", "Type", "In stock", "Unit", "Minimum", "Location", "Expires", "Unit price", "Barcode", "Safety sheet", "Notes", "Other fields", "Added"],
        rows.map((i) => [i.name, i.supplier, i.catalog_number, i.category, i.quantity, i.unit, i.minimum_quantity, i.location, day(i.expiry_date), i.cost_per_unit, i.barcode, i.sds_url, i.notes, extras(i.custom_fields), day(i.created_at)])) };
    }
    if (a.kind === "samples") {
      const rows = await db.query("samples").collect();
      return { rows: rows.length, text: csvText(["ID", "Name", "Type", "Status", "Storage", "Barcode", "Collected", "Expires", "Description", "Other fields", "Added"],
        rows.map((s) => [s.sample_id, s.name, s.type, s.status, s.location, s.barcode, day(s.collected_at), day(s.expires_at), s.description, extras(s.custom_fields), day(s.created_at)])) };
    }
    const rows = await db.query("reagent_cart").collect();
    const bills = await db.query("cart_invoices").collect();
    const names = new Map((await db.query("users").collect()).map((u) => [u._id as string, u.full_name ?? u.email]));
    return { rows: rows.length, text: csvText(["Item", "Vendor", "Catalog number", "Type", "Quantity", "Unit price", "Total", "Status", "Requested by", "Requested", "Grant", "Project", "Budget code", "Order number", "Ordered", "Confirmation number", "Tracking number", "Shipping", "Received", "Received quantity", "Invoices", "Notes", "Other fields"],
      rows.map((r) => [r.name, r.supplier, r.catalog_number, r.type, r.quantity, r.unit_price, r.unit_price === undefined ? "" : r.unit_price * r.quantity, r.status, names.get(r.user_id), day(r.imported_requested_at ?? r.created_at), r.grant, r.project, r.budget_code, r.po_number, day(r.ordered_at), r.confirmation_number, r.tracking_number, r.shipping_cost, day(r.received_at), r.received_quantity,
        bills.filter((b) => r.po_number && b.po_number === r.po_number).map((b) => b.invoice_number).join(", "), r.notes, extras(r.custom_fields)])) };
  },
});

export const keep = internalMutation({
  args: { lab_id: v.id("labs"), kind, is_automatic: v.boolean(), storage_id: v.id("_storage"), rows: v.number(), size: v.number() },
  handler: async (ctx, a) => {
    const now = Date.now();
    await ctx.db.insert("lab_backups", { ...a, name: `${a.kind}-${day(now)}.csv`, created_at: now });
    const same = (await ctx.db.query("lab_backups").withIndex("by_lab", (q) => q.eq("lab_id", a.lab_id)).collect()).filter((c) => c.kind === a.kind).sort((x, y) => y.created_at - x.created_at);
    for (const old of same.slice(KEEP)) { await ctx.storage.delete(old.storage_id); await ctx.db.delete(old._id); }
    if (!a.is_automatic) return;
    const people = (await ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", a.lab_id)).collect()).filter((u) => u.is_active && hasRole(u.role, "pi") && u.role !== "superadmin");
    const title = "A copy of your records is ready", message = `${LABEL[a.kind]}: ${a.rows} rows. Find it on the Move Data In page, under Copies of your records.`;
    for (const u of people) {
      await ctx.db.insert("notifications", { lab_id: a.lab_id, user_id: u._id, title, message, channel: "in_app", is_read: false, entity_type: "backup", created_at: now });
      if (emailConfigured()) await ctx.scheduler.runAfter(0, internal.alertEmail.send, { to: u.email, name: u.full_name ?? "there", subject: title, sections: [{ title: message, items: [] }] });
    }
  },
});
