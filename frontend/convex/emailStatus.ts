/**
 * Admin > Email: whether LabOS can send email (through Brevo, see inviteEmail.ts), and a test send. Reports which
 * environment variables are missing by name only, never their values.
 */
import { query, mutation, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import { requireAuth, requireRole } from "./authHelper";
import { emailConfigured } from "./inviteEmail";
import { hitRateLimit } from "./security";

const NEEDED = ["BREVO_API_KEY", "INVITE_FROM_EMAIL", "APP_URL"] as const;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY = 86_400_000;

export const status = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    await requireAuth(ctx, token);
    return { configured: emailConfigured(), provider: "Brevo", missing: NEEDED.filter((k) => !process.env[k]) };
  },
});

/** Managers send themselves (or anyone) one short email to check delivery. 10 a day per person. */
export const sendTest = mutation({
  args: { token: v.optional(v.string()), to: v.string(), message: v.string() },
  handler: async (ctx, { token, to, message }) => {
    const me = await requireRole(ctx, token, "manager");
    const addr = to.trim().toLowerCase();
    if (!EMAIL.test(addr)) throw new ConvexError("Enter the email address to send the test to.");
    if (!emailConfigured()) throw new ConvexError(`Email isn't set up yet. Add ${NEEDED.join(", ")} in the Convex dashboard (Settings > Environment Variables).`);
    await hitRateLimit(ctx.db, `email-test:${me._id}`, 10, DAY);
    await ctx.scheduler.runAfter(0, internal.emailStatus.send, { to: addr, from_name: me.full_name, message: message.trim().slice(0, 1000) || "This is a test email from LabOS." });
    return { to: addr };
  },
});

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const send = internalAction({
  args: { to: v.string(), from_name: v.string(), message: v.string() },
  handler: async (_ctx, a) => {
    if (!emailConfigured()) return;
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: process.env.INVITE_FROM_EMAIL, name: "LabOS" },
        to: [{ email: a.to }],
        subject: "LabOS test email",
        textContent: `${a.message}\n\nSent by ${a.from_name} from LabOS to check that email works.`,
        htmlContent: `<div style="font-family:Lato,Arial,sans-serif;color:#15192D"><p style="white-space:pre-wrap">${esc(a.message)}</p>` +
          `<p style="color:#6b7085;font-size:13px">Sent by ${esc(a.from_name)} from LabOS to check that email works.</p></div>`,
      }),
    });
    if (!res.ok) console.error(`Test email to ${a.to} failed: ${res.status} ${await res.text()}`);
  },
});
