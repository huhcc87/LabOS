/**
 * Lab branding (white-label) and a data export for support or for a lab that is leaving.
 * (Plain builders on purpose: the export looks across a whole lab, so it checks roles itself.)
 */
import { query, mutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireRole } from "./authHelper";

/** A lab's PI / admin (or a super admin inside that lab) sets the name and logo shown in the app. */
export const setBranding = mutation({
  args: { token: v.optional(v.string()), brand_name: v.string(), logo_url: v.string() },
  handler: async (ctx, { token, brand_name, logo_url }) => {
    const me = await requireRole(ctx, token, "admin");
    const labId = me.role === "superadmin" ? me.active_lab_id ?? me.home_lab_id : me.home_lab_id;
    if (!labId) throw new ConvexError("Your account isn't part of a lab yet");
    const logo = logo_url.trim();
    if (logo && !/^https:\/\/[^\s"'<>]+$/i.test(logo)) throw new ConvexError("The logo must be an https link to an image");
    if (logo.length > 500) throw new ConvexError("That logo link is too long");
    await ctx.db.patch(labId, { brand_name: brand_name.trim().slice(0, 60) || undefined, logo_url: logo || undefined });
  },
});

/** The caller's lab branding, for the settings form. */
export const myBranding = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const me = await requireRole(ctx, token, "admin");
    const labId = me.role === "superadmin" ? me.active_lab_id ?? me.home_lab_id : me.home_lab_id;
    const lab = labId ? await ctx.db.get(labId) : null;
    return lab ? { lab_name: lab.name, brand_name: lab.brand_name ?? "", logo_url: lab.logo_url ?? "" } : null;
  },
});

const EXPORT_TABLES = [
  "samples", "sample_events", "sample_projects", "sample_labels", "freezers", "freezer_shelves", "freezer_racks", "freezer_boxes", "freezer_slots",
  "inventory", "protocols", "instruments", "bookings", "tasks", "sops", "incidents", "training", "suppliers", "purchase_orders",
] as const;
const EXPORT_LIMIT = 2000;

/** Super admin: the main records of one lab as JSON, with counts. Each table stops at 2000 rows (and says so). */
export const exportLab = query({
  args: { token: v.optional(v.string()), lab_id: v.id("labs") },
  handler: async (ctx, { token, lab_id }) => {
    await requireRole(ctx, token, "superadmin");
    const lab = await ctx.db.get(lab_id);
    if (!lab) throw new ConvexError("Lab not found");
    const tables: Record<string, unknown[]> = {};
    const truncated: string[] = [];
    for (const t of EXPORT_TABLES) {
      const rows = await ctx.db.query(t).withIndex("by_lab", (q) => q.eq("lab_id", lab_id)).take(EXPORT_LIMIT + 1);
      if (rows.length > EXPORT_LIMIT) { truncated.push(t); rows.pop(); }
      tables[t] = rows;
    }
    const people = (await ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", lab_id)).collect())
      .map((u) => ({ email: u.email, full_name: u.full_name, role: u.role, is_active: u.is_active }));
    return {
      lab: { id: lab._id, name: lab.name, created_at: lab.created_at }, exported_at: Date.now(), people, truncated,
      counts: Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, rows.length])), tables,
    };
  },
});
