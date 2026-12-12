/**
 * Plan emails (trial ending, renewal, payment due). Uses the same Brevo settings as invite emails (see inviteEmail.ts);
 * without them nothing is sent and the in-app notification is the only alert.
 */
import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { emailConfigured } from "./inviteEmail";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface PlanEmail { to: string; name: string; subject: string; body: string }

/** Send one plan email through Brevo, with optional attachments ({ name, content: base64 }). */
export async function brevoPlanEmail(a: PlanEmail, attachment?: { name: string; content: string }[]) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": process.env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { email: process.env.INVITE_FROM_EMAIL, name: "LabOS" },
      to: [{ email: a.to, name: a.name }],
      subject: a.subject,
      textContent: `Hi ${a.name},\n\n${a.body}\n\nSign in to LabOS and open Admin > Your plan for details.`,
      htmlContent: `<div style="font-family:Lato,Arial,sans-serif;color:#15192D;max-width:480px"><p>Hi ${esc(a.name)},</p><p>${esc(a.body)}</p>` +
        `<p style="color:#6b7085;font-size:13px">Sign in to LabOS and open Admin &gt; Your plan for details.</p></div>`,
      ...(attachment ? { attachment } : {}),
    }),
  });
  if (!res.ok) console.error(`Plan email to ${a.to} failed: ${res.status} ${await res.text()}`);
}

export const sendPlanEmail = internalAction({
  args: { to: v.string(), name: v.string(), subject: v.string(), body: v.string() },
  handler: async (_ctx, a) => {
    if (emailConfigured()) await brevoPlanEmail(a);
  },
});
