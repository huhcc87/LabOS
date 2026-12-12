/**
 * The quote-request email a vendor gets (see quotes.send). Sent with the same Brevo settings as invite emails.
 * Replies go to the person who asked, and the button opens the vendor's private reply page.
 */
import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { emailConfigured } from "./inviteEmail";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const send = internalAction({
  args: {
    to: v.string(), vendor: v.string(), lab: v.string(), from_name: v.string(), reply_to: v.string(), link: v.string(), message: v.string(),
    item: v.object({ name: v.string(), catalog: v.string(), size: v.string(), quantity: v.number(), unit: v.string(), cas: v.string() }),
  },
  handler: async (_ctx, a) => {
    if (!emailConfigured()) return;
    const rows: [string, string][] = [["Item", a.item.name], ["Catalog #", a.item.catalog], ["Size", a.item.size], ["Quantity", `${a.item.quantity}${a.item.unit ? ` ${a.item.unit}` : ""}`], ["CAS", a.item.cas]];
    const shown = rows.filter(([, val]) => val);
    const text = [
      `Hello ${a.vendor},`, "", `${a.from_name} at ${a.lab} would like a quote for:`, ...shown.map(([k, val]) => `  ${k}: ${val}`), "",
      ...(a.message ? [a.message, ""] : []),
      `Send your price, lead time and quote number here (no account needed, the link works for 30 days):`, a.link, "",
      `Or reply to this email. Thank you!`,
    ].join("\n");
    const html = `<div style="font-family:Lato,Arial,sans-serif;color:#15192D;max-width:520px">` +
      `<p>Hello ${esc(a.vendor)},</p><p>${esc(a.from_name)} at <strong>${esc(a.lab)}</strong> would like a quote for:</p>` +
      `<table style="border-collapse:collapse;font-size:14px">${shown.map(([k, val]) => `<tr><td style="padding:4px 16px 4px 0;color:#6b7085">${esc(k)}</td><td style="padding:4px 0"><strong>${esc(val)}</strong></td></tr>`).join("")}</table>` +
      (a.message ? `<p>${esc(a.message)}</p>` : "") +
      `<p style="margin:24px 0"><a href="${esc(a.link)}" style="background:#15192D;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700">Send your quote</a></p>` +
      `<p style="color:#6b7085;font-size:13px">No account needed; the link works for 30 days. You can also reply to this email.</p></div>`;
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: process.env.INVITE_FROM_EMAIL, name: "LabOS" },
        replyTo: { email: a.reply_to, name: a.from_name.slice(0, 70) },
        to: [{ email: a.to, name: a.vendor.slice(0, 70) }],
        subject: `Quote request from ${a.lab}: ${a.item.name}`.slice(0, 200),
        textContent: text, htmlContent: html,
      }),
    });
    if (!res.ok) console.error(`Quote request to ${a.to} failed: ${res.status} ${await res.text()}`);
  },
});
