import { query, mutation } from "./tenant";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { hasRole, hubGuard } from "./authHelper";
// Students only reach this module if their PI allowed this hub.
const { requireAuth } = hubGuard("Lab Hub");

/** Adds the names of the author, signer and witness. */
async function withNames(ctx: Pick<QueryCtx, "db">, e: Doc<"lab_notebook">) {
  const name = async (id?: Id<"users">) => (id ? (await ctx.db.get(id))?.full_name : undefined);
  return { ...e, author_name: await name(e.author_id), signed_by_name: await name(e.signed_by), witness_name: await name(e.witnessed_by) };
}

// ── List ──────────────────────────────────────────────────────────────────────

export const list = query({
  args: {
    token: v.optional(v.string()),
    search: v.optional(v.string()),
    author_id: v.optional(v.id("users")),
    experiment_type: v.optional(v.string()),
    paginationOpts: v.optional(
      v.object({ numItems: v.number(), cursor: v.union(v.string(), v.null()) })
    ),
  },
  handler: async (ctx, { token, search, author_id, experiment_type, paginationOpts }) => {
    await requireAuth(ctx, token);
    const numItems = paginationOpts?.numItems ?? 50;

    let docs;

    if (search && search.trim().length > 0) {
      docs = await ctx.db
        .query("lab_notebook")
        .withSearchIndex("search_title", (q) =>
          author_id
            ? q.search("title", search).eq("author_id", author_id)
            : q.search("title", search)
        )
        .collect();
    } else if (author_id) {
      docs = await ctx.db
        .query("lab_notebook")
        .withIndex("by_author", (q) => q.eq("author_id", author_id))
        .order("desc")
        .collect();
    } else {
      docs = await ctx.db.query("lab_notebook").order("desc").collect();
    }

    if (experiment_type) docs = docs.filter((d) => d.experiment_type === experiment_type);

    // Manual cursor pagination
    const cursor = paginationOpts?.cursor ?? null;
    let startIndex = 0;
    if (cursor) {
      const idx = docs.findIndex((d) => d._id === cursor);
      if (idx !== -1) startIndex = idx + 1;
    }

    const page = docs.slice(startIndex, startIndex + numItems);
    const nextCursor =
      startIndex + numItems < docs.length
        ? page[page.length - 1]?._id ?? null
        : null;

    return { page: await Promise.all(page.map((e) => withNames(ctx, e))), nextCursor, isDone: nextCursor === null };
  },
});

// ── Get ───────────────────────────────────────────────────────────────────────

export const get = query({
  args: { token: v.optional(v.string()), id: v.id("lab_notebook") },
  handler: async (ctx, { token, id }) => {
    await requireAuth(ctx, token);
    const entry = await ctx.db.get(id);
    return entry && (await withNames(ctx, entry));
  },
});

// ── Create ────────────────────────────────────────────────────────────────────

export const create = mutation({
  args: {
    token: v.optional(v.string()),
    title: v.string(),
    content: v.optional(v.string()),
    tags: v.optional(v.string()),
    experiment_type: v.optional(v.string()),
  },
  handler: async (ctx, { token, title, content, tags, experiment_type }) => {
    const userId = await requireAuth(ctx, token);

    const now = Date.now();
    return await ctx.db.insert("lab_notebook", {
      title: title,
      content: content,
      tags: tags,
      experiment_type,
      author_id: userId,
      is_locked: false,
      created_at: now,
      updated_at: now,
    });
  },
});

// ── Update ────────────────────────────────────────────────────────────────────

export const update = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("lab_notebook"),
    title: v.optional(v.string()),
    content: v.optional(v.string()),
    tags: v.optional(v.string()),
    experiment_type: v.optional(v.string()),
  },
  handler: async (ctx, { token, id, ...fields }) => {
    const userId = await requireAuth(ctx, token);

    const entry = await ctx.db.get(id);
    if (!entry) throw new ConvexError("Notebook entry not found");
    if (entry.is_locked) {
      throw new ConvexError(
        "This notebook entry is locked and cannot be modified. " +
          "Locked entries are read-only to preserve scientific integrity."
      );
    }
    if (entry.author_id !== userId) throw new ConvexError("Only the author can change this entry.");

    const updates = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined)
    );

    await ctx.db.patch(id, { ...updates, updated_at: Date.now() });
  },
});

// ── Remove ────────────────────────────────────────────────────────────────────

export const remove = mutation({
  args: { token: v.optional(v.string()), id: v.id("lab_notebook") },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);

    const entry = await ctx.db.get(id);
    if (!entry) throw new ConvexError("Notebook entry not found");
    if (entry.is_locked) {
      throw new ConvexError(
        "Cannot delete a locked notebook entry. " +
          "Locked entries are archived for scientific record-keeping."
      );
    }
    // A PI can clear up drafts left behind by people who have gone.
    if (entry.author_id !== userId && !hasRole((await ctx.db.get(userId))?.role ?? "", "pi")) {
      throw new ConvexError("Only the author or a PI can delete this entry.");
    }

    await ctx.db.delete(id);
  },
});

// ── Sign ──────────────────────────────────────────────────────────────────────

/**
 * Sign a notebook entry. Sets signed_at = now and locks the entry so it
 * cannot be subsequently modified. Only the author can sign; the signer is the signed-in person.
 */
export const sign = mutation({
  args: { token: v.optional(v.string()), id: v.id("lab_notebook") },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);

    const entry = await ctx.db.get(id);
    if (!entry) throw new ConvexError("Notebook entry not found");

    if (entry.signed_at) {
      throw new ConvexError("This entry has already been signed.");
    }
    if (entry.author_id !== userId) throw new ConvexError("Only the author can sign this entry.");

    await ctx.db.patch(id, {
      signed_at: Date.now(),
      signed_by: userId,
      is_locked: true,
      updated_at: Date.now(),
    });
  },
});

// ── Witness ───────────────────────────────────────────────────────────────────

/**
 * Witness a signed notebook entry. The witness is the signed-in person and must
 * not be the author. Sets witnessed_by and witnessed_at, once.
 */
export const witness = mutation({
  args: {
    token: v.optional(v.string()),
    id: v.id("lab_notebook"),
  },
  handler: async (ctx, { token, id }) => {
    const userId = await requireAuth(ctx, token);

    const entry = await ctx.db.get(id);
    if (!entry) throw new ConvexError("Notebook entry not found");

    if (!entry.signed_at) {
      throw new ConvexError(
        "Cannot witness an unsigned entry. The entry must be signed before witnessing."
      );
    }

    if (entry.witnessed_at) throw new ConvexError("This entry has already been witnessed.");

    if (userId === entry.author_id) {
      throw new ConvexError(
        "The witness must be a different person from the author of the notebook entry."
      );
    }

    await ctx.db.patch(id, {
      witnessed_by: userId,
      witnessed_at: Date.now(),
      updated_at: Date.now(),
    });
  },
});
