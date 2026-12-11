/** Emails alert summaries through the same Brevo settings as invites (see inviteEmail.ts). Without them nothing is sent; the bell still shows every alert. */
import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { emailConfigured } from "./inviteEmail";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const send = internalAction({
  args: { to: v.string(), name: v.string(), subject: v.string(), sections: v.array(v.object({ title: v.string(), items: v.array(v.string()) })), outside: v.optional(v.boolean()) }, // outside: someone with no LabOS account
  handler: async (_ctx, { to, name, subject, sections, outside }) => {
    if (!emailConfigured()) return;
    const link = process.env.APP_URL!.replace(/\/+$/, "");
    const text = sections.map((s) => [s.title, ...s.items.map((i) => `  - ${i}`)].join("\n")).join("\n\n");
    const html = sections.map((s) => `<p style="margin:16px 0 6px"><b>${esc(s.title)}</b></p>${s.items.length ? `<ul style="margin:0;padding-left:20px">${s.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}`).join("");
    const foot = outside ? "Sent by the lab through LabOS. Contact the lab with any question about it." : "A manager in your lab can change these alerts under Admin, Alerts.";
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: process.env.INVITE_FROM_EMAIL, name: "LabOS" }, to: [{ email: to, name }], subject,
        textContent: `Hi ${name},\n\n${text}\n\n${outside ? "" : `Open LabOS: ${link}\n`}${foot}`,
        htmlContent: `<div style="font-family:Arial,sans-serif;color:#15192D;max-width:560px"><p>Hi ${esc(name)},</p>${html}${outside ? "" : `<p style="margin-top:20px"><a href="${esc(link)}">Open LabOS</a></p>`}<p style="color:#6b7085;font-size:13px">${foot}</p></div>`,
      }),
    });
    if (!res.ok) console.error(`Alert email failed: ${res.status} ${await res.text()}`);
  },
});
