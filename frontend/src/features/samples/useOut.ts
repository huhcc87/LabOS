import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../../convex/_generated/api';

export type OutSample = FunctionReturnType<typeof api.sampleCheckout.listOut>[number];
export const useOut = (token: string | null): OutSample[] => useQuery(api.sampleCheckout.listOut, token ? { token } : 'skip') ?? [];

const HOUR = 3_600_000;
/** Return times people pick most; the last one is today at 6 PM, or tomorrow when that has passed. */
export function returnTimes(now: Date): { label: string; at: number }[] {
  const evening = new Date(now); evening.setHours(18, 0, 0, 0);
  const late = evening.getTime() - now.getTime() < HOUR;
  if (late) evening.setDate(evening.getDate() + 1);
  return [
    { label: '30 minutes', at: now.getTime() + HOUR / 2 }, { label: '1 hour', at: now.getTime() + HOUR }, { label: '4 hours', at: now.getTime() + 4 * HOUR },
    { label: late ? 'Tomorrow 6 PM' : 'Today 6 PM', at: evening.getTime() }, { label: '3 days', at: now.getTime() + 72 * HOUR },
  ];
}

export const span = (ms: number): string => {
  const min = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  return min < 90 ? `${min} min` : min < 36 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`;
};
