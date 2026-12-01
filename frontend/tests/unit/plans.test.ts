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
