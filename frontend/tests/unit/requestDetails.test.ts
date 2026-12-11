// @vitest-environment edge-runtime
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { labSetup } from "./labSetup";

const NOW = Date.UTC(2026, 11, 10, 15, 0);
const DAY = 86_400_000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

type Lab = Awaited<ReturnType<typeof labSetup>>;
const ask = (s: Lab, token = "ann", more: object = {}) => s.t.mutation(api.reagentCart.create, { token, name: "Taq polymerase", quantity: 2, unit_price: 100, supplier: "NEB", catalog_number: "M0273", grant: "R01", ...more });
const bell = (s: Lab, user: Id<"users">) => s.t.run(async (ctx) => (await ctx.db.query("notifications").withIndex("by_user", (q) => q.eq("user_id", user)).collect()).map((n) => `${n.title} | ${n.message}`));
const look = (s: Lab, id: Id<"reagent_cart">, token = "manager") => s.t.query(api.requestDetails.detail, { token, id });

test("comments reach the other side, and only people who may see the request can read them", async () => {
  const s = await labSetup();
  const id = await ask(s);
  await s.t.mutation(api.requestDetails.comment, { token: "ann", id, text: " Needed for Monday " });
  await s.t.mutation(api.requestDetails.comment, { token: "manager", id, text: "Is the 500-unit pack fine?" });
  const d = await look(s, id);
  expect(d.comments.map((c) => [c.author, c.text])).toEqual([["Ann Staff", "Needed for Monday"], ["Max Manager", "Is the 500-unit pack fine?"]]);
  expect((await bell(s, s.ann)).join()).toMatch(/Max Manager.*500-unit/);
  expect((await bell(s, s.manager)).join()).toMatch(/Ann Staff.*Monday/);
  await expect(look(s, id, "bob")).rejects.toThrow(/not found/i);
  await expect(look(s, id, "other")).rejects.toThrow(/not found/i);
  await expect(s.t.mutation(api.requestDetails.comment, { token: "bob", id, text: "hi" })).rejects.toThrow(/not found/i);
  await expect(s.t.mutation(api.requestDetails.comment, { token: "ann", id, text: "  " })).rejects.toThrow(/write/i);
  await expect(s.t.mutation(api.requestDetails.removeComment, { token: "ann", id: d.comments[1].id })).rejects.toThrow(/your own/i);
  await s.t.mutation(api.requestDetails.removeComment, { token: "ann", id: d.comments[0].id });
  expect((await look(s, id)).comments).toHaveLength(1);
});

test("files are kept with the request and go when it goes", async () => {
  const s = await labSetup();
  const id = await ask(s);
  const put = () => s.t.run((ctx) => ctx.storage.store(new Blob(["quote"])));
  const first = await put();
  await s.t.mutation(api.attachedFiles.add, { token: "ann", entity_type: "request", entity_id: id, storage_id: first, filename: "quote.pdf" });
  await expect(s.t.mutation(api.attachedFiles.add, { token: "bob", entity_type: "request", entity_id: id, storage_id: await put(), filename: "x.pdf" })).rejects.toThrow(/not found/i);
  const d = await look(s, id, "ann");
  expect(d.files).toMatchObject([{ filename: "quote.pdf", size: 5, by: "Ann Staff" }]);
  expect(d.files[0].url).toBeTruthy();
  expect((await s.t.query(api.reagentCart.listAll, { token: "manager" }))[0]).toMatchObject({ file_count: 1, comment_count: 0 });
  await expect(s.t.mutation(api.files.remove, { token: "bob", id: d.files[0].id })).rejects.toThrow();
  await s.t.mutation(api.reagentCart.remove, { token: "ann", id });
  expect(await s.t.run(async (ctx) => [(await ctx.db.query("attachments").collect()).length, await ctx.storage.getUrl(first)])).toEqual([0, null]);
});

test("order numbers, shipping and back orders are kept after ordering, with who changed what", async () => {
  const s = await labSetup();
  const id = await ask(s);
  await s.t.mutation(api.reagentCart.decide, { token: "manager", ids: [id], decision: "approve" });
  await s.t.mutation(api.reagentCart.placeOrder, { token: "manager", ids: [id] });
  await expect(s.t.mutation(api.requestDetails.setOrder, { token: "ann", id, tracking_number: "1Z" })).rejects.toThrow();
  await s.t.mutation(api.requestDetails.setOrder, { token: "manager", id, confirmation_number: "C-9", tracking_number: "1Z999", shipping_cost: 24.5 });
  await expect(s.t.mutation(api.requestDetails.setOrder, { token: "manager", id, shipping_cost: -1 })).rejects.toThrow(/negative/i);
  await s.t.mutation(api.requestDetails.setOrder, { token: "manager", id, is_backordered: true, expected_at: NOW + 20 * DAY });
  expect((await bell(s, s.ann)).join()).toMatch(/back order/i);
  const d = await look(s, id);
  expect(d.request).toMatchObject({ confirmation_number: "C-9", tracking_number: "1Z999", shipping_cost: 24.5, is_backordered: true, status: "ordered" });
  expect(d.history.map((h) => h.action)).toEqual(["update", "update", "order", "approve", "request"]);
  expect(d.history[1].changes).toContainEqual({ field: "tracking_number", from: null, to: "1Z999" });

  await s.t.mutation(api.receiving.receive, { token: "manager", cart_item_id: id, lot_number: "L1", quantity: 2 });
  const after = await look(s, id);
  expect(after.request).toMatchObject({ status: "received", is_backordered: false });
  expect(after.received).toMatchObject([{ lot: "L1", quantity: 2, by: "Max Manager" }]);
  expect((await bell(s, s.ann)).join()).toMatch(/arrived/i);
});

test("asking again copies the item and who pays, and starts fresh", async () => {
  const s = await labSetup();
  const id = await ask(s);
  await s.t.mutation(api.reagentCart.decide, { token: "manager", ids: [id], decision: "approve" });
  const again = await s.t.mutation(api.requestDetails.again, { token: "ann", id, quantity: 5 });
  expect(await s.t.run((ctx) => ctx.db.get(again))).toMatchObject({ name: "Taq polymerase", quantity: 5, grant: "R01", status: "pending", user_id: s.ann });
  const bare = await s.t.mutation(api.requestDetails.again, { token: "ann", id, quantity: 1, copy_funding: false });
  const row = await s.t.run((ctx) => ctx.db.get(bare));
  expect(row?.grant).toBeUndefined();
  expect(row?.approved_by).toBeUndefined();
});

test("earlier purchases of the same item are listed with their price, without naming who asked", async () => {
  const s = await labSetup();
  const old = await ask(s, "bob", { unit_price: 80, catalog_number: "m-0273", supplier: "Neb" });
  await s.t.mutation(api.reagentCart.decide, { token: "manager", ids: [old], decision: "approve" });
  await s.t.mutation(api.reagentCart.placeOrder, { token: "manager", ids: [old] });
  vi.setSystemTime(NOW + DAY);
  const id = await ask(s);
  const d = await look(s, id, "ann");
  expect(d.past).toMatchObject([{ unit_price: 80, supplier: "Neb", quantity: 2 }]);
  expect(JSON.stringify(d.past)).not.toMatch(/Bob/);
});

test("several items go in together or not at all, and approvers hear once", async () => {
  const s = await labSetup();
  const item = (name: string, quantity = 1) => ({ name, quantity, unit_price: 10 });
  await expect(s.t.mutation(api.reagentCart.createMany, { token: "ann", items: [item("A"), item("B", 0)] })).rejects.toThrow(/item 2.*quantity/i);
  expect(await s.t.query(api.reagentCart.list, { token: "ann" })).toEqual([]);
  const ids = await s.t.mutation(api.reagentCart.createMany, { token: "ann", items: [item("A"), item("B"), item("C")] });
  expect(ids).toHaveLength(3);
  const heard = (await bell(s, s.manager)).filter((x) => /request/i.test(x));
  expect(heard).toHaveLength(1);
  expect(heard[0]).toMatch(/3 requests|A, B/);
  await expect(s.t.mutation(api.reagentCart.createMany, { token: "ann", items: [] })).rejects.toThrow();
});

test("a lab can insist on some details", async () => {
  const s = await labSetup();
  await expect(s.t.mutation(api.requestRules.save, { token: "ann", required: ["grant"] })).rejects.toThrow();
  await s.t.mutation(api.requestRules.save, { token: "manager", required: ["grant", "type"] });
  await expect(ask(s)).rejects.toThrow(/type/i);
  await ask(s, "ann", { type: "Enzyme" });
  await expect(s.t.mutation(api.requestRules.save, { token: "manager", required: ["nonsense"] })).rejects.toThrow();
});

test("large requests need the PI after a manager, and a later price rise asks again", async () => {
  const s = await labSetup();
  await expect(s.t.mutation(api.requestRules.save, { token: "manager", pi_approval_over: 150 })).rejects.toThrow(/PI/);
  await s.t.mutation(api.requestRules.save, { token: "pi", pi_approval_over: 150 });
  const big = await ask(s);
  const r = await s.t.mutation(api.reagentCart.decide, { token: "manager", ids: [big], decision: "approve" });
  expect(r).toMatchObject({ changed: 0, waiting_for_pi: ["Taq polymerase"] });
  expect((await bell(s, s.pi)).join()).toMatch(/waiting for you/i);
  expect((await s.t.query(api.reagentCart.listAll, { token: "pi" }))[0]).toMatchObject({ status: "pending", waiting_for_pi: true });
  expect((await s.t.mutation(api.reagentCart.decide, { token: "pi", ids: [big], decision: "approve" })).changed).toBe(1);
  expect((await bell(s, s.ann)).join()).toMatch(/approved/i);

  const small = await ask(s, "ann", { quantity: 1 });
  expect((await s.t.mutation(api.reagentCart.decide, { token: "manager", ids: [small], decision: "approve" })).changed).toBe(1);
  await s.t.mutation(api.reagentCart.update, { token: "manager", id: small, unit_price: 900 });
  expect(await s.t.run((ctx) => ctx.db.get(small))).toMatchObject({ status: "pending" });
});

test("whoever looks after a budget can approve requests on it, but not their own", async () => {
  const s = await labSetup();
  const budget = await s.t.mutation(api.procurement.createBudget, { token: "manager", name: "R01", amount: 10_000, period: "yearly" });
  await s.t.mutation(api.procurement.setBudgetOwner, { token: "manager", id: budget, owner_id: s.bob });
  const anns = await ask(s), bobs = await ask(s, "bob"), other = await ask(s, "ann", { grant: "K99" });
  expect((await bell(s, s.bob)).join()).toMatch(/Ann Staff/);
  const seen = await s.t.query(api.reagentCart.listAll, { token: "bob" });
  expect(seen.map((r) => [r._id, r.can_decide]).sort()).toEqual([[anns, true], [bobs, false]].sort());
  await expect(s.t.mutation(api.reagentCart.decide, { token: "bob", ids: [bobs], decision: "approve" })).rejects.toThrow();
  await expect(s.t.mutation(api.reagentCart.decide, { token: "bob", ids: [other], decision: "approve" })).rejects.toThrow();
  expect((await s.t.mutation(api.reagentCart.decide, { token: "bob", ids: [anns], decision: "approve" })).changed).toBe(1);
  expect((await look(s, anns, "bob")).request.status).toBe("approved");
  await expect(s.t.mutation(api.procurement.setBudgetOwner, { token: "manager", id: budget, owner_id: s.otherPi })).rejects.toThrow();
});

test("moving an approved request to another grant asks for approval again", async () => {
  const s = await labSetup();
  const id = await ask(s);
  await s.t.mutation(api.reagentCart.decide, { token: "manager", ids: [id], decision: "approve" });
  await s.t.mutation(api.reagentCart.update, { token: "ann", id, grant: "K99" });
  expect(await s.t.run((ctx) => ctx.db.get(id))).toMatchObject({ status: "pending" });
});

test("an order shows its files, deliveries and invoices together", async () => {
  const s = await labSetup();
  const ids = [await ask(s), await ask(s, "bob", { name: "Buffer", catalog_number: "B1" })];
  await s.t.mutation(api.reagentCart.decide, { token: "manager", ids, decision: "approve" });
  const { orders } = await s.t.mutation(api.reagentCart.placeOrder, { token: "manager", ids });
  const po = orders[0].po_number;
  await s.t.mutation(api.receiving.receive, { token: "ann", cart_item_id: ids[1], lot_number: "L7", quantity: 2 });
  await s.t.mutation(api.reagentCart.addInvoice, { token: "manager", po_number: po, invoice_number: "INV-1", amount: 400 });
  const o = await s.t.query(api.requestDetails.order, { token: "manager", po_number: po });
  expect(o.deliveries).toMatchObject([{ name: "Buffer", lot: "L7", quantity: 2, by: "Ann Staff" }]);
  expect(o.invoices).toMatchObject([{ number: "INV-1", amount: 400 }]);
  await expect(s.t.query(api.requestDetails.order, { token: "other", po_number: po })).rejects.toThrow(/not found/i);
});

test("spend lists what was ordered in the period, and shipping apart", async () => {
  const s = await labSetup();
  const ids = [await ask(s, "ann", { type: "Enzyme" }), await ask(s, "bob", { name: "Not bought" })];
  await s.t.mutation(api.reagentCart.decide, { token: "manager", ids: [ids[0]], decision: "approve" });
  await s.t.mutation(api.reagentCart.placeOrder, { token: "manager", ids: [ids[0]] });
  await s.t.mutation(api.requestDetails.setOrder, { token: "manager", id: ids[0], shipping_cost: 30 });
  const lines = await s.t.query(api.requestDetails.spend, { token: "manager", from: NOW - DAY, to: NOW + DAY });
  expect(lines).toMatchObject([{ name: "Taq polymerase", total: 200, shipping: 30, type: "Enzyme", person: "Ann Staff", grant: "R01", vendor: "NEB" }]);
  expect(await s.t.query(api.requestDetails.spend, { token: "manager", from: NOW - 9 * DAY, to: NOW - DAY })).toEqual([]);
  await expect(s.t.query(api.requestDetails.spend, { token: "ann", from: 0, to: NOW })).rejects.toThrow();
});

test("typing a known catalog number offers what the lab paid last, with no names", async () => {
  const s = await labSetup();
  await ask(s, "bob");
  await s.t.run((ctx) => ctx.db.insert("inventory", { lab_id: s.labA, name: "Ethanol", catalog_number: "E-1", supplier: "Fisher", quantity: 3, cost_per_unit: 12, created_at: NOW, updated_at: NOW }));
  const k = await s.t.query(api.requestDetails.known, { token: "ann" });
  expect(k.products).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Taq polymerase", vendor: "NEB", catalog: "M0273", unit_price: 100 }), expect.objectContaining({ name: "Ethanol", in_stock: 3 })]));
  expect(k.grants).toEqual(["R01"]);
  expect(JSON.stringify(k)).not.toMatch(/Bob/);
  expect((await s.t.query(api.requestDetails.known, { token: "other" })).products).toEqual([]);
});
