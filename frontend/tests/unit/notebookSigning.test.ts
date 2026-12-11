// @vitest-environment edge-runtime
/** A signature must name the person who gave it, and nobody can sign or witness for someone else. */
import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";

async function entryByAnn() {
  const s = await labSetup();
  const id = await s.t.mutation(api.labNotebook.create, { token: "ann", title: "KRAS qPCR", content: "Day 1", experiment_type: "pcr" });
  return { ...s, id };
}

describe("notebook entries", () => {
  it("stores the experiment type and shows the author's name", async () => {
    const { t } = await entryByAnn();
    await t.mutation(api.labNotebook.create, { token: "bob", title: "Western", experiment_type: "western" });
    const { page } = await t.query(api.labNotebook.list, { token: "ann", experiment_type: "pcr" });
    expect(page.map((e) => [e.title, e.experiment_type, e.author_name])).toEqual([["KRAS qPCR", "pcr", "Ann Staff"]]);
  });
  it("only the author can change or delete an entry", async () => {
    const { t, id } = await entryByAnn();
    await expect(t.mutation(api.labNotebook.update, { token: "bob", id, content: "changed" })).rejects.toThrow(/author/i);
    await expect(t.mutation(api.labNotebook.remove, { token: "bob", id })).rejects.toThrow(/author/i);
    await t.mutation(api.labNotebook.update, { token: "ann", id, content: "Day 2" });
    expect((await t.query(api.labNotebook.get, { token: "bob", id }))?.content).toBe("Day 2");
  });
  it("only the author can sign, and the signer is recorded", async () => {
    const { t, id, ann } = await entryByAnn();
    await expect(t.mutation(api.labNotebook.sign, { token: "bob", id })).rejects.toThrow(/author/i);
    await t.mutation(api.labNotebook.sign, { token: "ann", id });
    const e = await t.query(api.labNotebook.get, { token: "bob", id });
    expect(e).toMatchObject({ signed_by: ann, signed_by_name: "Ann Staff", is_locked: true });
    await expect(t.mutation(api.labNotebook.update, { token: "ann", id, content: "x" })).rejects.toThrow(/locked/i);
  });
  it("the witness is the signed-in person, never the author, and only once", async () => {
    const { t, id, bob } = await entryByAnn();
    await expect(t.mutation(api.labNotebook.witness, { token: "bob", id })).rejects.toThrow(/signed/i);
    await t.mutation(api.labNotebook.sign, { token: "ann", id });
    await expect(t.mutation(api.labNotebook.witness, { token: "ann", id })).rejects.toThrow(/different person/i);
    await t.mutation(api.labNotebook.witness, { token: "bob", id });
    expect(await t.query(api.labNotebook.get, { token: "ann", id })).toMatchObject({ witnessed_by: bob, witness_name: "Bob Staff" });
    await expect(t.mutation(api.labNotebook.witness, { token: "manager", id })).rejects.toThrow(/already/i);
  });
});
