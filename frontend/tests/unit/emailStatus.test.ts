/** Admin > Email: shows whether email is set up (variable names only) and sends a test, managers only. */
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { labSetup } from "./labSetup";

afterEach(() => { vi.unstubAllEnvs(); });

test("reports which email settings are missing, by name and never by value", async () => {
  const s = await labSetup();
  vi.stubEnv("BREVO_API_KEY", ""); vi.stubEnv("INVITE_FROM_EMAIL", ""); vi.stubEnv("APP_URL", "");
  expect(await s.t.query(api.emailStatus.status, { token: "ann" })).toEqual({ configured: false, provider: "Brevo", missing: ["BREVO_API_KEY", "INVITE_FROM_EMAIL", "APP_URL"] });
  vi.stubEnv("BREVO_API_KEY", "secret-key"); vi.stubEnv("INVITE_FROM_EMAIL", "labos@x.test"); vi.stubEnv("APP_URL", "https://labos.example");
  const ok = await s.t.query(api.emailStatus.status, { token: "ann" });
  expect(ok).toEqual({ configured: true, provider: "Brevo", missing: [] });
  expect(JSON.stringify(ok)).not.toContain("secret-key");
  await expect(s.t.query(api.emailStatus.status, {})).rejects.toThrow(/Unauthorized/);
});

test("test email: managers only, checks the address, says what to set up, then queues one email", async () => {
  const s = await labSetup();
  vi.stubEnv("BREVO_API_KEY", ""); vi.stubEnv("INVITE_FROM_EMAIL", ""); vi.stubEnv("APP_URL", "");
  await expect(s.t.mutation(api.emailStatus.sendTest, { token: "ann", to: "a@x.test", message: "hi" })).rejects.toThrow(/Forbidden/);
  await expect(s.t.mutation(api.emailStatus.sendTest, { token: "manager", to: "nope", message: "hi" })).rejects.toThrow(/email address/);
  await expect(s.t.mutation(api.emailStatus.sendTest, { token: "manager", to: "a@x.test", message: "hi" })).rejects.toThrow(/BREVO_API_KEY/);
  vi.stubEnv("BREVO_API_KEY", "k"); vi.stubEnv("INVITE_FROM_EMAIL", "labos@x.test"); vi.stubEnv("APP_URL", "https://labos.example");
  expect(await s.t.mutation(api.emailStatus.sendTest, { token: "manager", to: " A@X.test ", message: "hi" })).toEqual({ to: "a@x.test" });
  const queued = await s.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.includes("emailStatus")).map((f) => f.args[0]));
  expect(queued).toEqual([{ to: "a@x.test", from_name: "Max Manager", message: "hi" }]);
});
