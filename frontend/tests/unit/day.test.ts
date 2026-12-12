/** Stored times reach pages as epoch ms (Convex) or older ISO text; pages slice the result for date and time. */
import { expect, test } from "vitest";
import { localIso, toDay } from "../../src/lib/day";

test("localIso turns epoch ms into local date and time, passes text through, and blanks anything else", () => {
  const ms = new Date(2026, 11, 11, 9, 5).getTime(); // local 11 Dec 2026, 09:05
  expect(localIso(ms)).toBe("2026-12-11T09:05");
  expect(localIso(ms).slice(0, 10)).toBe(toDay(ms));
  expect(localIso("2026-01-02T03:04:05Z")).toBe("2026-01-02T03:04:05Z");
  expect(localIso(undefined)).toBe("");
  expect(localIso(null)).toBe("");
  expect(localIso(Number.NaN)).toBe("");
});
