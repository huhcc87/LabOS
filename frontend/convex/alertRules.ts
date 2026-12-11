/**
 * Alert rules: what to watch, who to tell, and whether to email. Each matching thing is told once (alert_hits remembers it)
 * and again only after it stopped matching. Freezer alarms come straight from the sensors (see iot.ts).
 */
import { query, mutation, scopeDb } from "./tenant";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { hasRole, hubGuard, requireRole } from "./authHelper";
import { describe } from "./freezer";
import { findMatches, type Match } from "./alertMatch";
import { draftReorder } from "./reorder";
import { emailConfigured } from "./inviteEmail";

const token = v.optional(v.string());
const kind = v.union(v.literal("stock_low"), v.literal("stock_expiry"), v.literal("sample_expiry"), v.literal("calibration"), v.literal("freezer"));
const ruleArgs = v.object({
  name: v.string(), kind, days: v.optional(v.number()), below: v.optional(v.number()), contains: v.optional(v.string()),
  draft_order: v.optional(v.boolean()), critical_only: v.optional(v.boolean()),
  email: v.union(v.literal("none"), v.literal("instant"), v.literal("daily")), user_ids: v.array(v.id("users")), is_active: v.boolean(),
});
const GUARD = { stock_low: hubGuard("Resources"), stock_expiry: hubGuard("Resources"), freezer: hubGuard("Resources"), sample_expiry: hubGuard("Sample Hub"), calibration: hubGuard("Lab Hub") };
const { requireAuth: requireResources } = GUARD.freezer;
const MAX_RULES = 50;
const SHOWN = 5;
const HOUR = 3_600_000;

/** "A (1 left), B (2 left) and 3 more" */
const listing = (items: string[]) => items.slice(0, SHOWN).join(", ") + (items.length > SHOWN ? ` and ${items.length - SHOWN} more` : "");
const lines = (m: Match[]) => m.map((x) => `${x.name} (${x.detail})`);

// ── For managers ──────────────────────────────────────────────────────────

export const list = query({
  args: { token },
  handler: async (ctx, { token: t }) => {
    const me = await requireRole(ctx, t, "manager");
    const people = (await ctx.db.query("users").collect()).filter((u) => u.is_active).map((u) => ({ _id: u._id, name: u.full_name, role: u.role })).sort((a, b) => a.name.localeCompare(b.name));
    const rules = await Promise.all((await ctx.db.query("alert_rules").collect()).map(async (r) => ({
      ...r, matching: (await ctx.db.query("alert_hits").withIndex("by_rule", (q) => q.eq("rule_id", r._id)).collect()).length,
    })));
    return { rules, people, me: me._id, emails: emailConfigured() };
  },
});

/** What a rule would match right now, before it is saved. */
export const preview = query({
  args: { token, rule: ruleArgs },
  handler: async (ctx, { token: t, rule }) => {
    await GUARD[rule.kind].requireRole(ctx, t, "manager");
    const found = await findMatches(ctx, rule, Date.now());
    return { total: found.length, items: found.slice(0, 100) };
  },
});

export const save = mutation({
  args: { token, id: v.optional(v.id("alert_rules")), rule: ruleArgs },
  handler: async (ctx, { token: t, id, rule }) => {
    const me = await GUARD[rule.kind].requireRole(ctx, t, "manager");
    const name = rule.name.trim().slice(0, 80);
    if (!name) throw new ConvexError("Give the rule a name.");
    if (rule.days !== undefined && !(Number.isInteger(rule.days) && rule.days >= 0 && rule.days <= 730)) throw new ConvexError("Days must be between 0 and 730.");
    if (rule.below !== undefined && !(Number.isFinite(rule.below) && rule.below >= 0)) throw new ConvexError("The amount can't be negative.");
    const user_ids = [...new Set(rule.user_ids)];
    if (!user_ids.length) throw new ConvexError("Choose at least one person to tell.");
    for (const u of user_ids) if (!(await ctx.db.get(u))?.is_active) throw new ConvexError("Choose people in your lab only.");
    const data = { ...rule, name, user_ids, contains: rule.contains?.trim().slice(0, 80) || undefined, draft_order: rule.kind === "stock_low" ? rule.draft_order : undefined, updated_at: Date.now() };
    let saved = id;
    if (id) {
      if (!(await ctx.db.get(id))) throw new ConvexError("That rule was deleted.");
      await ctx.db.patch(id, data);
    } else {
      if ((await ctx.db.query("alert_rules").collect()).length >= MAX_RULES) throw new ConvexError(`A lab can have ${MAX_RULES} rules. Delete one first.`);
      saved = await ctx.db.insert("alert_rules", { ...data, created_by: me._id, created_at: Date.now() });
    }
    if (rule.is_active && ctx.labId) await ctx.scheduler.runAfter(0, internal.alertRules.runLab, { lab_id: ctx.labId });
    return saved!;
  },
});

export const remove = mutation({
  args: { token, id: v.id("alert_rules") },
  handler: async (ctx, { token: t, id }) => {
    await requireRole(ctx, t, "manager");
    for (const h of await ctx.db.query("alert_hits").withIndex("by_rule", (q) => q.eq("rule_id", id)).collect()) await ctx.db.delete(h._id);
    await ctx.db.delete(id);
  },
});

// ── The background check ──────────────────────────────────────────────────

async function tell(ctx: MutationCtx, rule: { lab_id?: Id<"labs">; name: string; kind: string; email: string; user_ids: Id<"users">[] }, title: string, message: string, items: string[]) {
  for (const id of rule.user_ids) {
    const u = await ctx.db.get(id);
    if (!u?.is_active || u.home_lab_id !== rule.lab_id) continue; // left the lab since the rule was made
    await ctx.db.insert("notifications", { lab_id: rule.lab_id, user_id: id, channel: "in_app", is_read: false, entity_type: "alert", entity_id: rule.kind, title, message, created_at: Date.now() });
    if (rule.email === "instant" && u.email && emailConfigured()) await ctx.scheduler.runAfter(0, internal.alertEmail.send, { to: u.email, name: u.full_name, subject: title, sections: [{ title: message, items: items.slice(0, 100) }] });
  }
}

async function activeRules(ctx: MutationCtx, lab: Id<"labs">): Promise<Doc<"alert_rules">[]> {
  return (await ctx.db.query("alert_rules").withIndex("by_lab", (q) => q.eq("lab_id", lab)).collect()).filter((r) => r.is_active);
}

/** Every 15 minutes. Each lab runs on its own, so one big lab can't hold up the others. */
export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const lab of await ctx.db.query("labs").collect()) if ((await activeRules(ctx, lab._id)).length) await ctx.scheduler.runAfter(0, internal.alertRules.runLab, { lab_id: lab._id });
  },
});

export const runLab = internalMutation({
  args: { lab_id: v.id("labs") },
  handler: async (ctx, { lab_id }) => {
    const now = Date.now();
    const lab = { db: scopeDb(ctx.db, lab_id, null) } as Pick<MutationCtx, "db">;
    // ponytail: each rule reads its whole table; share the reads between rules if a lab has many rules over thousands of items.
    for (const rule of await activeRules(ctx, lab_id)) {
      if (rule.kind === "freezer") continue;
      const found = await findMatches(lab, rule, now);
      const hits = await ctx.db.query("alert_hits").withIndex("by_rule", (q) => q.eq("rule_id", rule._id)).collect();
      const still = new Set(found.map((m) => m.key)), known = new Set(hits.map((h) => h.key));
      for (const h of hits) if (!still.has(h.key)) await ctx.db.delete(h._id);
      const fresh = found.filter((m) => !known.has(m.key));
      if (!fresh.length) continue;
      for (const m of fresh) await ctx.db.insert("alert_hits", { lab_id, rule_id: rule._id, key: m.key, at: now });
      const drafted = rule.draft_order ? await draftReorder(lab, rule.created_by, fresh.map((m) => m.key as Id<"inventory">), `Drafted by the alert rule "${rule.name}"`, rule.below) : 0;
      await tell(ctx, rule, `${rule.name}: ${fresh.length} new`, `${listing(lines(fresh))}.${drafted ? ` ${drafted} ${drafted === 1 ? "order is" : "orders are"} waiting for approval.` : ""}`, lines(fresh));
    }
  },
});

/** Once a day: one email per person with everything their daily rules match now. Nothing is sent when nothing matches. */
export const digest = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!emailConfigured()) return;
    for (const lab of await ctx.db.query("labs").collect()) if ((await activeRules(ctx, lab._id)).some((r) => r.email === "daily")) await ctx.scheduler.runAfter(0, internal.alertRules.digestLab, { lab_id: lab._id });
  },
});

export const digestLab = internalMutation({
  args: { lab_id: v.id("labs") },
  handler: async (ctx, { lab_id }) => {
    const lab = { db: scopeDb(ctx.db, lab_id, null) } as Pick<MutationCtx, "db">;
    const mail = new Map<Id<"users">, { title: string; items: string[] }[]>();
    for (const rule of await activeRules(ctx, lab_id)) {
      if (rule.email !== "daily" || rule.kind === "freezer") continue;
      const found = await findMatches(lab, rule, Date.now());
      if (found.length) for (const u of rule.user_ids) mail.set(u, [...(mail.get(u) ?? []), { title: `${rule.name} (${found.length})`, items: lines(found).slice(0, 100) }]);
    }
    for (const [id, sections] of mail) {
      const u = await ctx.db.get(id);
      if (u?.is_active && u.email && u.home_lab_id === lab_id) await ctx.scheduler.runAfter(0, internal.alertEmail.send, { to: u.email, name: u.full_name, subject: "Your LabOS daily summary", sections });
    }
  },
});

// ── Freezer alarms ────────────────────────────────────────────────────────

/**
 * Called by iot.ts when a sensor raises an alert. Tells the people in the lab's freezer rules, or the managers about
 * critical alarms when the lab has no such rule. The same problem is repeated hourly while it is critical and nobody has answered it.
 */
export async function freezerAlarm(ctx: MutationCtx, sensor: Doc<"iot_sensors">, a: { kind: string; severity: string; message: string; at: number }): Promise<void> {
  const lab_id = sensor.lab_id;
  if (!lab_id) return;
  const rank = a.severity === "critical" ? 2 : 1;
  const told = sensor.told;
  if (told && told.kind === a.kind && told.rank >= rank) {
    const recent = await ctx.db.query("iot_alerts").withIndex("by_sensor", (q) => q.eq("sensor_id", sensor._id)).order("desc").take(50);
    const answered = recent.some((r) => r.is_acknowledged && (r.acknowledged_at ?? 0) >= told.at);
    if (a.at - told.at < (rank === 2 && a.kind !== "offline" && !answered ? HOUR : 24 * HOUR)) return;
  }
  const rules = (await ctx.db.query("alert_rules").withIndex("by_lab", (q) => q.eq("lab_id", lab_id)).collect()).filter((r) => r.kind === "freezer");
  const freezer = sensor.freezer_id ? await ctx.db.get(sensor.freezer_id) : null;
  const want = (r: Doc<"alert_rules">) => {
    const word = r.contains?.toLowerCase();
    return r.is_active && (rank === 2 || !r.critical_only) && (!word || [sensor.name, freezer?.name, sensor.location].some((f) => f?.toLowerCase().includes(word)));
  };
  const managers = async () => (await ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", lab_id)).collect()).filter((u) => u.is_active && hasRole(u.role, "manager")).map((u) => u._id);
  const targets = rules.length ? rules.filter(want) : rank === 2 ? [{ lab_id, name: "Freezer alarm", kind: "freezer", email: "instant", user_ids: await managers() }] : [];
  if (!targets.length) return;
  await ctx.db.patch(sensor._id, { told: { kind: a.kind, rank, at: a.at } });
  const held = freezer ? (await ctx.db.query("freezer_slots").withIndex("by_freezer", (q) => q.eq("freezer_id", freezer._id)).collect()).map((s) => s.sample_id || s.label).filter((x): x is string => !!x) : [];
  const risk = held.length ? ` ${held.length} ${held.length === 1 ? "sample" : "samples"} in ${freezer!.name} ${held.length === 1 ? "is" : "are"} at risk: ${listing(held)}.` : "";
  const seen = new Set<Id<"users">>();
  for (const r of targets) {
    const user_ids = r.user_ids.filter((u) => !seen.has(u));
    user_ids.forEach((u) => seen.add(u));
    await tell(ctx, { ...r, user_ids }, `${a.severity === "critical" ? "Act now" : "Check"}: ${freezer?.name ?? sensor.name}`, `${a.message}${risk}`, held);
  }
}

/** Everything in one freezer, and other freezers at a similar temperature that have room. */
export const atRisk = query({
  args: { token, freezer_id: v.id("freezers") },
  handler: async (ctx, { token: t, freezer_id }) => {
    await requireResources(ctx, t);
    const freezer = await ctx.db.get(freezer_id);
    if (!freezer) throw new ConvexError("Freezer not found");
    const boxPath = new Map<string, string>(); // a box's path is looked up once, not once per sample
    const samples = [];
    for (const s of await ctx.db.query("freezer_slots").withIndex("by_freezer", (q) => q.eq("freezer_id", freezer_id)).collect()) {
      if (!s.sample_id && !s.label) continue;
      const key = s.box_id ?? "";
      if (!boxPath.has(key)) boxPath.set(key, (await describe(ctx, s)).split(" › ").slice(1, -1).join(" › "));
      samples.push({ id: s.sample_id || s.label!, type: s.sample_type ?? "", owner: s.owner ?? "", volume: s.volume ?? "", place: s.box_id ? `${boxPath.get(key)} › ${String.fromCharCode(65 + s.row)}${s.col + 1}` : "" });
    }
    const backups = [];
    for (const f of await ctx.db.query("freezers").collect()) {
      if (f._id === freezer_id || f.temperature === undefined || freezer.temperature === undefined || Math.abs(f.temperature - freezer.temperature) > 15) continue;
      const room = (await ctx.db.query("freezer_boxes").withIndex("by_freezer", (q) => q.eq("freezer_id", f._id)).collect()).reduce((n, b) => n + b.rows * b.cols, 0);
      const used = (await ctx.db.query("freezer_slots").withIndex("by_freezer", (q) => q.eq("freezer_id", f._id)).collect()).length;
      if (room > used) backups.push({ name: f.name, temperature: f.temperature, free: room - used });
    }
    return { freezer: freezer.name, samples: samples.sort((a, b) => a.place.localeCompare(b.place, undefined, { numeric: true })), backups: backups.sort((a, b) => b.free - a.free) };
  },
});
