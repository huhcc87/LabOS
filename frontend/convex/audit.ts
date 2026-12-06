import { query, mutation } from "./tenant";
import { v } from "convex/values";
import { requireAuth, requireRole } from "./authHelper";
import { auditCutoff } from "./planLimits";

// ── List audit logs (paginated, filter by entity_type) ────────────────────────

export const list = query({
  args: {
    token: v.optional(v.string()),
    entity_type: v.optional(v.string()),
    page: v.optional(v.number()),
    per_page: v.optional(v.number()),
    user_id: v.optional(v.id("users")),
  },
  handler: async (ctx, { token, entity_type, page, per_page, user_id }) => {
    const me = await requireRole(ctx, token, "admin");

    let logs;

    if (user_id !== undefined) {
      logs = await ctx.db
        .query("audit_logs")
        .withIndex("by_user", (q) => q.eq("user_id", user_id))
        .order("desc")
        .collect();
      if (entity_type) {
        logs = logs.filter((l) => l.entity_type === entity_type);
      }
    } else if (entity_type) {
      logs = await ctx.db
        .query("audit_logs")
        .withIndex("by_entity", (q) => q.eq("entity_type", entity_type))
        .order("desc")
        .collect();
    } else {
      logs = await ctx.db.query("audit_logs").order("desc").collect();
    }
    // The lab's plan decides how far back the audit trail can be viewed (entries are kept, only hidden).
    const cutoff = await auditCutoff(ctx, me);
    if (cutoff !== null) logs = logs.filter((l) => l.created_at >= cutoff);

    const perPage = per_page ?? 50;
    const pageNum = page ?? 1;
    const startIdx = (pageNum - 1) * perPage;
    // Name the person on each entry (the page shows who, not an id).
    const who = new Map<string, string>();
    const items = [];
    for (const l of logs.slice(startIdx, startIdx + perPage)) {
      if (l.user_id && !who.has(l.user_id)) { const u = (await ctx.db.get(l.user_id)) as { email?: string; full_name?: string } | null; who.set(l.user_id, u?.email ?? u?.full_name ?? ""); }
      items.push({ ...l, user_email: l.user_id ? who.get(l.user_id) ?? "" : "system" });
    }
    const total = logs.length;
    const totalPages = Math.ceil(total / perPage);

    return {
      items,
      total,
      page: pageNum,
      per_page: perPage,
      total_pages: totalPages,
      has_next: pageNum < totalPages,
      has_prev: pageNum > 1,
    };
  },
});

// ── Log an audit event ────────────────────────────────────────────────────────

export const log = mutation({
  args: {
    token: v.optional(v.string()),
    action: v.string(),
    entity_type: v.string(),
    entity_id: v.optional(v.string()),
    details: v.optional(v.string()),
  },
  handler: async (ctx, { token, action, entity_type, entity_id, details }) => {
    const userId = await requireAuth(ctx, token);

    return await ctx.db.insert("audit_logs", {
      user_id: userId ?? undefined,
      action: action,
      entity_type: entity_type,
      entity_id: entity_id,
      details: details,
      created_at: Date.now(),
    });
  },
});
