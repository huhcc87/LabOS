/** Review scores must come from what is written in the record: same input, same result, and no number where nothing was measured. */
import { describe, expect, it, vi } from 'vitest';
import { runELNSwarmReview } from '../../src/features/eln-swarm/elnSwarmEngine';
import { runSwarmAnalysis } from '../../src/features/protocols/ai-swarm/swarmEngine';

const entry = { title: 'qPCR of KRAS in HCT116', template: 'pcr', data: { primer_forward: 'ACGT', primer_reverse: '', controls: 'negative control, triplicate' }, notes: '', tags: ['pcr'], status: 'draft' };
const sop = { experimentName: 'RNA extraction', researchArea: 'Oncology', technique: 'PCR', sampleType: 'tissue', organism: 'human', equipment: 'Thermocycler', reagents: 'Taq, dNTPs', biosafetyLevel: 'BSL-2', goal: 'Measure expression', additionalNotes: '' };

const strip = (x: unknown) => JSON.stringify(x, (k, v) => (['id', 'timestamp', 'startedAt', 'completedAt', 'durationMs', 'createdAt'].includes(k) ? undefined : v));

async function twice<T>(run: () => Promise<T>) {
  vi.useFakeTimers();
  const out: T[] = [];
  for (const r of [0.01, 0.99]) {
    const spy = vi.spyOn(Math, 'random').mockReturnValue(r);
    const p = run();
    await vi.runAllTimersAsync();
    out.push(await p);
    spy.mockRestore();
  }
  vi.useRealTimers();
  return out;
}

describe('AI review scores', () => {
  it('notebook review does not depend on chance', async () => {
    const [a, b] = await twice(() => runELNSwarmReview(entry));
    expect(strip(a)).toBe(strip(b));
  });
  it('notebook review gives no score for literature, statistics or history, which it does not check', async () => {
    const [r] = await twice(() => runELNSwarmReview(entry));
    for (const id of ['literature', 'statistics', 'research-memory', 'optimization']) expect(r.agents.find((a) => a.agentId === id)?.scores).toEqual([]);
    expect(r.agents.find((a) => a.agentId === 'protocol-compliance')?.scores[0].value).toBe(67); // 2 of 3 fields
  });
  it('a fuller entry scores higher', async () => {
    const full = { ...entry, data: { primer_forward: 'A', primer_reverse: 'C', annealing_temp: '60', cycles: '35', template_dna: 'cDNA', controls: 'negative control, triplicate' }, notes: 'x'.repeat(150), tags: ['a', 'b', 'c'] };
    const [poor] = await twice(() => runELNSwarmReview(entry));
    const [good] = await twice(() => runELNSwarmReview(full));
    expect(good.consensus.overallScore!).toBeGreaterThan(poor.consensus.overallScore!);
  });
  it('protocol review does not depend on chance and claims no publications', async () => {
    const [a, b] = await twice(() => runSwarmAnalysis(sop as never));
    expect(strip(a)).toBe(strip(b));
    expect(strip(a)).not.toMatch(/identified \d+ relevant publications|aligns with \d+%/);
  });
});
