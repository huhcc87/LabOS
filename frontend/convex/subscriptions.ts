/**
 * Lab subscriptions: which plan each lab is on (Basic / Pro / Advanced), managed only by super admins.
 * (Plain builders on purpose: the super admin views look across every lab, so they check roles themselves.)
 */
import { query, mutation, internalMutation } from "./_generated/server";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireAuth, requireRole } from "./authHelper";
import { isHub } from "./hubs";
import { graceEndsAt } from "./plans";
import { issueInvoice } from "./invoices";
import { aiUsed, storageUsed } from "./planLimits";
import { PLANS, SUB_STATUSES, BILLING_CYCLES, TRIAL_DAYS, effectivePlan, hubsForSubscription, isPlanId, priceFor, seatLimit } from "./plans";

const DAY = 86_400_000;

export async function subscriptionFor(ctx: QueryCtx, labId: Id<"labs"> | undefined) {
  if (!labId) return null;
  return await ctx.db.query("lab_subscriptions").withIndex("by_lab", (q) => q.eq("lab_id", labId)).first();
}

export async function logEvent(ctx: MutationCtx, labId: Id<"labs">, actor: Id<"users"> | undefined, action: string, summary: string) {
  await ctx.db.insert("subscription_events", { lab_id: labId, actor_id: actor, action, summary, at: Date.now() });
}

const describePlan = (p: { plan: string; status: string; billing_cycle?: string; extra_seats?: number; discount_percent?: number }) => {
  const name = isPlanId(p.plan) ? PLANS[p.plan].name : p.plan;
  return `${name}, ${p.status}${p.billing_cycle === "annual" ? ", annual" : ""}${p.extra_seats ? `, +${p.extra_seats} seats` : ""}${p.discount_percent ? `, ${p.discount_percent}% off` : ""}`;
};

/** A new lab starts on a Pro trial. Called when a super admin creates a lab. */
export async function startTrial(ctx: MutationCtx, labId: Id<"labs">, actor: Id<"users">) {
  const now = Date.now();
  await ctx.db.insert("lab_subscriptions", {
    lab_id: labId, plan: "pro", status: "trialing", current_period_end: now + TRIAL_DAYS * DAY,
    updated_by: actor, updated_at: now,
  });
  await logEvent(ctx, labId, actor, "trial", `Started a ${TRIAL_DAYS}-day Pro trial`);
}

/** The caller's own lab plan and usage, for the header, padlocks and the "Your plan" page. */
export const mine = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const userId = await requireAuth(ctx, token);
    const user = await ctx.db.get(userId);
    if (!user) return null;
    const sub = await subscriptionFor(ctx, user.home_lab_id);
    const eff = effectivePlan(sub);
    const plan = eff ? PLANS[eff] : null;
    // Usage against the plan (capped counts: enough to show a meter without reading a whole table).
    const cap = (n: number | null) => (n === null ? 5000 : n + 1);
    // This builder is not lab-scoped, so count only the caller's own lab.
    const labId = user.home_lab_id;
    const [samples, freezers, people] = labId ? await Promise.all([
      ctx.db.query("samples").withIndex("by_lab", (q) => q.eq("lab_id", labId)).take(cap(plan?.limits.samples ?? null)),
      ctx.db.query("freezers").withIndex("by_lab", (q) => q.eq("lab_id", labId)).take(cap(plan?.limits.freezers ?? null)),
      ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", labId)).collect(),
    ]) : [[], [], []];
    return {
      graceEnds: graceEndsAt(sub),
      tax_percent: sub?.tax_percent ?? 0,
      pending_change: sub?.pending_change ? { kind: sub.pending_change.kind, plan: sub.pending_change.plan ?? null } : null,
      plan: sub && isPlanId(sub.plan) ? sub.plan : null,
      effective: eff,
      trialEnded: !!sub && sub.status === "trialing" && eff === "basic" && sub.plan !== "basic",
      status: sub?.status ?? null,
      billing_cycle: sub?.billing_cycle ?? "monthly",
      extra_seats: sub?.extra_seats ?? 0,
      discount_percent: sub?.discount_percent ?? 0,
      price: sub ? priceFor(sub) : null,
      current_period_end: sub?.current_period_end ?? null,
      hubs: hubsForSubscription(sub) as string[],
      usage: {
        samples: { used: samples.length, limit: plan?.limits.samples ?? null },
        freezers: { used: freezers.length, limit: plan?.limits.freezers ?? null },
        people: { used: people.filter((u) => u.is_active).length, limit: seatLimit(sub) },
        aiCredits: { used: labId ? await aiUsed(ctx, labId) : 0, limit: plan?.limits.aiCredits ?? null },
        storageGb: { used: labId ? Math.round((await storageUsed(ctx, labId)) / 1024 ** 3 * 10) / 10 : 0, limit: plan?.limits.storageGb ?? null },
      },
    };
  },
});

/** Super admin: every lab with its plan, status and how many active people it has against the plan's seats. */
export const list = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "superadmin");
    const [labs, users, subs] = await Promise.all([
      ctx.db.query("labs").collect(), ctx.db.query("users").collect(), ctx.db.query("lab_subscriptions").collect(),
    ]);
    return labs.map((l) => {
      const sub = subs.find((s) => s.lab_id === l._id) ?? null;
      return {
        lab_id: l._id, lab_name: l.name,
        pi: l.pi_user_id ? users.find((u) => u._id === l.pi_user_id)?.full_name ?? null : null,
        people: users.filter((u) => u.home_lab_id === l._id && u.is_active).length,
        plan: sub && isPlanId(sub.plan) ? sub.plan : null, status: sub?.status ?? null,
        seats: seatLimit(sub),
        extra_seats: sub?.extra_seats ?? 0, billing_cycle: sub?.billing_cycle ?? "monthly",
        discount_percent: sub?.discount_percent ?? 0, coupon: sub?.coupon ?? "",
        extra_hubs: sub?.extra_hubs ?? [], blocked_hubs: sub?.blocked_hubs ?? [], tax_percent: sub?.tax_percent ?? 0, custom_price: sub?.custom_price ?? null,
        pending_change: sub?.pending_change ? (sub.pending_change.kind === "cancel" ? "cancel" : `downgrade to ${sub.pending_change.plan ?? ""}`) : null,
        price: sub ? priceFor(sub) : null,
        current_period_end: sub?.current_period_end ?? null, notes: sub?.notes ?? "",
        invoice_reminders: sub?.invoice_reminders !== false,
        updated_at: sub?.updated_at ?? null,
      };
    });
  },
});

/** Super admin: plan mix, expected revenue, trials and recent changes. */
export const stats = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "superadmin");
    const [subs, labs, events] = await Promise.all([
      ctx.db.query("lab_subscriptions").collect(), ctx.db.query("labs").collect(),
      ctx.db.query("subscription_events").withIndex("by_at").order("desc").take(500),
    ]);
    const paying = subs.filter((s) => s.status === "active" || s.status === "past_due");
    const mrr = paying.reduce((sum, s) => sum + priceFor(s).monthly, 0);
    const byPlan = Object.fromEntries((Object.keys(PLANS) as (keyof typeof PLANS)[]).map((id) => [id, subs.filter((s) => s.plan === id && s.status !== "canceled").length]));
    const month = Date.now() - 30 * DAY;
    const recent = events.filter((e) => e.at >= month);
    const trials = subs.filter((s) => s.status === "trialing");
    const converted = recent.filter((e) => e.action === "set" && /active/.test(e.summary) && /trial/.test(e.summary)).length;
    const names = new Map(labs.map((l) => [l._id, l.name]));
    return {
      mrr: Math.round(mrr * 100) / 100, arr: Math.round(mrr * 12 * 100) / 100,
      byPlan, labs: labs.length, noPlan: labs.length - subs.length,
      trialing: trials.length, trialsEndingSoon: trials.filter((s) => s.current_period_end && s.current_period_end < Date.now() + 7 * DAY).length,
      pastDue: subs.filter((s) => s.status === "past_due").length,
      canceledLast30: recent.filter((e) => e.action === "set" && /canceled/.test(e.summary)).length,
      convertedLast30: converted,
      events: events.slice(0, 40).map((e) => ({ id: e._id, lab: names.get(e.lab_id) ?? "(deleted lab)", action: e.action, summary: e.summary, at: e.at })),
    };
  },
});

/** Super admin: put a lab on a plan (or change its status, billing, add-ons, coupon, renewal date, notes). */
export const set = mutation({
  args: {
    token: v.optional(v.string()),
    lab_id: v.id("labs"),
    plan: v.string(),
    status: v.string(),
    seats: v.optional(v.union(v.number(), v.null())),
    extra_hubs: v.optional(v.array(v.string())),
    blocked_hubs: v.optional(v.array(v.string())),
    tax_percent: v.optional(v.number()),
    custom_price: v.optional(v.union(v.number(), v.null())),
    extra_seats: v.optional(v.number()),
    billing_cycle: v.optional(v.string()),
    discount_percent: v.optional(v.number()),
    coupon: v.optional(v.string()),
    current_period_end: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.string()),
    invoice_reminders: v.optional(v.boolean()),
  },
  handler: async (ctx, a) => {
    const me = await requireRole(ctx, a.token, "superadmin");
    if (!isPlanId(a.plan)) throw new ConvexError("Choose Basic, Pro or Advanced");
    if (!(SUB_STATUSES as readonly string[]).includes(a.status)) throw new ConvexError("Unknown status");
    if (a.billing_cycle !== undefined && !(BILLING_CYCLES as readonly string[]).includes(a.billing_cycle)) throw new ConvexError("Billing is monthly or annual");
    if (a.seats !== undefined && a.seats !== null && (!Number.isInteger(a.seats) || a.seats < 1 || a.seats > 10000)) throw new ConvexError("Seats must be a whole number from 1 to 10000");
    if (a.extra_seats !== undefined && (!Number.isInteger(a.extra_seats) || a.extra_seats < 0 || a.extra_seats > 10000)) throw new ConvexError("Extra seats must be a whole number, 0 or more");
    if (a.discount_percent !== undefined && (a.discount_percent < 0 || a.discount_percent > 100)) throw new ConvexError("Discount is 0 to 100 percent");
    if (a.tax_percent !== undefined && (a.tax_percent < 0 || a.tax_percent > 60)) throw new ConvexError("Tax is 0 to 60 percent");
    if (a.custom_price !== undefined && a.custom_price !== null && (!(a.custom_price > 0) || a.custom_price > 1_000_000)) throw new ConvexError("Enter a monthly price above 0");
    if ([...(a.extra_hubs ?? []), ...(a.blocked_hubs ?? [])].some((h) => !isHub(h))) throw new ConvexError("Unknown hub");
    if (!(await ctx.db.get(a.lab_id))) throw new ConvexError("Lab not found");
    const existing = await subscriptionFor(ctx, a.lab_id);
    const row = {
      plan: a.plan, status: a.status, seats: a.seats ?? undefined,
      extra_hubs: a.extra_hubs?.length ? a.extra_hubs : undefined, blocked_hubs: a.blocked_hubs?.length ? a.blocked_hubs : undefined,
      extra_seats: a.extra_seats || undefined, billing_cycle: a.billing_cycle === "annual" ? "annual" : undefined,
      discount_percent: a.discount_percent || undefined, coupon: a.coupon?.trim().slice(0, 40) || undefined,
      current_period_end: a.current_period_end ?? undefined,
      // A changed date or status starts the reminder cycle again.
      reminded_stage: existing && existing.current_period_end === (a.current_period_end ?? undefined) && existing.status === a.status ? existing.reminded_stage : undefined,
      notes: a.notes?.trim().slice(0, 500) || undefined, updated_by: me._id, updated_at: Date.now(),
      tax_percent: a.tax_percent || undefined,
      custom_price: a.custom_price ?? undefined,
      // Payment due starts the grace-period clock; any other status stops it.
      past_due_since: a.status === "past_due" ? (existing?.status === "past_due" ? existing.past_due_since ?? Date.now() : Date.now()) : undefined,
      // Kept from before: warnings already sent and any change the PI scheduled.
      usage_flags: existing?.usage_flags, over_seats_since: existing?.over_seats_since, admin_alerts: existing?.admin_alerts,
      pending_change: existing?.pending_change,
      invoice_reminders: a.invoice_reminders ?? existing?.invoice_reminders,
    };
    if (existing) await ctx.db.replace(existing._id, { lab_id: a.lab_id, ...row });
    else await ctx.db.insert("lab_subscriptions", { lab_id: a.lab_id, ...row });
    const before = existing ? describePlan(existing) : "no plan";
    await logEvent(ctx, a.lab_id, me._id, "set", `${before} → ${describePlan(row)}`);
    // Buying a plan (starting to pay, or moving to another paid plan) issues an invoice, unless one is already open.
    const bought = a.status === "active" && (!existing || existing.status === "trialing" || existing.status === "canceled" || existing.plan !== a.plan);
    if (bought) {
      const open = (await ctx.db.query("invoices").withIndex("by_lab", (q) => q.eq("lab_id", a.lab_id)).collect()).some((i) => i.status === "open");
      if (!open) { try { await issueInvoice(ctx, a.lab_id, me._id); } catch { /* e.g. Enterprise with no price yet: issue it later by hand */ } }
    }
  },
});

/** Super admin: take a lab off any plan (back to "no plan recorded", which keeps every hub open). */
export const clear = mutation({
  args: { token: v.optional(v.string()), lab_id: v.id("labs") },
  handler: async (ctx, { token, lab_id }) => {
    const me = await requireRole(ctx, token, "superadmin");
    const existing = await subscriptionFor(ctx, lab_id);
    if (!existing) return;
    await ctx.db.delete(existing._id);
    await logEvent(ctx, lab_id, me._id, "clear", `${describePlan(existing)} → no plan`);
  },
});

/** Super admin: the change history of one lab. */
export const history = query({
  args: { token: v.optional(v.string()), lab_id: v.id("labs") },
  handler: async (ctx, { token, lab_id }) => {
    await requireRole(ctx, token, "superadmin");
    const rows = await ctx.db.query("subscription_events").withIndex("by_lab", (q) => q.eq("lab_id", lab_id)).order("desc").take(50);
    const names = new Map<string, string>();
    return await Promise.all(rows.map(async (e) => {
      if (e.actor_id && !names.has(e.actor_id)) names.set(e.actor_id, (await ctx.db.get(e.actor_id))?.full_name ?? "Unknown");
      return { id: e._id, action: e.action, summary: e.summary, at: e.at, by: e.actor_id ? names.get(e.actor_id)! : "System" };
    }));
  },
});

// ── Upgrade requests (a PI asks; a super admin answers) ───────────────────

/** A PI or lab admin asks for another plan. */
export const requestPlan = mutation({
  args: { token: v.optional(v.string()), plan: v.string(), note: v.optional(v.string()) },
  handler: async (ctx, { token, plan, note }) => {
    const me = await requireRole(ctx, token, "admin");
    if (!isPlanId(plan)) throw new ConvexError("Choose Basic, Pro or Advanced");
    if (!me.home_lab_id) throw new ConvexError("Your account isn't part of a lab yet");
    const labId = me.home_lab_id;
    const open = await ctx.db.query("upgrade_requests").withIndex("by_lab", (q) => q.eq("lab_id", labId)).collect();
    if (open.some((r) => r.status === "pending")) throw new ConvexError("You already have a request waiting for LabOS to answer");
    await ctx.db.insert("upgrade_requests", { lab_id: labId, requested_by: me._id, plan, note: note?.trim().slice(0, 300) || undefined, status: "pending", created_at: Date.now() });
    await logEvent(ctx, labId, me._id, "request", `Asked for the ${PLANS[plan].name} plan`);
    // Tell every super admin in the app.
    const admins = await ctx.db.query("users").collect();
    const lab = await ctx.db.get(labId);
    for (const u of admins.filter((x) => x.role === "superadmin" && x.is_active)) {
      await ctx.db.insert("notifications", {
        lab_id: u.home_lab_id, user_id: u._id, channel: "in_app", is_read: false, entity_type: "subscription", entity_id: labId, created_at: Date.now(),
        title: "Plan request", message: `${lab?.name ?? "A lab"} asked for the ${PLANS[plan].name} plan.`,
      });
    }
  },
});

export const myRequest = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const me = await requireRole(ctx, token, "admin");
    if (!me.home_lab_id) return null;
    const labId = me.home_lab_id;
    const rows = await ctx.db.query("upgrade_requests").withIndex("by_lab", (q) => q.eq("lab_id", labId)).order("desc").take(1);
    return rows[0] ? { plan: rows[0].plan, status: rows[0].status, created_at: rows[0].created_at } : null;
  },
});

export const pendingRequests = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireRole(ctx, token, "superadmin");
    const rows = await ctx.db.query("upgrade_requests").withIndex("by_status", (q) => q.eq("status", "pending")).collect();
    return await Promise.all(rows.map(async (r) => ({
      id: r._id, lab_id: r.lab_id, lab_name: (await ctx.db.get(r.lab_id))?.name ?? "(deleted lab)", plan: r.plan, note: r.note ?? "",
      by: (await ctx.db.get(r.requested_by))?.full_name ?? "Unknown", at: r.created_at,
    })));
  },
});

/** Super admin: mark a request done (after setting the plan) or declined. */
export const answerRequest = mutation({
  args: { token: v.optional(v.string()), id: v.id("upgrade_requests"), status: v.union(v.literal("done"), v.literal("declined")) },
  handler: async (ctx, { token, id, status }) => {
    const me = await requireRole(ctx, token, "superadmin");
    const r = await ctx.db.get(id);
    if (!r) throw new ConvexError("Request not found");
    await ctx.db.patch(id, { status });
    await logEvent(ctx, r.lab_id, me._id, "request", `Request for ${isPlanId(r.plan) ? PLANS[r.plan].name : r.plan} ${status}`);
    await ctx.db.insert("notifications", {
      lab_id: r.lab_id, user_id: r.requested_by, channel: "in_app", is_read: false, entity_type: "subscription", entity_id: r.lab_id, created_at: Date.now(),
      title: "Plan request answered", message: status === "done" ? "Your plan request was approved. Your new plan is active." : "Your plan request was declined. Contact LabOS for details.",
    });
  },
});

// ── Renewal reminders (daily) ─────────────────────────────────────────────

/** Reminders that carry the renewal invoice (days before an annual plan renews). */
const INVOICE_STAGES = ["30", "20", "10"];

/**
 * Which renewal reminder is due now: "7" and "1" days before, "due" when payment is late, and for paid annual plans
 * "30", "20" and "10" days before (those email the renewal invoice). Each stage is sent once.
 */
export function renewalStage(s: Pick<Doc<"lab_subscriptions">, "status" | "billing_cycle" | "current_period_end">, now: number): string | null {
  if (s.status === "canceled") return null;
  if (s.status === "past_due") return "due";
  if (s.current_period_end === undefined) return null;
  const left = s.current_period_end - now;
  if (left <= DAY && left > -DAY) return "1";
  if (left <= 7 * DAY && left > DAY) return "7";
  if (s.status !== "active" || s.billing_cycle !== "annual") return null;
  if (left <= 10 * DAY && left > 7 * DAY) return "10";
  if (left <= 20 * DAY && left > 10 * DAY) return "20";
  if (left <= 30 * DAY && left > 20 * DAY) return "30";
  return null;
}

/**
 * Email the renewal invoice as a PDF: issued once (due on the renewal date), then re-sent at each invoice stage until
 * it's paid. Skipped when the lab's option is off or the PI asked to cancel or change plan at renewal.
 */
async function sendRenewalInvoice(ctx: MutationCtx, s: Doc<"lab_subscriptions">, pi: Doc<"users">, planName: string, now: number) {
  const renews = s.current_period_end;
  if (s.invoice_reminders === false || s.pending_change || !renews) return;
  const forRenewal = (await ctx.db.query("invoices").withIndex("by_lab", (q) => q.eq("lab_id", s.lab_id)).collect())
    .filter((i) => i.status !== "void" && (i.period_start ?? 0) >= renews - 2 * DAY);
  if (forRenewal.some((i) => i.status === "paid")) return;
  let inv = forRenewal.find((i) => i.status === "open");
  if (!inv) {
    try {
      const made = await issueInvoice(ctx, s.lab_id, undefined, { periodStart: renews, dueAt: renews });
      inv = (await ctx.db.get(made.id))!;
    } catch { return; } // nothing to invoice yet (e.g. Enterprise without an agreed price): the 7- and 1-day reminders still go out
  }
  const when = new Date(renews).toDateString();
  const title = `Renewal invoice ${inv.number}`;
  const message = `Your ${planName} plan renews on ${when}. Invoice ${inv.number} for $${inv.total.toFixed(2)} is due that day. ` +
    `The PDF is attached, and it's also under Admin > Your plan.`;
  await ctx.db.insert("notifications", { lab_id: s.lab_id, user_id: pi._id, channel: "in_app", is_read: false, entity_type: "subscription", entity_id: s.lab_id, created_at: now, title, message });
  await ctx.scheduler.runAfter(0, internal.renewalInvoiceEmail.send, { invoice_id: inv._id, to: pi.email, name: pi.full_name, subject: `LabOS: ${title}`, body: message });
}

/** Remind a lab's PI in the app, and by email when email is set up (see renewalStage for when). */
export const sendRenewalReminders = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const subs = await ctx.db.query("lab_subscriptions").collect();
    for (const s of subs) {
      const stage = renewalStage(s, now);
      if (!stage || s.reminded_stage === stage) continue;
      const lab = await ctx.db.get(s.lab_id);
      const pi = lab?.pi_user_id ? await ctx.db.get(lab.pi_user_id) : null;
      if (!lab || !pi) continue;
      const planName = isPlanId(s.plan) ? PLANS[s.plan].name : s.plan;
      if (INVOICE_STAGES.includes(stage)) {
        await sendRenewalInvoice(ctx, s, pi, planName, now);
        await ctx.db.patch(s._id, { reminded_stage: stage });
        continue;
      }
      const when = s.current_period_end ? new Date(s.current_period_end).toDateString() : "";
      const title = stage === "due" ? "Payment due" : s.status === "trialing" ? "Your LabOS trial is ending" : "Your LabOS plan renews soon";
      const message = stage === "due"
        ? `Payment for your ${planName} plan is due. Contact LabOS to keep your hubs open.`
        : `${s.status === "trialing" ? `Your ${planName} trial ends` : `Your ${planName} plan renews`} on ${when}.`;
      await ctx.db.insert("notifications", { lab_id: s.lab_id, user_id: pi._id, channel: "in_app", is_read: false, entity_type: "subscription", entity_id: s.lab_id, created_at: now, title, message });
      await ctx.scheduler.runAfter(0, internal.subscriptionEmail.sendPlanEmail, { to: pi.email, name: pi.full_name, subject: `LabOS: ${title}`, body: message });
      await ctx.db.patch(s._id, { reminded_stage: stage });
    }
  },
});

export type SubscriptionRow = Doc<"lab_subscriptions">;

// ── Usage warnings (daily) ────────────────────────────────────────────────

/** Tell a lab's PI when people, samples or freezers pass 80% and 100% of the plan. Each warning is sent once until usage drops again. */
export const sendUsageWarnings = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const subs = await ctx.db.query("lab_subscriptions").collect();
    for (const s of subs) {
      const eff = effectivePlan(s);
      if (!eff || s.status === "canceled") continue;
      const lab = await ctx.db.get(s.lab_id);
      const pi = lab?.pi_user_id ? await ctx.db.get(lab.pi_user_id) : null;
      if (!lab || !pi) continue;

      const people = (await ctx.db.query("users").withIndex("by_home_lab", (q) => q.eq("home_lab_id", s.lab_id)).collect()).filter((u) => u.is_active).length;
      const limits: [string, number, number | null][] = [["people", people, seatLimit(s)]];
      for (const kind of ["samples", "freezers"] as const) {
        const cap = PLANS[eff].limits[kind];
        const used = cap === null ? 0 : (await ctx.db.query(kind).withIndex("by_lab", (q) => q.eq("lab_id", s.lab_id)).take(cap + 1)).length;
        limits.push([kind, used, cap]);
      }

      const flags: string[] = [];
      const fresh: string[] = [];
      for (const [kind, used, cap] of limits) {
        if (cap === null || cap === 0) continue;
        const level = used >= cap ? "100" : used >= cap * 0.8 ? "80" : null;
        if (!level) continue;
        const flag = `${kind}:${level}`;
        flags.push(flag);
        if (!(s.usage_flags ?? []).includes(flag)) fresh.push(level === "100" ? `${kind}: all ${cap} used` : `${kind}: ${used} of ${cap} used`);
      }
      if (fresh.length) {
        const title = "You're close to your plan limit";
        const message = `${fresh.join("; ")}. Open Admin > Your plan to ask for a bigger plan.`;
        await ctx.db.insert("notifications", { lab_id: s.lab_id, user_id: pi._id, channel: "in_app", is_read: false, entity_type: "subscription", entity_id: s.lab_id, created_at: now, title, message });
        await ctx.scheduler.runAfter(0, internal.subscriptionEmail.sendPlanEmail, { to: pi.email, name: pi.full_name, subject: `LabOS: ${title}`, body: message });
      }
      if (JSON.stringify(flags) !== JSON.stringify(s.usage_flags ?? [])) await ctx.db.patch(s._id, { usage_flags: flags });
    }
  },
});
