/**
 * Subscription plans. A lab is on one plan; the plan decides which hubs the lab can open and how many active people it includes.
 * Shared by the Convex functions (enforcement) and the frontend (pricing table, padlocks) so both agree.
 *
 * Price is per lab per month, in US dollars. Billing itself is recorded by a super admin for now
 * (ponytail: no automatic card charging yet; add Stripe Billing when the domain and Stripe products exist).
 */
import { HUBS, type Hub } from "./hubs";

export const PLAN_IDS = ["basic", "pro", "advanced"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface Plan {
  id: PlanId;
  name: string;
  price: number;           // USD per lab per month
  seats: number | null;    // active people included; null = unlimited
  hubs: Hub[];
  features: string[];      // what the pricing table lists
}

export const PLANS: Record<PlanId, Plan> = {
  basic: {
    id: "basic", name: "Basic", price: 100, seats: 5,
    hubs: ["Lab Hub", "Sample Hub"],
    features: [
      "Protocols, SOPs and lab notebook",
      "Experiments and instrument booking",
      "Samples, projects and chain of custody",
      "Freezer / biobank map and expiry reminders",
      "QR / barcode labels and scanning",
      "Up to 5 active people",
    ],
  },
  pro: {
    id: "pro", name: "Pro", price: 150, seats: 15,
    hubs: ["Lab Hub", "Sample Hub", "Resources", "Safety & Quality"],
    features: [
      "Everything in Basic",
      "Inventory, receiving and reagent ordering",
      "Vendor product search and shared vendors",
      "IoT sensors and freezer temperature alerts",
      "Video lab meetings with notes",
      "Safety, compliance, CAPA and training records",
      "Up to 15 active people",
    ],
  },
  advanced: {
    id: "advanced", name: "Advanced", price: 200, seats: null,
    hubs: [...HUBS],
    features: [
      "Everything in Pro",
      "Grant Hub: AI-assisted grant writing",
      "Grant budgets, deadlines and biosketches",
      "Reports and analytics across the lab",
      "SOP and protocol sharing with collaborator labs",
      "Unlimited active people and priority support",
    ],
  },
};

export const SUB_STATUSES = ["trialing", "active", "past_due", "canceled"] as const;
export type SubStatus = (typeof SUB_STATUSES)[number];

export const isPlanId = (p: string): p is PlanId => (PLAN_IDS as readonly string[]).includes(p);

/**
 * Hubs a lab may open. A lab with no plan recorded keeps every hub (existing labs are not locked out
 * until a super admin assigns a plan). A canceled subscription opens nothing.
 */
export function hubsForSubscription(sub: { plan: string; status: string } | null | undefined): Hub[] {
  if (!sub) return [...HUBS];
  if (sub.status === "canceled") return [];
  return isPlanId(sub.plan) ? PLANS[sub.plan].hubs : [...HUBS];
}
