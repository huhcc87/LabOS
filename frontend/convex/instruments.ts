import { query, mutation } from "./tenant";
import { v } from "convex/values";
import { ConvexError } from "convex/values";
import { hubGuard, hasRole } from "./authHelper";
import { FREE, offerSlot, slotProblem } from "./bookingRules";
import type { TenantMutationCtx } from "./tenant";
import type { Id } from "./_generated/dataModel";
// Students only reach this module if their PI allowed this hub.
const { requireAuth, requireRole } = hubGuard("Lab Hub");

export const list = query({
  args: {
    token: v.optional(v.string()),
    search: v.optional(v.string()),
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
    const numItems = args.paginationOpts?.numItems ?? 20;
    const cursor = args.paginationOpts?.cursor ?? null;

    if (args.search && !args.status) {
      const results = await ctx.db
        .query("instruments")
        .withSearchIndex("search_name", (q) =>
          q.search("name", args.search!)
        )
        .take(numItems);
      return { page: results, isDone: true, continueCursor: null };
    }

    const result = await ctx.db
      .query("instruments")
      .paginate({ numItems, cursor });

    let filtered = result.page;

    if (args.status) {
      filtered = filtered.filter((i) => i.status === args.status);
    }

    if (args.search) {
      const term = args.search.toLowerCase();
      filtered = filtered.filter(
        (i) =>
          i.name.toLowerCase().includes(term) ||
          (i.model ?? "").toLowerCase().includes(term) ||
          (i.serial_number ?? "").toLowerCase().includes(term) ||
          (i.location ?? "").toLowerCase().includes(term)
      );
    }

    return { ...result, page: filtered };
  },
});

export const get = query({
  args: { token: v.optional(v.string()), id: v.id("instruments") },
  handler: async (ctx, args) => {
    await requireAuth(ctx, args.token);
    return await ctx.db.get(args.id);
  },
});

export const create = mutation({
  args: {
    token: v.optional(v.string()),
    name: v.string(),
    model: v.optional(v.string()),
    serial_number: v.optional(v.string()),
    location: v.optional(v.string()),
    status: v.string(),
    last_calibrated: v.optional(v.number()),
    next_calibration: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);
    if (!hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only an admin or PI can add instruments.");
    const { token: _, ...fields } = args;
    const key = (x?: string) => (x ?? "").trim().toLowerCase();
    const dup = (await ctx.db.query("instruments").collect()).find((i) => i.status !== "retired" && key(i.name) === key(fields.name) && key(i.location) === key(fields.location));
    if (dup) throw new ConvexError(`${dup.name}${dup.location ? ` in ${dup.location}` : ""} is already listed.`);
    const now = Date.now();
    return await ctx.db.insert("instruments", {
      ...fields,
      created_at: now,
      updated_at: now,
    });
  },
});

export const update = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("instruments"),
    name: v.optional(v.string()),
    model: v.optional(v.string()),
    serial_number: v.optional(v.string()),
    location: v.optional(v.string()),
    status: v.optional(v.string()),
    last_calibrated: v.optional(v.number()),
    next_calibration: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireRole(ctx, args.token, "manager"); // status and calibration dates decide who can book
    const { id, token: _, ...fields } = args;
    const patch: Record<string, unknown> = { updated_at: Date.now() };
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) patch[key] = value;
    }
    await ctx.db.patch(id, patch);
    return await ctx.db.get(id);
  },
});

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("instruments") },
  handler: async (ctx, args) => {
    await requireRole(ctx, args.token, "manager");
    await ctx.db.delete(args.id);
    return { success: true };
  },
});

// ── Bookings ────────────────────────────────────────────────────────────────

export const listBookings = query({
  args: { token: v.optional(v.string()),
    instrumentId: v.optional(v.id("instruments")),
    userId: v.optional(v.id("users")),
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
    const numItems = args.paginationOpts?.numItems ?? 50;
    const cursor = args.paginationOpts?.cursor ?? null;

    let dbQuery;
    if (args.instrumentId) {
      dbQuery = ctx.db
        .query("bookings")
        .withIndex("by_instrument", (q) =>
          q.eq("instrument_id", args.instrumentId!)
        );
    } else if (args.userId) {
      dbQuery = ctx.db
        .query("bookings")
        .withIndex("by_user", (q) => q.eq("user_id", args.userId!));
    } else {
      dbQuery = ctx.db.query("bookings").withIndex("by_start");
    }

    const result = await dbQuery.paginate({ numItems, cursor });

    if (args.status) {
      result.page = result.page.filter((b) => b.status === args.status);
    }

    return result;
  },
});

export const createBooking = mutation({
  args: {
    token: v.optional(v.string()),
    instrument_id: v.id("instruments"),
    user_id: v.id("users"),
    start_time: v.number(),
    end_time: v.number(),
    purpose: v.optional(v.string()),
    notes: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx, args.token);
    if (args.user_id !== userId && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only an admin or PI can book for someone else.");
    const inst = await ctx.db.get(args.instrument_id);
    const problem = inst ? await slotProblem(ctx, inst, args.user_id, args) : "Instrument not found.";
    if (problem) throw new ConvexError(problem);
    return await ctx.db.insert("bookings", {
      instrument_id: args.instrument_id,
      user_id: args.user_id,
      start_time: args.start_time,
      end_time: args.end_time,
      purpose: args.purpose,
      notes: args.notes,
      status: "confirmed",
      created_at: Date.now(),
    });
  },
});

/** The booking, if it is yours or you are an admin / PI. */
async function ownBooking(ctx: TenantMutationCtx, token: string | undefined, id: Id<"bookings">) {
  const userId = await requireAuth(ctx, token);
  const b = await ctx.db.get(id);
  if (!b) throw new ConvexError("Booking not found.");
  if (b.user_id !== userId && !hasRole((await ctx.db.get(userId))!.role, "manager")) throw new ConvexError("Only the person who booked, or an admin / PI, can change this booking.");
  return b;
}

export const updateBooking = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("bookings"),
    start_time: v.optional(v.number()),
    end_time: v.optional(v.number()),
    purpose: v.optional(v.string()),
    notes: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const b = await ownBooking(ctx, args.token, args.id);
    const { id, token: _, ...fields } = args;
    if (fields.status && fields.status !== b.status && !FREE.includes(fields.status)) throw new ConvexError("A booking can only be cancelled or completed here.");
    if (fields.start_time !== undefined || fields.end_time !== undefined) {
      const inst = await ctx.db.get(b.instrument_id);
      const problem = inst && (await slotProblem(ctx, inst, b.user_id, { start_time: fields.start_time ?? b.start_time, end_time: fields.end_time ?? b.end_time }, id));
      if (problem) throw new ConvexError(problem);
    }
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) patch[key] = value;
    }
    await ctx.db.patch(id, patch);
    return await ctx.db.get(id);
  },
});

export const cancelBooking = mutation({
  args: { token: v.optional(v.string()), id: v.id("bookings") },
  handler: async (ctx, args) => {
    const b = await ownBooking(ctx, args.token, args.id);
    await ctx.db.patch(args.id, { status: "cancelled" });
    await offerSlot(ctx, b);
    return await ctx.db.get(args.id);
  },
});
