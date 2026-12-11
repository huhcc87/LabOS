// @vitest-environment edge-runtime
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";

const NOW = Date.UTC(2026, 11, 10, 15, 0); // Thu Dec 10 2026, 10:00 in New York
const DAY = 86_400_000;
const tz = "America/New_York";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

type Lab = Awaited<ReturnType<typeof labSetup>>;
async function stocked() {
  const s = await labSetup();
  const ids = await s.t.run(async (ctx) => {
    const at = { created_at: NOW, updated_at: NOW };
    const ethanol = await ctx.db.insert("inventory", { lab_id: s.labA, name: "Ethanol 70%", supplier: "Sigma", quantity: 1, minimum_quantity: 3, unit: "L", ...at });
    const gloves = await ctx.db.insert("inventory", { lab_id: s.labA, name: "Nitrile gloves", quantity: 20, minimum_quantity: 3, ...at });
    await ctx.db.insert("inventory", { lab_id: s.labB, name: "Secret reagent of lab B", quantity: 0, minimum_quantity: 3, ...at });
    const sample = await ctx.db.insert("samples", { lab_id: s.labA, sample_id: "S-1", name: "HeLa pellet", type: "cells", status: "available", location: "Freezer 2", collected_by: s.ann, ...at } as never);
    const scope = await ctx.db.insert("instruments", { lab_id: s.labA, name: "Confocal microscope", status: "available", ...at } as never);
    await ctx.db.insert("bookings", { lab_id: s.labA, instrument_id: scope, user_id: s.bob, person_name: "Bob Staff", start_time: NOW + DAY, end_time: NOW + DAY + 3_600_000, status: "confirmed", created_at: NOW });
    return { ethanol, gloves, sample, scope };
  });
  return { ...s, ...ids };
}
const ask = (s: Lab, token: string, question: string) => s.t.action(api.assistant.ask, { token, question, tz });
const rows = (s: Lab, table: "reagent_cart" | "ai_actions" | "ai_usage" | "tasks" | "bookings") => s.t.run((ctx) => ctx.db.query(table).collect());

/** Stands in for the AI provider: records what was sent and answers with `reply`. */
function fakeModel(reply: (sent: string) => unknown) {
  const sent: string[] = [];
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(init.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply(init.body)) } }] }), { status: 200 });
  }));
  return sent;
}
const recordNo = (body: string, title: string) => Number(new RegExp(`\\[(\\d+)\\][^\\n]{0,40}${title}`).exec(JSON.parse(body).messages.map((m: { content: string }) => m.content).join("\n"))![1]);

test("AI requests are counted against the lab", async () => {
  const s = await labSetup();
  await s.t.mutation(internal.planLimits.useAiCredit, { token: "ann" });
  await s.t.mutation(internal.planLimits.useAiCredit, { token: "ann" });
  expect(await rows(s, "ai_usage")).toMatchObject([{ lab_id: s.labA, used: 2 }]);
});

test("answers from this lab's records, with links, and sends nothing outside unless the PI allowed it", async () => {
  const s = await stocked();
  const sent = fakeModel(() => ({ answer: "should not be used" }));
  const r = await ask(s, "ann", "What is running low?");
  expect(r.source).toBe("LabOS");
  expect(r.answer).toMatch(/Ethanol 70%/);
  expect(r.links).toMatchObject([{ title: "Ethanol 70%", page: "inventory" }]);
  expect(JSON.stringify(r)).not.toMatch(/lab B|gloves/);
  expect((await ask(s, "ann", "where is the HeLa pellet?")).links).toMatchObject([{ title: "S-1", page: "samples" }]);
  expect((await ask(s, "ann", "who booked the confocal?")).answer).toMatch(/Bob Staff/);
  expect((await ask(s, "ann", "How many samples do we have?")).answer).toMatch(/1 sample\b/);
  expect((await ask(s, "ann", "unobtainium crystals")).answer).toMatch(/couldn't find/i);
  expect(sent).toEqual([]);
  expect(await rows(s, "ai_usage")).toEqual([]);
});

test("a student sees only the hubs their PI allows", async () => {
  const s = await stocked();
  await s.t.run((ctx) => ctx.db.patch(s.bob, { pi_id: s.pi, allowed_hubs: ["Lab Hub"] }));
  const r = await ask(s, "bob", "What is running low? And where is the HeLa pellet?");
  expect(JSON.stringify(r)).not.toMatch(/Ethanol|S-1/);
});

test("an order is only a suggestion until the person who asked approves it", async () => {
  const s = await stocked();
  const r = await ask(s, "ann", "order 4 ethanol");
  expect(r.actions).toHaveLength(1);
  expect(r.actions[0].summary).toMatch(/4 × Ethanol 70%/);
  expect(await rows(s, "reagent_cart")).toEqual([]);
  const id = r.actions[0].id;
  await expect(s.t.mutation(api.assistant.approve, { token: "bob", id })).rejects.toThrow(/asked/);
  await expect(s.t.mutation(api.assistant.approve, { token: "other", id })).rejects.toThrow();
  await s.t.mutation(api.assistant.approve, { token: "ann", id });
  expect(await rows(s, "reagent_cart")).toMatchObject([{ name: "Ethanol 70%", supplier: "Sigma", quantity: 4, status: "pending", user_id: s.ann, lab_id: s.labA }]);
  await expect(s.t.mutation(api.assistant.approve, { token: "ann", id })).rejects.toThrow(/already/);
  const two = await ask(s, "ann", "remind me to call the vendor tomorrow");
  expect(two.actions[0].summary).toMatch(/call the vendor/);
  await s.t.mutation(api.assistant.dismiss, { token: "ann", id: two.actions[0].id });
  await expect(s.t.mutation(api.assistant.approve, { token: "ann", id: two.actions[0].id })).rejects.toThrow(/already/);
  expect(await rows(s, "tasks")).toEqual([]);
});

test("with outside AI allowed: names stay here, made-up records and unknown actions are dropped", async () => {
  const s = await stocked();
  await expect(s.t.mutation(api.assistant.setOutside, { token: "manager", on: true })).rejects.toThrow();
  await s.t.mutation(api.assistant.setOutside, { token: "pi", on: true });
  const sent = fakeModel((body) => ({
    answer: `${/AM, (\{P\d+\})/.exec(body)![1]} has it [${recordNo(body, "Confocal")}], see also [99].`,
    actions: [{ kind: "stock", record: 99, quantity: 5 }, { kind: "delete_everything" }, { kind: "task", title: "Clean the confocal", due_in_days: 2 }],
  }));
  const r = await ask(s, "ann", "who booked the confocal, is it Bob Staff?");
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toMatch(/Bob|Ann Staff|x\.test/);
  expect(r.source).toBe("DeepSeek");
  expect(r.answer).toMatch(/^Bob Staff has it \[\d+\], see also\s*\.$/);
  expect(r.links).toHaveLength(1);
  expect(r.actions.map((a) => a.summary)).toEqual([expect.stringMatching(/Clean the confocal/)]);
  expect(await rows(s, "ai_usage")).toMatchObject([{ used: 1 }]);
});

test("a stock change is refused when the count moved in the meantime", async () => {
  const s = await stocked();
  await s.t.mutation(api.assistant.setOutside, { token: "pi", on: true });
  fakeModel((body) => ({ answer: "Ready.", actions: [{ kind: "stock", record: recordNo(body, "Ethanol"), quantity: 5 }] }));
  const a = (await ask(s, "ann", "we counted 5 of the ethanol")).actions[0];
  expect(a.summary).toMatch(/from 1 to 5/);
  await s.t.run((ctx) => ctx.db.patch(s.ethanol, { quantity: 2 }));
  await expect(s.t.mutation(api.assistant.approve, { token: "ann", id: a.id })).rejects.toThrow(/changed/);
  await s.t.run((ctx) => ctx.db.patch(s.ethanol, { quantity: 1 }));
  await s.t.mutation(api.assistant.approve, { token: "ann", id: a.id });
  expect((await s.t.run((ctx) => ctx.db.get(s.ethanol)))!.quantity).toBe(5);
});

test("a booking is made at the person's own clock time, through the normal booking checks", async () => {
  const s = await stocked();
  await s.t.mutation(api.assistant.setOutside, { token: "pi", on: true });
  let start = "2026-12-14T14:00";
  fakeModel((body) => ({ answer: "Ready.", actions: [{ kind: "book", record: recordNo(body, "Confocal"), start, hours: 2 }] }));
  const a = (await ask(s, "ann", "book the confocal Monday 2 pm for 2 hours")).actions[0];
  expect(a.summary).toMatch(/Dec 14.*2:00 PM/);
  await s.t.mutation(api.assistant.approve, { token: "ann", id: a.id });
  expect((await rows(s, "bookings")).filter((b: any) => b.user_id === s.ann)).toMatchObject([{ start_time: Date.UTC(2026, 11, 14, 19), end_time: Date.UTC(2026, 11, 14, 21), instrument_id: s.scope }]);
  start = "2026-12-11T10:00"; // Bob has it then
  const clash = (await ask(s, "ann", "book the confocal tomorrow at 10")).actions[0];
  await expect(s.t.mutation(api.assistant.approve, { token: "ann", id: clash.id })).rejects.toThrow();
});

test("the reorder forecast uses recorded use, and says when there is none", async () => {
  const s = await stocked();
  const look = async () => Object.fromEntries((await s.t.query(api.aiChat.inventoryPredictions, { token: "ann" })).map((p) => [p.item_name, p]));
  expect((await look())["Ethanol 70%"]).toMatchObject({ days_until_stockout: null, urgency: "high" });
  expect((await look())["Nitrile gloves"]).toBeUndefined();
  vi.setSystemTime(NOW - 10 * DAY);
  await s.t.run((ctx) => ctx.db.patch(s.gloves, { quantity: 40 }));
  await s.t.mutation(api.inventory.update, { token: "ann", id: s.gloves, quantity: 30 });
  vi.setSystemTime(NOW - 5 * DAY);
  await s.t.mutation(api.inventory.update, { token: "ann", id: s.gloves, quantity: 20 });
  vi.setSystemTime(NOW);
  expect((await look())["Nitrile gloves"]).toMatchObject({ days_until_stockout: 10, urgency: "high", basis: expect.stringMatching(/20 used in 10 days/) });
});
