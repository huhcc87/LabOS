/**
 * Subscription operations beyond the basics: changes at renewal, a preview of what a downgrade costs, referral codes,
 * billing details, reports, bulk actions and alerts to super admins.
 * (Plain builders on purpose: these look across labs, so they check roles themselves.)
 */
import { query, mutation, internalMutation } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireRole } from "./authHelper";
import { PLANS, PLAN_IDS, effectivePlan, graceEndsAt, isPlanId, planRank, previewDowngrade, priceFor, seatLimit } from "./plans";
import { logEvent, subscriptionFor } from "./subscriptions";

const DAY = 86_400_000;

/** The lab the caller belongs to (a PI or lab admin acting for their own lab). */
async function myLab(ctx: MutationCtx | { db: MutationCtx["db"] }, userHome: Id<"labs"> | undefined) {
  if (!userHome) throw new ConvexError("Your account isn't part of a lab yet");
  return userHome;
}

async function usageOf(ctx: { db: QueryCtx["db"] }, labId: Id<"labs">) {
  const [samples, freezers, people] = await Promise.all([
    ctx.db.query("samples").withIndex("by_lab", (q) => q.eq("lab_id", labId)).take(100_000),
    ctx.db.query("freezers").withIndex("by_lab", (q) => q.eq("lab_id", labId)).take(10_000),
    ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", labId)).collect(),
  ]);
  return { samples: samples.length, freezers: freezers.length, people: people.filter((u) => u.is_active).length };
}

async function notifyPi(ctx: MutationCtx, labId: Id<"labs">, title: string, message: string) {
  const lab = await ctx.db.get(labId);
  const pi = lab?.pi_user_id ? await ctx.db.get(lab.pi_user_id) : null;
  if (!lab || !pi) return;
  await ctx.db.insert("notifications", { lab_id: labId, user_id: pi._id, channel: "in_app", is_read: false, entity_type: "subscription", entity_id: labId, created_at: Date.now(), title, message });
  await ctx.scheduler.runAfter(0, internal.subscriptionEmail.sendPlanEmail, { to: pi.email, name: pi.full_name, subject: `LabOS: ${title}`, body: message });
}

async function notifySuperAdmins(ctx: MutationCtx, title: string, message: string, labId: Id<"labs">) {
  const everyone = await ctx.db.query("users").collect();
  for (const u of everyone.filter((x) => x.role === "superadmin" && x.is_active)) {
    await ctx.db.insert("notifications", { lab_id: u.home_lab_id, user_id: u._id, channel: "in_app", is_read: false, entity_type: "subscription", entity_id: labId, created_at: Date.now(), title, message });
    await ctx.scheduler.runAfter(0, internal.subscriptionEmail.sendPlanEmail, { to: u.email, name: u.full_name, subject: `LabOS: ${title}`, body: message });
  }
}

// ── Cancel or downgrade at renewal, with a preview ────────────────────────

/** What moving to another plan would change, for the confirmation screen. */
export const previewChange = query({
  args: { token: v.optional(v.string()), plan: v.string() },
  handler: async (ctx, { token, plan }) => {
    const me = await requireRole(ctx, token, "admin");
    if (!isPlanId(plan) || !me.home_lab_id) throw new ConvexError("Choose Basic, Pro or Advanced");
    const usage = await usageOf(ctx, me.home_lab_id);
    const sub = await subscriptionFor(ctx, me.home_lab_id);
    const current = effectivePlan(sub);
    const lostHubs = current ? PLANS[current].hubs.filter((h) => !PLANS[plan].hubs.includes(h)) : [];
    return { ...previewDowngrade(plan, usage), lostHubs, usage };
  },
});

/** A PI or lab admin schedules a cancel or a downgrade for the end of the paid period. */
export const scheduleChange = mutation({
  args: { token: v.optional(v.string()), kind: v.union(v.literal("cancel"), v.literal("downgrade")), plan: v.optional(v.string()) },
  handler: async (ctx, { token, kind, plan }) => {
    const me = await requireRole(ctx, token, "admin");
    const labId = await myLab(ctx, me.home_lab_id);
    const sub = await subscriptionFor(ctx, labId);
    if (!sub || !isPlanId(sub.plan)) throw new ConvexError("Your lab has no plan to change");
    if (kind === "downgrade") {
      if (!plan || !isPlanId(plan) || planRank(plan) >= planRank(sub.plan)) throw new ConvexError("Choose a cheaper plan to downgrade to");
    }
    await ctx.db.patch(sub._id, { pending_change: { kind, plan: kind === "downgrade" ? plan : undefined, requested_by: me._id, requested_at: Date.now() }, updated_at: Date.now() });
    const end = sub.current_period_end ? new Date(sub.current_period_end).toDateString() : "the end of the period";
    await logEvent(ctx, labId, me._id, "request", kind === "cancel" ? `Scheduled cancel on ${end}` : `Scheduled downgrade to ${PLANS[plan as keyof typeof PLANS].name} on ${end}`);
    await notifySuperAdmins(ctx, "Plan change scheduled", `${(await ctx.db.get(labId))?.name ?? "A lab"} scheduled a ${kind}${plan ? ` to ${PLANS[plan as keyof typeof PLANS].name}` : ""} for ${end}.`, labId);
  },
});

export const clearChange = mutation({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const me = await requireRole(ctx, token, "admin");
    const labId = await myLab(ctx, me.home_lab_id);
    const sub = await subscriptionFor(ctx, labId);
    if (!sub?.pending_change) return;
    await ctx.db.patch(sub._id, { pending_change: undefined, updated_at: Date.now() });
    await logEvent(ctx, labId, me._id, "request", "Cancelled the scheduled plan change");
  },
});

/** Daily: apply scheduled cancels and downgrades once the paid period has ended. */
export const applyScheduledChanges = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const s of await ctx.db.query("lab_subscriptions").collect()) {
      if (!s.pending_change || !s.current_period_end || s.current_period_end > now) continue;
      const labName = (await ctx.db.get(s.lab_id))?.name ?? "a lab";
      if (s.pending_change.kind === "cancel") {
        await ctx.db.patch(s._id, { status: "canceled", pending_change: undefined, past_due_since: undefined, updated_at: now });
        await logEvent(ctx, s.lab_id, undefined, "set", "Canceled at the end of the period (scheduled by the lab)");
        await notifyPi(ctx, s.lab_id, "Your LabOS subscription has ended", "As you asked, your plan ended. Contact LabOS any time to start again.");
      } else if (s.pending_change.plan && isPlanId(s.pending_change.plan)) {
        const to = s.pending_change.plan;
        await ctx.db.patch(s._id, { plan: to, extra_hubs: undefined, blocked_hubs: undefined, pending_change: undefined, usage_flags: undefined, updated_at: now });
        await logEvent(ctx, s.lab_id, undefined, "downgrade", `Downgraded to ${PLANS[to].name} at the end of the period (scheduled by the lab)`);
        await notifyPi(ctx, s.lab_id, "Your plan changed", `Your lab is now on the ${PLANS[to].name} plan, as you scheduled.`);
      }
      await notifySuperAdmins(ctx, "Scheduled plan change applied", `${labName}: ${s.pending_change.kind}${s.pending_change.plan ? ` to ${s.pending_change.plan}` : ""} took effect.`, s.lab_id);
    }
  },
});

// ── Referral codes ────────────────────────────────────────────────────────

/** A lab's referral code (made the first time it is asked for). */
export const myReferral = mutation({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const me = await requireRole(ctx, token, "admin");
    const labId = await myLab(ctx, me.home_lab_id);
    const lab = await ctx.db.get(labId);
    if (!lab) throw new ConvexError("Lab not found");
    if (lab.referral_code) return lab.referral_code;
    const slug = lab.name.replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase() || "LAB";
    const code = `${slug}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    await ctx.db.patch(labId, { referral_code: code });
    return code;
  },
});

/** Super admin: a new lab signed up with another lab's code. Both labs get a free month. */
export const redeemReferral = mutation({
  args: { token: v.optional(v.string()), lab_id: v.id("labs"), code: v.string() },
  handler: async (ctx, { token, lab_id, code }) => {
    const me = await requireRole(ctx, token, "superadmin");
    const clean = code.trim().toUpperCase();
    const labs = await ctx.db.query("labs").collect();
    const referrer = labs.find((l) => l.referral_code === clean);
    const lab = labs.find((l) => l._id === lab_id);
    if (!lab) throw new ConvexError("Lab not found");
    if (!referrer) throw new ConvexError("No lab has that referral code");
    if (referrer._id === lab._id) throw new ConvexError("A lab can't refer itself");
    if (lab.referred_by) throw new ConvexError("This lab already used a referral code");
    let given = 0;
    for (const target of [referrer._id, lab._id]) {
      const sub = await subscriptionFor(ctx, target);
      if (!sub) continue;
      const base = Math.max(sub.current_period_end ?? 0, Date.now());
      await ctx.db.patch(sub._id, { current_period_end: base + 30 * DAY, reminded_stage: undefined, updated_at: Date.now() });
      await logEvent(ctx, target, me._id, "set", `Referral ${clean}: one free month`);
      await notifyPi(ctx, target, "A free month from a referral", `Your plan was extended by 30 days (referral ${clean}).`);
      given++;
    }
    await ctx.db.patch(lab._id, { referred_by: referrer._id });
    return { extended: given };
  },
});

// ── Billing details and tax ───────────────────────────────────────────────

export const myBilling = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const me = await requireRole(ctx, token, "admin");
    const lab = me.home_lab_id ? await ctx.db.get(me.home_lab_id) : null;
    const sub = me.home_lab_id ? await subscriptionFor(ctx, me.home_lab_id) : null;
    return lab ? { name: lab.billing_name ?? "", address: lab.billing_address ?? "", tax_id: lab.tax_id ?? "", tax_percent: sub?.tax_percent ?? 0 } : null;
  },
});

export const setBilling = mutation({
  args: { token: v.optional(v.string()), name: v.string(), address: v.string(), tax_id: v.string() },
  handler: async (ctx, { token, name, address, tax_id }) => {
    const me = await requireRole(ctx, token, "admin");
    const labId = await myLab(ctx, me.home_lab_id);
    await ctx.db.patch(labId, { billing_name: name.trim().slice(0, 100) || undefined, billing_address: address.trim().slice(0, 300) || undefined, tax_id: tax_id.trim().slice(0, 40) || undefined });
  },
});

// ── Reports (super admin) ─────────────────────────────────────────────────

/** Revenue by month, who is overdue, and who left recently. */
export const reports = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "superadmin");
    const now = new Date();
    const months: { key: string; label: string; revenue: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleString("en", { month: "short" }), revenue: 0 });
    }
    const payments = await ctx.db.query("subscription_payments").withIndex("by_paid_at").order("desc").take(5000);
    for (const p of payments) {
      if (p.voided) continue;
      const d = new Date(p.paid_at);
      const m = months.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`);
      if (m) m.revenue += p.amount;
    }
    const [subs, labs, events] = await Promise.all([
      ctx.db.query("lab_subscriptions").collect(), ctx.db.query("labs").collect(), ctx.db.query("subscription_events").withIndex("by_at").order("desc").take(1000),
    ]);
    const names = new Map(labs.map((l) => [l._id, l.name]));
    const overdue = subs.filter((s) => s.status === "past_due" || (s.status === "active" && s.current_period_end && s.current_period_end < Date.now()))
      .map((s) => ({ lab_id: s.lab_id, lab: names.get(s.lab_id) ?? "(deleted lab)", status: s.status, due: s.current_period_end ?? null, graceEnds: graceEndsAt(s), amount: priceFor(s).billed }));
    const ninety = Date.now() - 90 * DAY;
    const churn = events.filter((e) => e.at >= ninety && /canceled/.test(e.summary) && !/→ .*, canceled.*→/.test(e.summary))
      .map((e) => ({ lab: names.get(e.lab_id) ?? "(deleted lab)", at: e.at, summary: e.summary }));
    const mix = PLAN_IDS.map((id) => ({ plan: PLANS[id].name, labs: subs.filter((s) => s.plan === id && s.status !== "canceled").length }));
    return { months: months.map((m) => ({ label: m.label, revenue: Math.round(m.revenue * 100) / 100 })), overdue, churn: churn.slice(0, 30), mix };
  },
});

/** Super admin: remind every overdue lab's PI (in-app and email). */
export const remindOverdue = mutation({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "superadmin");
    let sent = 0;
    for (const s of await ctx.db.query("lab_subscriptions").collect()) {
      if (s.status !== "past_due" && !(s.status === "active" && s.current_period_end && s.current_period_end < Date.now())) continue;
      const name = isPlanId(s.plan) ? PLANS[s.plan].name : s.plan;
      await notifyPi(ctx, s.lab_id, "Payment reminder", `Your ${name} plan payment is overdue. Please pay to keep your hubs open.`);
      sent++;
    }
    return { sent };
  },
});

// ── Bulk actions (super admin) ────────────────────────────────────────────

export const bulkApply = mutation({
  args: {
    token: v.optional(v.string()),
    lab_ids: v.array(v.id("labs")),
    action: v.union(v.literal("plan"), v.literal("extend"), v.literal("remind")),
    plan: v.optional(v.string()),
    days: v.optional(v.number()),
  },
  handler: async (ctx, { token, lab_ids, action, plan, days }) => {
    const me = await requireRole(ctx, token, "superadmin");
    if (lab_ids.length === 0 || lab_ids.length > 100) throw new ConvexError("Pick between 1 and 100 labs");
    if (action === "plan" && (!plan || !isPlanId(plan))) throw new ConvexError("Choose a plan");
    if (action === "extend" && (!days || !Number.isInteger(days) || days < 1 || days > 366)) throw new ConvexError("Days must be a whole number from 1 to 366");
    let done = 0;
    for (const labId of lab_ids) {
      const sub = await subscriptionFor(ctx, labId);
      if (action === "plan") {
        const now = Date.now();
        if (sub) await ctx.db.patch(sub._id, { plan: plan!, updated_by: me._id, updated_at: now });
        else await ctx.db.insert("lab_subscriptions", { lab_id: labId, plan: plan!, status: "active", updated_by: me._id, updated_at: now });
        await logEvent(ctx, labId, me._id, "set", `Moved to ${PLANS[plan as keyof typeof PLANS].name} (bulk)`);
        done++;
      } else if (action === "extend" && sub) {
        await ctx.db.patch(sub._id, { current_period_end: Math.max(sub.current_period_end ?? 0, Date.now()) + days! * DAY, reminded_stage: undefined, updated_by: me._id, updated_at: Date.now() });
        await logEvent(ctx, labId, me._id, "set", `Extended by ${days} days (bulk)`);
        done++;
      } else if (action === "remind" && sub) {
        await notifyPi(ctx, labId, "Plan reminder", `A reminder about your ${isPlanId(sub.plan) ? PLANS[sub.plan].name : ""} plan from LabOS.`);
        done++;
      }
    }
    return { done };
  },
});

// ── Alerts to super admins (daily) ────────────────────────────────────────

/** Tell super admins early: a lab over its seats for a week, a trial ending soon, a grace period about to end. */
export const alertSuperAdmins = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const s of await ctx.db.query("lab_subscriptions").collect()) {
      if (s.status === "canceled") continue;
      const labName = (await ctx.db.get(s.lab_id))?.name ?? "A lab";
      const sent = new Set(s.admin_alerts ?? []);
      const next = new Set<string>();
      const raise = async (flag: string, title: string, message: string) => {
        next.add(flag);
        if (!sent.has(flag)) await notifySuperAdmins(ctx, title, message, s.lab_id);
      };

      // Over seats for more than a week.
      const limit = seatLimit(s);
      const people = (await ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", s.lab_id)).collect()).filter((u) => u.is_active).length;
      let overSince = s.over_seats_since;
      if (limit !== null && people > limit) { overSince = overSince ?? now; if (now - overSince > 7 * DAY) await raise("seats", "Lab over its seats", `${labName} has ${people} people on a plan with ${limit} seats, for over a week.`); }
      else overSince = undefined;

      if (s.status === "trialing" && s.current_period_end && s.current_period_end - now < 3 * DAY && s.current_period_end > now) await raise("trial", "Trial ending soon", `${labName}'s trial ends ${new Date(s.current_period_end).toDateString()}.`);
      const grace = graceEndsAt(s);
      if (grace !== null && grace > now && grace - now < 2 * DAY) await raise("grace", "Grace period ending", `${labName}'s hubs lock ${new Date(grace).toDateString()} unless payment is recorded.`);

      const flags = [...next];
      if (overSince !== s.over_seats_since || JSON.stringify(flags) !== JSON.stringify(s.admin_alerts ?? [])) await ctx.db.patch(s._id, { over_seats_since: overSince, admin_alerts: flags });
    }
  },
});
