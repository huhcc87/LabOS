// @vitest-environment edge-runtime
import { describe, expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";

describe("the lab's own fields", () => {
  test("a manager adds one, everyone in the lab sees it, another lab does not", async () => {
    const { t } = await labSetup();
    await expect(t.mutation(api.customFields.create, { token: "ann", target: "samples", label: "Passage", kind: "number", required: false })).rejects.toThrow();
    await t.mutation(api.customFields.create, { token: "manager", target: "samples", label: "Passage", kind: "number", required: true });
    await expect(t.mutation(api.customFields.create, { token: "manager", target: "samples", label: "passage", kind: "text", required: false })).rejects.toThrow("already exists");
    await expect(t.mutation(api.customFields.create, { token: "manager", target: "samples", label: "Grade", kind: "choice", options: ["A"], required: false })).rejects.toThrow("two choices");
    expect((await t.query(api.customFields.list, { token: "ann" })).map((d: any) => d.label)).toEqual(["Passage"]);
    expect(await t.query(api.customFields.list, { token: "other" })).toEqual([]);
  });

  test("a sample keeps its extra fields, and clearing the expiry date really clears it", async () => {
    const { t } = await labSetup();
    const id = await t.mutation(api.samples.create, { token: "ann", sample_id: "S-1", name: "HCT116", status: "stored", expires_at: 5, custom_fields: [{ label: "Passage", value: "12" }] });
    await t.mutation(api.samples.update, { token: "ann", id, expires_at: null });
    const s = await t.run((ctx: any) => ctx.db.get(id));
    expect(s.expires_at).toBeUndefined();
    expect(s.custom_fields).toEqual([{ label: "Passage", value: "12" }]);
  });
});
