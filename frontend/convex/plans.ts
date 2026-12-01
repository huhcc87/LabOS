/**
 * Subscription plans. A lab is on one plan; the plan decides which hubs the lab can open, how many active people
 * it includes, and how much it can store. Shared by the Convex functions (enforcement) and the frontend
 * (pricing table, padlocks, meters) so both agree.
 *
 * Price is per lab per month, in US dollars. Payments are recorded by a super admin for now
 * (ponytail: no automatic card charging yet; add Stripe Billing when the domain and Stripe products exist).
 */
import { HUBS, type Hub } from "./hubs";

export const PLAN_IDS = ["basic", "pro", "advanced", "enterprise"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface Plan {
  id: PlanId;
  name: string;
  price: number;           // USD per lab per month (Enterprise: set per lab by a super admin)
  custom?: boolean;        // price agreed per customer
  seats: number | null;    // active people included; null = unlimited
  limits: {                // null = unlimited
    samples: number | null;
    freezers: number | null;
    aiCredits: number | null; // AI requests per month (grant drafting, assistant, meeting summaries)
    storageGb: number | null; // files, experiment data and meeting recordings
  };
  auditDays: number | null;  // how far back the audit trail can be viewed; null = all of it
  recording: boolean;        // video meeting recording
  apiKeys: boolean;          // browser extension and API keys
  support: string;
  hubs: Hub[];
  features: string[];      // what the pricing table lists
}

export const PLANS: Record<PlanId, Plan> = {
  basic: {
    id: "basic", name: "Basic", price: 100, seats: 5,
    limits: { samples: 500, freezers: 2, aiCredits: 20, storageGb: 5 },
    auditDays: 30, recording: false, apiKeys: false, support: "Email support, reply within 3 working days",
    hubs: ["Lab Hub", "Sample Hub"],
    features: [
      "Protocols, SOPs and lab notebook",
      "Experiments and instrument booking",
      "Samples, projects and chain of custody",
      "Freezer / biobank map and expiry reminders",
      "QR / barcode labels and scanning",
      "Up to 5 active people, 500 samples, 2 freezers",
      "20 AI requests a month, 5 GB of files",
      "Audit trail: last 30 days",
      "Email support (3 working days)",
    ],
  },
  pro: {
    id: "pro", name: "Pro", price: 150, seats: 15,
    limits: { samples: 5000, freezers: 10, aiCredits: 200, storageGb: 50 },
    auditDays: 365, recording: true, apiKeys: true, support: "Email support, reply within 1 working day",
    hubs: ["Lab Hub", "Sample Hub", "Resources", "Safety & Quality"],
    features: [
      "Everything in Basic",
      "Inventory, receiving and reagent ordering",
      "Vendor product search and shared vendors",
      "IoT sensors and freezer temperature alerts",
      "Video lab meetings with notes and recording",
      "Safety, compliance, CAPA and training records",
      "Browser extension and API keys",
      "Up to 15 active people, 5,000 samples, 10 freezers",
      "200 AI requests a month, 50 GB of files",
      "Audit trail: last 12 months",
      "Email support (1 working day)",
    ],
  },
  advanced: {
    id: "advanced", name: "Advanced", price: 200, seats: null,
    limits: { samples: null, freezers: null, aiCredits: 1000, storageGb: 500 },
    auditDays: null, recording: true, apiKeys: true, support: "Priority support and a named contact",
    hubs: [...HUBS],
    features: [
      "Everything in Pro",
      "Grant Hub: AI-assisted grant writing",
      "Grant budgets, deadlines and biosketches",
      "Reports and analytics across the lab",
      "SOP and protocol sharing with collaborator labs",
      "Unlimited people, samples and freezers",
      "1,000 AI requests a month, 500 GB of files",
      "Full audit trail history",
      "Priority support and a named contact",
    ],
  },
  enterprise: {
    id: "enterprise", name: "Enterprise", price: 0, custom: true, seats: null,
    limits: { samples: null, freezers: null, aiCredits: null, storageGb: null },
    auditDays: null, recording: true, apiKeys: true, support: "Dedicated support, onboarding and data import included",
    hubs: [...HUBS],
    features: [
      "Everything in Advanced",
      "For hospitals, institutes and companies",
      "Unlimited AI requests and storage",
      "Onboarding call and data import included",
      "Signed agreement and invoicing",
      "Dedicated support contact",
    ],
  },
};

export const SUB_STATUSES = ["trialing", "active", "past_due", "canceled"] as const;
export type SubStatus = (typeof SUB_STATUSES)[number];
export const BILLING_CYCLES = ["monthly", "annual"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

/** A new lab starts on a Pro trial this long; if nobody pays it falls back to Basic. */
export const TRIAL_DAYS = 14;
/** Annual billing pays for 10 months and gets 12. */
export const ANNUAL_MONTHS_BILLED = 10;
/** Add-on: each extra person beyond the plan's seats, per month. */
export const EXTRA_SEAT_PRICE = 10;

export const isPlanId = (p: string): p is PlanId => (PLAN_IDS as readonly string[]).includes(p);

interface SubLike { plan: string; status: string; current_period_end?: number | null; extra_hubs?: string[] | null; blocked_hubs?: string[] | null }

/**
 * What a lab actually gets right now. A trial that has run out and was never paid falls back to Basic;
 * a lab with no plan recorded is untouched (existing labs aren't locked out until a super admin assigns one).
 */
export function effectivePlan(sub: SubLike | null | undefined, now = Date.now()): PlanId | null {
  if (!sub || !isPlanId(sub.plan)) return null;
  if (sub.status === "trialing" && sub.current_period_end && sub.current_period_end < now) return "basic";
  return sub.plan;
}

/** A lab that hasn't paid keeps full access this long, with a countdown, before its hubs lock. */
export const GRACE_DAYS = 7;
const DAY_MS = 86_400_000;

/** When a "payment due" lab's grace period ends (null if not past due or no start time recorded). */
export function graceEndsAt(sub: { status: string; past_due_since?: number | null } | null | undefined): number | null {
  return sub && sub.status === "past_due" && sub.past_due_since ? sub.past_due_since + GRACE_DAYS * DAY_MS : null;
}

/** Hubs a lab may open. A canceled subscription, or a payment-due one past its grace period, opens nothing. */
export function hubsForSubscription(sub: (SubLike & { past_due_since?: number | null }) | null | undefined, now = Date.now()): Hub[] {
  if (!sub) return [...HUBS];
  if (sub.status === "canceled") return [];
  const grace = graceEndsAt(sub);
  if (grace !== null && grace < now) return [];
  const id = effectivePlan(sub, now);
  if (!id) return [...HUBS];
  // A super admin can switch single hubs on (a favour, a trial) or off for one lab; the rest follows the plan.
  const extra = sub.extra_hubs ?? [];
  const blocked = sub.blocked_hubs ?? [];
  return HUBS.filter((h) => (PLANS[id].hubs.includes(h) || extra.includes(h)) && !blocked.includes(h));
}

/** People allowed: the plan's seats (or an override) plus any paid extra seats; null = unlimited. */
export function seatLimit(sub: (SubLike & { seats?: number | null; extra_seats?: number | null }) | null | undefined, now = Date.now()): number | null {
  const id = effectivePlan(sub, now);
  if (!sub || !id) return null;
  const base = sub.seats ?? PLANS[id].seats;
  return base === null ? null : base + (sub.extra_seats ?? 0);
}

/** What a lab pays: the plan, add-on seats, annual discount and any coupon. */
export function priceFor(sub: { plan: string; billing_cycle?: string | null; extra_seats?: number | null; discount_percent?: number | null; custom_price?: number | null }) {
  if (!isPlanId(sub.plan)) return { monthly: 0, billed: 0, cycle: "monthly" as BillingCycle };
  const cycle: BillingCycle = sub.billing_cycle === "annual" ? "annual" : "monthly";
  // Enterprise (or any agreed deal) uses the monthly price a super admin entered for that lab.
  const base = sub.custom_price ?? PLANS[sub.plan].price;
  const list = base + (sub.extra_seats ?? 0) * EXTRA_SEAT_PRICE;
  const off = 1 - Math.min(100, Math.max(0, sub.discount_percent ?? 0)) / 100;
  const monthly = Math.round(list * off * 100) / 100;
  const billed = cycle === "annual" ? Math.round(monthly * ANNUAL_MONTHS_BILLED * 100) / 100 : monthly;
  return { monthly: cycle === "annual" ? Math.round((billed / 12) * 100) / 100 : monthly, billed, cycle };
}

/**
 * What would change if a lab moved to `target`: hubs it loses and how far its current usage is over the new limits.
 * Nothing is deleted; anything over a limit just can't grow until the lab is back under it.
 */
export function previewDowngrade(target: PlanId, usage: { people: number; samples: number; freezers: number }) {
  const plan = PLANS[target];
  const over = (used: number, limit: number | null) => (limit !== null && used > limit ? used - limit : 0);
  return {
    plan: plan.name,
    price: plan.price,
    hubs: plan.hubs as string[],
    peopleOver: over(usage.people, plan.seats),
    samplesOver: over(usage.samples, plan.limits.samples),
    freezersOver: over(usage.freezers, plan.limits.freezers),
  };
}

/** Sort plans by price so "downgrade" and "upgrade" mean what they say. */
export const planRank = (id: string): number => (isPlanId(id) ? PLAN_IDS.indexOf(id) : -1);
