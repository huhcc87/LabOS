import { expect, test } from "vitest";
import { amount, changedFields, EMPTY, toFields } from "../../src/features/stock/stockItem";

const item = { ...EMPTY, name: "Buffer", quantity: 4, expires: "2027-06-01", cas: "7732-18-5" };

test("saving an edited item sends only what was edited", () => {
  expect(changedFields(item, { ...item, location: "Shelf 2" })).toEqual({ location: "Shelf 2" });
  expect(changedFields(item, item)).toEqual({});
});

test("a cleared expiry date and a cleared text field are sent as cleared", () => {
  expect(changedFields(item, { ...item, expires: "" })).toEqual({ expiry_date: null });
  expect(changedFields({ ...item, supplier: "Acme" }, { ...item, supplier: "" })).toEqual({ supplier: "" });
});

test("built-in types are stored in lower case and a lab's own type keeps its capitals", () => {
  expect(toFields({ ...item, category: "reagents" }).category).toBe("reagents");
  expect(toFields({ ...item, category: "Cell Culture" }).category).toBe("cell culture");
  expect(toFields({ ...item, category: "qPCR Kits" }).category).toBe("qPCR Kits");
});

test("a unit that starts with a number is not read as one number with the count", () => {
  expect([amount(4, "tubes"), amount(4, "10 mg vials")]).toEqual(["4 tubes", "4 × 10 mg vials"]);
});
