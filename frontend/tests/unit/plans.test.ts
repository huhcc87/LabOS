import { describe, it, expect } from 'vitest';
import { PLANS, hubsForSubscription } from '../../convex/plans';
import { HUBS } from '../../convex/hubs';

describe('subscription plans', () => {
  it('prices Basic, Pro and Advanced at 100, 150 and 200', () => {
    expect([PLANS.basic.price, PLANS.pro.price, PLANS.advanced.price]).toEqual([100, 150, 200]);
  });

  it('each plan includes everything in the plan below it', () => {
    expect(PLANS.basic.hubs.every(h => PLANS.pro.hubs.includes(h))).toBe(true);
    expect(PLANS.pro.hubs.every(h => PLANS.advanced.hubs.includes(h))).toBe(true);
    expect(PLANS.advanced.hubs).toEqual([...HUBS]);
  });

  it('keeps every hub open for a lab with no plan recorded', () => {
    expect(hubsForSubscription(null)).toEqual([...HUBS]);
  });

  it('limits hubs to the plan, and a canceled lab gets none', () => {
    expect(hubsForSubscription({ plan: 'basic', status: 'active' })).toEqual(['Lab Hub', 'Sample Hub']);
    expect(hubsForSubscription({ plan: 'pro', status: 'past_due' })).not.toContain('Grant Hub');
    expect(hubsForSubscription({ plan: 'advanced', status: 'canceled' })).toEqual([]);
  });
});

import { effectivePlan, seatLimit, priceFor } from '../../convex/plans';

describe('trials, seats and prices', () => {
  const now = new Date('2026-12-01T00:00:00').getTime();
  const DAY = 86_400_000;

  it('falls back to Basic when a trial has run out unpaid', () => {
    expect(effectivePlan({ plan: 'pro', status: 'trialing', current_period_end: now + DAY }, now)).toBe('pro');
    expect(effectivePlan({ plan: 'pro', status: 'trialing', current_period_end: now - DAY }, now)).toBe('basic');
    expect(effectivePlan({ plan: 'pro', status: 'active', current_period_end: now - DAY }, now)).toBe('pro');
  });

  it('adds paid extra seats to the plan, and leaves Advanced unlimited', () => {
    expect(seatLimit({ plan: 'basic', status: 'active', extra_seats: 3 })).toBe(8);
    expect(seatLimit({ plan: 'basic', status: 'active', seats: 10 })).toBe(10);
    expect(seatLimit({ plan: 'advanced', status: 'active', extra_seats: 3 })).toBeNull();
    expect(seatLimit(null)).toBeNull();
  });

  it('prices add-on seats, coupons and annual billing', () => {
    expect(priceFor({ plan: 'pro' }).monthly).toBe(150);
    expect(priceFor({ plan: 'basic', extra_seats: 2 }).monthly).toBe(120);
    expect(priceFor({ plan: 'pro', discount_percent: 20 }).monthly).toBe(120);
    const annual = priceFor({ plan: 'advanced', billing_cycle: 'annual' });
    expect(annual.billed).toBe(2000); // 10 months for 12
    expect(annual.monthly).toBeCloseTo(166.67, 2);
  });
});

describe('per-lab hub switches', () => {
  it('switches single hubs on or off without changing the plan', () => {
    const on = hubsForSubscription({ plan: 'basic', status: 'active', extra_hubs: ['Grant Hub'] });
    expect(on).toContain('Grant Hub');
    expect(on).toContain('Lab Hub');
    const off = hubsForSubscription({ plan: 'advanced', status: 'active', blocked_hubs: ['Resources'] });
    expect(off).not.toContain('Resources');
    expect(off).toContain('Grant Hub');
  });

  it('a canceled lab stays closed even with a hub switched on', () => {
    expect(hubsForSubscription({ plan: 'basic', status: 'canceled', extra_hubs: ['Grant Hub'] })).toEqual([]);
  });
});

import { GRACE_DAYS, graceEndsAt, previewDowngrade, planRank } from '../../convex/plans';

describe('grace period and downgrade preview', () => {
  const DAYMS = 86_400_000;
  const since = new Date('2026-12-01T00:00:00').getTime();

  it('keeps hubs open during the grace period and locks them after', () => {
    const sub = { plan: 'pro', status: 'past_due', past_due_since: since };
    expect(graceEndsAt(sub)).toBe(since + GRACE_DAYS * DAYMS);
    expect(hubsForSubscription(sub, since + 3 * DAYMS)).toContain('Resources');
    expect(hubsForSubscription(sub, since + (GRACE_DAYS + 1) * DAYMS)).toEqual([]);
  });

  it('does not lock a payment-due lab that has no start time recorded', () => {
    expect(hubsForSubscription({ plan: 'pro', status: 'past_due' })).toContain('Resources');
  });

  it('shows how far a lab is over the cheaper plan, and never negative', () => {
    const p = previewDowngrade('basic', { people: 8, samples: 700, freezers: 1 });
    expect(p.peopleOver).toBe(3);
    expect(p.samplesOver).toBe(200);
    expect(p.freezersOver).toBe(0);
    expect(previewDowngrade('advanced', { people: 99, samples: 99999, freezers: 99 }).peopleOver).toBe(0);
  });

  it('ranks plans by price', () => {
    expect(planRank('basic') < planRank('pro')).toBe(true);
    expect(planRank('pro') < planRank('advanced')).toBe(true);
  });
});

describe('enterprise and plan allowances', () => {
  it('prices Enterprise from the agreed price, not the list', () => {
    expect(priceFor({ plan: 'enterprise' }).monthly).toBe(0);
    expect(priceFor({ plan: 'enterprise', custom_price: 900 }).monthly).toBe(900);
    expect(priceFor({ plan: 'basic', custom_price: 80 }).monthly).toBe(80);
  });

  it('gives each higher plan at least as much AI, storage and audit history', () => {
    const order = ['basic', 'pro', 'advanced', 'enterprise'] as const;
    const more = (a: number | null, b: number | null) => b === null || (a !== null && b >= a);
    for (let i = 1; i < order.length; i++) {
      const lo = PLANS[order[i - 1]], hi = PLANS[order[i]];
      expect(more(lo.limits.aiCredits, hi.limits.aiCredits)).toBe(true);
      expect(more(lo.limits.storageGb, hi.limits.storageGb)).toBe(true);
      expect(more(lo.auditDays, hi.auditDays)).toBe(true);
    }
    expect(PLANS.basic.recording).toBe(false);
    expect(PLANS.pro.apiKeys).toBe(true);
  });
});
