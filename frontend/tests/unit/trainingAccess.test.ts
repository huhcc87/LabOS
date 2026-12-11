// @vitest-environment edge-runtime
/** Nobody may mark themselves trained: only a manager or PI records training. */
import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";

describe("training records", () => {
  it("staff can see training but not add, change or delete it", async () => {
    const { t, ann } = await labSetup();
    const row = { user_id: ann, training_name: "Confocal", status: "completed" };
    await expect(t.mutation(api.training.create, { token: "ann", ...row })).rejects.toThrow(/Forbidden/);
    const id = await t.mutation(api.training.create, { token: "manager", ...row, status: "required" });
    await expect(t.mutation(api.training.update, { token: "ann", id, status: "completed" })).rejects.toThrow(/Forbidden/);
    await expect(t.mutation(api.training.remove, { token: "ann", id })).rejects.toThrow(/Forbidden/);
    expect((await t.query(api.training.list, { token: "ann" })).map((r) => [r.training_name, r.status, r.user_name])).toEqual([["Confocal", "required", "Ann Staff"]]);
  });
  it("completing training sets the date, who confirmed it, and the retrain date from the instrument", async () => {
    const { t, ann, pi, labA } = await labSetup();
    const now = Date.now();
    const instrument_id = await t.run((ctx) => ctx.db.insert("instruments", { lab_id: labA, name: "Confocal", status: "available", created_at: now, updated_at: now, retrain_months: 12 }));
    const id = await t.mutation(api.training.create, { token: "pi", user_id: ann, training_name: "Confocal", instrument_id, status: "required" });
    await t.mutation(api.training.update, { token: "pi", id, status: "completed" });
    const row = await t.query(api.training.get, { token: "ann", id });
    expect(row?.verified_by).toBe(pi);
    expect(row?.completed_at).toBeGreaterThanOrEqual(now);
    const months = (row!.expires_at! - row!.completed_at!) / (30.44 * 86400e3);
    expect(Math.round(months)).toBe(12);
  });
  it("cannot record training for someone in another lab", async () => {
    const { t, otherPi } = await labSetup();
    await expect(t.mutation(api.training.create, { token: "pi", user_id: otherPi, training_name: "X" })).rejects.toThrow();
  });
});
