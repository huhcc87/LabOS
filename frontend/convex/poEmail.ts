"use node";
/**
 * Emails a purchase order (see suppliers.emailOrder), with the PO as a PDF attachment, to the university's purchasing /
 * HR office, the vendor's sales rep, or anyone else listed. Same Brevo settings as invite emails; replies go to the
 * person who sent it, who also gets a copy.
 */
import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { emailConfigured } from "./inviteEmail";
import { poRows, poSubject, poText, type PoDetails } from "./poText";
import { poPdf } from "./poPdf";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const send = internalAction({
  args: { to: v.array(v.object({ email: v.string(), name: v.string() })), cc_sender: v.boolean(), message: v.string(), po: v.any() },
  handler: async (_ctx, a) => {
    if (!emailConfigured() || !a.to.length) return;
    const p = a.po as PoDetails;
    const greeting = a.to.length === 1 && a.to[0].name ? `Hello ${a.to[0].name}` : "Hello";
    const cell = "padding:4px 16px 4px 0;vertical-align:top";
    const html = `<div style="font-family:Lato,Arial,sans-serif;color:#15192D;max-width:600px">` +
      `<p>${esc(greeting)},</p><p>Please find purchase order <strong>${esc(p.po_number)}</strong> attached as a PDF. The details are below.</p>` +
      `<table style="border-collapse:collapse;font-size:14px">${poRows(p).map(([k, val]) => `<tr><td style="${cell};color:#6b7085">${esc(k)}</td><td style="${cell}"><strong>${esc(val)}</strong></td></tr>`).join("")}</table>` +
      (p.ship_to?.trim() ? `<p style="margin-bottom:4px"><strong>Ship to</strong></p><pre style="font-family:inherit;white-space:pre-wrap;margin:0">${esc(p.ship_to.trim())}</pre>` : "") +
      (p.items?.trim() ? `<p style="margin-bottom:4px"><strong>Items</strong></p><pre style="font-family:inherit;white-space:pre-wrap;margin:0">${esc(p.items.trim())}</pre>` : "") +
      (p.notes?.trim() ? `<p><strong>Notes:</strong> ${esc(p.notes.trim())}</p>` : "") +
      (a.message.trim() ? `<p style="white-space:pre-wrap">${esc(a.message.trim())}</p>` : "") +
      `<p>Thank you,<br>${esc(p.requester)}</p>` +
      `<p style="color:#6b7085;font-size:12px">Sent from LabOS. Reply to this email to reach ${esc(p.requester)}.</p></div>`;
    const recipients = new Set(a.to.map((t) => t.email));
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: process.env.INVITE_FROM_EMAIL, name: "LabOS" },
        ...(p.requester_email ? { replyTo: { email: p.requester_email, name: p.requester.slice(0, 70) } } : {}),
        to: a.to.map((t) => ({ email: t.email, ...(t.name ? { name: t.name.slice(0, 70) } : {}) })),
        ...(a.cc_sender && p.requester_email && !recipients.has(p.requester_email) ? { cc: [{ email: p.requester_email, name: p.requester.slice(0, 70) }] } : {}),
        subject: poSubject(p), textContent: poText(p, greeting, a.message), htmlContent: html,
        attachment: [{ name: `${p.po_number}.pdf`, content: Buffer.from(poPdf(p)).toString("base64") }],
      }),
    });
    if (!res.ok) console.error(`PO email ${p.po_number} failed: ${res.status} ${await res.text()}`);
  },
});
