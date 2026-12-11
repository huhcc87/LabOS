/** Shared fixture: Lab A (PI, manager, two staff) and Lab B (PI), each signed in. */
import { convexTest } from "convex-test";
import schema from "../../convex/schema";
import { sha256Hex } from "../../convex/cryptoSecrets";

const modules = import.meta.glob("../../convex/**/*.ts");

export async function labSetup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const labA = await ctx.db.insert("labs", { name: "Lab A", created_at: now });
    const labB = await ctx.db.insert("labs", { name: "Lab B", created_at: now });
    const person = async (name: string, role: string, lab: typeof labA, token: string) => {
      const id = await ctx.db.insert("users", { email: `${token}@x.test`, full_name: name, role, home_lab_id: lab, hashed_password: "x", is_active: true, totp_enabled: false, failed_login_attempts: 0, created_at: now, updated_at: now });
      await ctx.db.insert("sessions", { user_id: id, token: await sha256Hex(token), expires_at: now + 1e9, created_at: now });
      return id;
    };
    return {
      labA, labB,
      pi: await person("Pat PI", "pi", labA, "pi"),
      manager: await person("Max Manager", "manager", labA, "manager"),
      ann: await person("Ann Staff", "staff", labA, "ann"),
      bob: await person("Bob Staff", "staff", labA, "bob"),
      otherPi: await person("Other PI", "pi", labB, "other"),
    };
  });
  return { t, ...ids };
}
