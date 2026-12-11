import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import { hubGuard } from "./authHelper";
// Students only reach this module if their PI allowed this hub.
const { requireAuth, requireRole } = hubGuard("Safety & Quality");

export const list = query({
  args: {
    token: v.optional(v.string()),
    severity: v.optional(v.string()),
    status: v.optional(v.string()),
    paginationOpts: v.optional(
      v.object({
        numItems: v.number(),
        cursor: v.union(v.string(), v.null()),
      })
    ),
  },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    let q = ctx.db.query("incidents").order("desc");

    if (args.severity) {
      q = ctx.db
        .query("incidents")
        .withIndex("by_severity", (q) => q.eq("severity", args.severity!))
        .order("desc");
    }

    if (args.status) {
      q = ctx.db
        .query("incidents")
        .withIndex("by_status", (q) => q.eq("status", args.status!))
        .order("desc");
    }

    const numItems = args.paginationOpts?.numItems ?? 20;
    const results = await q.take(numItems + 1);
    const hasMore = results.length > numItems;
    const page = hasMore ? results.slice(0, numItems) : results;

    const names = await Promise.all(page.map(async (i) => (await ctx.db.get(i.reported_by))?.full_name));
    return { page: page.map((i, n) => ({ ...i, reported_by_name: names[n] })), hasMore };
  },
});

export const get = query({
  args: { token: v.optional(v.string()), id: v.id("incidents") },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    return await ctx.db.get(args.id);
  },
});

export const create = mutation({
  args: {
    token: v.optional(v.string()),
    title: v.string(),
    description: v.optional(v.string()),
    incident_type: v.optional(v.string()),
    location: v.optional(v.string()),
    severity: v.string(),
    assigned_to: v.optional(v.id("users")),
    occurred_at: v.optional(v.number()),
    root_cause: v.optional(v.string()),
    corrective_action: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);

    const now = Date.now();
    return await ctx.db.insert("incidents", {
      title: args.title,
      description: args.description,
      incident_type: args.incident_type,
      location: args.location,
      severity: args.severity,
      status: "open",
      reported_by: userId,
      assigned_to: args.assigned_to,
      occurred_at: args.occurred_at,
      root_cause: args.root_cause,
      corrective_action: args.corrective_action,
      created_at: now,
      updated_at: now,
    });
  },
});

export const update = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("incidents"),
    title: v.optional(v.string()),
    description: v.optional(v.string()),
    incident_type: v.optional(v.string()),
    location: v.optional(v.string()),
    severity: v.optional(v.string()),
    status: v.optional(v.string()),
    assigned_to: v.optional(v.id("users")),
    occurred_at: v.optional(v.number()),
    root_cause: v.optional(v.string()),
    corrective_action: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);

    const { id, token: _token, ...fields } = args;
    const existing = await ctx.db.get(id);
    if (!existing) throw new ConvexError("Incident not found");

    const patch: Record<string, unknown> = { updated_at: Date.now() };
    if (fields.status && fields.status !== existing.status) patch.resolved_at = fields.status === "resolved" ? Date.now() : undefined;
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) patch[key] = value;
    }

    await ctx.db.patch(id, patch);
    return id;
  },
});

export const resolve = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("incidents"),
    root_cause: v.optional(v.string()),
    corrective_action: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);

    const existing = await ctx.db.get(args.id);
    if (!existing) throw new ConvexError("Incident not found");

    const now = Date.now();
    await ctx.db.patch(args.id, {
      status: "resolved",
      resolved_at: now,
      updated_at: now,
      ...(args.root_cause !== undefined && { root_cause: args.root_cause }),
      ...(args.corrective_action !== undefined && {
        corrective_action: args.corrective_action,
      }),
    });
    return args.id;
  },
});

/** Safety records are kept: only a manager, PI or admin can delete one. */
export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("incidents") },
  handler: async (ctx, { token, id }) => { await requireRole(ctx, token, "manager"); await ctx.db.delete(id); },
});
