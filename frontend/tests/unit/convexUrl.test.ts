import { describe, expect, test } from "vitest";
import { convexUrl, DB_PROXY } from "../../src/lib/convexUrl";

const page = (origin: string) => new URL(origin) as unknown as Location;

describe("database address for this page", () => {
  test("on this Mac the local database is used directly", () => {
    expect(convexUrl("http://127.0.0.1:3210", page("http://localhost:5173"))).toBe("http://127.0.0.1:3210");
    expect(convexUrl("http://127.0.0.1:3210", page("http://127.0.0.1:5173"))).toBe("http://127.0.0.1:3210");
  });
  test("a phone on the lab Wi-Fi reaches the local database through the website", () => {
    expect(convexUrl("http://127.0.0.1:3210", page("http://192.168.1.20:5173"))).toBe(`http://192.168.1.20:5173${DB_PROXY}`);
  });
  test("a cloud database is always used directly", () => {
    expect(convexUrl("https://happy-cat-1.convex.cloud", page("http://192.168.1.20:5173"))).toBe("https://happy-cat-1.convex.cloud");
  });
});
