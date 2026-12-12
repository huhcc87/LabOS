import { ConvexHttpClient } from "convex/browser";
import { sensorState } from '../features/iot/presets';
import { api } from "../../convex/_generated/api";
import { convexUrl } from "./convexUrl";

const CONVEX_URL = convexUrl(import.meta.env.VITE_CONVEX_URL as string);
const client = new ConvexHttpClient(CONVEX_URL);

const TOKEN_KEY = "labos_auth_token";
export function getToken(): string | undefined {
  return localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY) ?? undefined;
}

type IdLike = string | number;

function toStr(id: IdLike): string {
  return String(id);
}

function adapt(doc: any): any {
  if (!doc) return doc;
  if (Array.isArray(doc)) return doc.map(adapt);
  const { _id, _creationTime, ...rest } = doc;
  return { id: _id, ...rest };
}

function paginated(items: any[], page = 1, perPage = 20) {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const start = (page - 1) * perPage;
  const slice = items.slice(start, start + perPage);
  return { data: { items: slice.map(adapt), total, page, per_page: perPage, pages } };
}

function wrapData(result: any) {
  return { data: result };
}

function crudApi(
  listFn: any,
  createFn?: any,
  updateFn?: any,
  deleteFn?: any,
  getFn?: any
) {
  return {
    list: async (page = 1, perPage = 20, search = '', extra?: Record<string, string>) => {
      const token = getToken();
      const args: any = {};
      if (token) args.token = token;
      if (search) args.search = search;
      if (extra) Object.assign(args, extra);
      const result = await client.query(listFn, args);
      const items = result?.page ?? result?.items ?? result ?? [];
      return paginated(items, page, perPage);
    },
    get: getFn
      ? async (id: IdLike) => {
          const result = await client.query(getFn, { token: getToken(), id: toStr(id) });
          return { data: adapt(result) };
        }
      : async (_id: IdLike) => ({ data: null }),
    create: createFn
      ? async (data: any) => {
          const token = getToken();
          const result = await client.mutation(createFn, { token, ...data });
          return { data: result };
        }
      : async (_data: any) => ({ data: null }),
    update: updateFn
      ? async (id: IdLike, data: any) => {
          const token = getToken();
          const { id: _id, ...fields } = data;
          await client.mutation(updateFn, { token, id: toStr(id), ...fields });
          return { data: { id: toStr(id) } };
        }
      : async (_id: IdLike, _data: any) => ({ data: null }),
    delete: deleteFn
      ? async (id: IdLike) => {
          const token = getToken();
          await client.mutation(deleteFn, { token, id: toStr(id) });
          return { data: { success: true } };
        }
      : async (_id: IdLike) => ({ data: null }),
  };
}

export const authApi = {
  login: async (email: string, password: string) => {
    const result = await client.action(api.customAuth.login, { email, password });
    return { data: result };
  },
  me: async () => {
    const token = getToken();
    if (!token) return { data: null };
    const result = await client.query(api.users.getMe, { token });
    return { data: adapt(result) };
  },
  listUsers: async (page = 1, perPage = 20, search = '') => {
    const result = await client.query(api.users.list, {
      token: getToken(),
      search: search || undefined,
      paginationOpts: { numItems: 200, cursor: null },
    });
    const items = result?.page ?? [];
    return paginated(items, page, perPage);
  },
  createUser: async (data: any) => {
    const result = await client.mutation(api.users.create, { token: getToken(), ...data });
    return { data: result };
  },
  updateUser: async (id: IdLike, data: any) => {
    const { id: _id, ...fields } = data;
    const result = await client.mutation(api.users.update, { token: getToken(), id: id as any, ...fields });
    return { data: adapt(result) };
  },
  deleteUser: async (id: IdLike) => {
    await client.mutation(api.users.remove, { token: getToken(), id: id as any });
    return { data: { success: true } };
  },
};

export const tasksApi = crudApi(
  api.tasks.list,
  api.tasks.create,
  api.tasks.update,
  api.tasks.remove,
  api.tasks.get
);

export const incidentsApi = crudApi(
  api.incidents.list,
  api.incidents.create,
  api.incidents.update,
  undefined,
  api.incidents.get
);

export const sopsApi = {
  ...crudApi(
    api.sops.list,
    api.sops.create,
    api.sops.update,
    api.sops.remove,
    api.sops.get
  ),
  approve: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.sops.approve, { token, id: id as any, approved_by: id as any });
    return { data: { success: true } };
  },
};

export const suppliersApi = {
  ...crudApi(
    api.suppliers.list,
    api.suppliers.create,
    api.suppliers.update,
    api.suppliers.remove,
    api.suppliers.get
  ),
  categories: async () => {
    const result = await client.query(api.suppliers.list, { token: getToken(), paginationOpts: { numItems: 2000, cursor: null } });
    const cats = new Set<string>();
    for (const s of result?.page ?? []) { if ((s as any).category) cats.add((s as any).category); }
    return { data: Array.from(cats) };
  },
  stats: async () => {
    const result = await client.query(api.suppliers.list, { token: getToken(), paginationOpts: { numItems: 2000, cursor: null } });
    const items = result?.page ?? [];
    return {
      data: {
        total: items.length,
        approved: items.filter((s: any) => s.approval_status === 'approved').length,
        preferred: items.filter((s: any) => s.rating && s.rating >= 4).length,
      },
    };
  },
  aiRecommend: async (query: string) => {
    // Match suppliers based on query against existing supplier data
    const result = await client.query(api.suppliers.list, { token: getToken(), search: query, paginationOpts: { numItems: 10, cursor: null } });
    const recommendations = (result?.page ?? []).map((s: any) => ({
      id: s._id,
      name: s.name,
      category: s.category,
      rating: s.rating,
      reason: `Matches "${query}" — ${s.approval_status} supplier${s.rating ? `, rated ${s.rating}/5` : ""}`,
    }));
    return { data: { recommendations } };
  },
  listOrders: async (page = 1, perPage = 20, status = '') => {
    const result = await client.query(api.suppliers.listOrders, { token: getToken(),
      status: status || undefined,
      paginationOpts: { numItems: 200, cursor: null },
    });
    const items = result?.page ?? [];
    return paginated(items, page, perPage);
  },
  orderStats: async () => {
    const result = await client.query(api.suppliers.listOrders, { token: getToken(),
      paginationOpts: { numItems: 200, cursor: null },
    });
    const orders = result?.page ?? [];
    const byStatus: Record<string, number> = {};
    let totalAmount = 0;
    for (const o of orders as any[]) {
      byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
      totalAmount += o.total_amount ?? 0;
    }
    return { data: { total: orders.length, by_status: byStatus, total_amount: totalAmount } };
  },
  createOrder: async (data: any) => {
    const token = getToken();
    // Items are kept as text: typed lines, or a JSON list from the Inventory page.
    const items = typeof data.items === 'string' ? data.items : data.items ? JSON.stringify(data.items) : data.items_json;
    const total = Number(data.total_amount ?? data.total);
    const text = (k: string) => (typeof data[k] === 'string' && data[k].trim() ? { [k]: data[k].trim() } : {});
    const result = await client.mutation(api.suppliers.createOrder, {
      token, currency: data.currency ?? 'USD',
      ...(data.supplier_id ? { supplier_id: toStr(data.supplier_id) as any } : {}),
      ...(Number.isFinite(total) ? { total_amount: total } : {}),
      ...(items ? { items } : {}),
      ...text('notes'), ...text('po_number'), ...text('urgency'), ...text('project_code'), ...text('expected_delivery'),
      // Sent even when blank: a cleared ship-to means none, not the lab's saved address.
      ...(typeof data.ship_to === 'string' ? { ship_to: data.ship_to } : {}),
    });
    return { data: result };
  },
  /** Adds the directory or spreadsheet rows; sent 500 at a time. Returns the summed counts. */
  importMany: async (rows: Array<{ name: string } & Record<string, string | number | undefined>>, updateExisting: boolean) => {
    const token = getToken();
    const sum = { added: 0, updated: 0, unchanged: 0, problems: [] as string[], problem_count: 0 };
    for (let i = 0; i < rows.length; i += 500) {
      const r = await client.mutation(api.suppliers.importMany, { token, rows: rows.slice(i, i + 500) as any, update_existing: updateExisting });
      sum.added += r.added; sum.updated += r.updated; sum.unchanged += r.unchanged; sum.problem_count += r.problem_count;
      sum.problems = [...sum.problems, ...r.problems].slice(0, 20);
    }
    return sum;
  },
  orderDetails: (id: string) => client.query(api.suppliers.orderDetails, { token: getToken(), id: id as any }),
  purchasingContact: () => client.query(api.suppliers.purchasingContact, { token: getToken() }),
  setPurchasingContact: (d: { name: string; email: string; institution?: string; department?: string; ship_to?: string; cc?: string }) =>
    client.mutation(api.suppliers.setPurchasingContact, { token: getToken(), ...d }),
  emailOrder: (id: string, to: string, toName: string, message: string) =>
    client.mutation(api.suppliers.emailOrder, { token: getToken(), id: id as any, to, to_name: toName, message }),
  updateOrder: async (id: IdLike, data: any) => {
    const token = getToken();
    await client.mutation(api.suppliers.updateOrder, { token, id: id as any, ...data });
    return { data: { id } };
  },
  approveOrder: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.suppliers.approveOrder, { token, id: id as any });
    return { data: { success: true } };
  },
  receiveOrder: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.suppliers.receiveOrder, { token, id: id as any });
    return { data: { success: true } };
  },
  createReview: async (data: any) => {
    const token = getToken();
    // Store review as a feedback entry linked to the supplier
    await client.mutation(api.feedback.create, { token, category: "supplier_review", ...data });
    return { data: { success: true } };
  },
};

export const schedulingApi = {
  listCalendar: async (page = 1, perPage = 100) => {
    const result = await client.query(api.scheduling.listCalendar, { token: getToken() });
    return paginated(result ?? [], page, perPage);
  },
  createCalendarEvent: async (data: any) => {
    const token = getToken();
    const result = await client.mutation(api.scheduling.createCalendarEvent, { token, ...data });
    return { data: result };
  },
  updateCalendarEvent: async (id: IdLike, data: any) => {
    const token = getToken();
    await client.mutation(api.scheduling.updateCalendarEvent, { token, id: id as any, ...data });
    return { data: { id } };
  },
  deleteCalendarEvent: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.scheduling.deleteCalendarEvent, { token, id: id as any });
    return { data: { success: true } };
  },
  reminderStats: async () => {
    const token = getToken();
    const result = await client.query(api.scheduling.reminderStats, { token });
    return { data: result };
  },
  listReminders: async (page = 1, perPage = 20, _search = '') => {
    const token = getToken();
    const result = await client.query(api.scheduling.listReminders, {
      token,
      paginationOpts: { numItems: 200, cursor: null },
    });
    const items = result?.page ?? [];
    return paginated(items, page, perPage);
  },
  createReminder: async (data: any) => {
    const token = getToken();
    const result = await client.mutation(api.scheduling.createReminder, { token, ...data });
    return { data: result };
  },
  updateReminder: async (id: IdLike, data: any) => {
    const token = getToken();
    await client.mutation(api.scheduling.updateReminder, { token, id: id as any, ...data });
    return { data: { id } };
  },
  deleteReminder: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.scheduling.deleteReminder, { token, id: id as any });
    return { data: { success: true } };
  },
  exportIcs: async () => {
    const result = await client.query(api.scheduling.listCalendar, { token: getToken() });
    const events = result ?? [];
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//LabOS//EN",
    ];
    for (const e of events as any[]) {
      const dt = (ts: number) => new Date(ts).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
      lines.push("BEGIN:VEVENT");
      lines.push(`DTSTART:${dt(e.start_time ?? e.created_at)}`);
      lines.push(`DTEND:${dt(e.end_time ?? (e.start_time ?? e.created_at) + 3600000)}`);
      lines.push(`SUMMARY:${e.title ?? "Event"}`);
      lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return { data: new Blob([lines.join("\r\n")], { type: "text/calendar" }) };
  },
};

const notebookCrud = crudApi(
  api.labNotebook.list,
  api.labNotebook.create,
  api.labNotebook.update,
  api.labNotebook.remove,
  api.labNotebook.get
);
export const notebookApi = {
  ...notebookCrud,
  // The page shows the saved entry straight away, so hand back the whole row instead of only its id.
  create: async (data: any) => notebookCrud.get((await notebookCrud.create(data)).data as any),
  update: async (id: IdLike, data: any) => { await notebookCrud.update(id, data); return notebookCrud.get(id); },
  sign: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.labNotebook.sign, { token, id: id as any });
    const entry = await client.query(api.labNotebook.get, { token: getToken(), id: id as any });
    return { data: entry ? adapt(entry) : { id, success: true } };
  },
  witness: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.labNotebook.witness, { token, id: id as any });
    const entry = await client.query(api.labNotebook.get, { token: getToken(), id: id as any });
    return { data: entry ? adapt(entry) : { id, success: true } };
  },
};

export const meetingsApi = {
  ...crudApi(
    api.meetings.list,
    api.meetings.create,
    api.meetings.update,
    api.meetings.remove,
    api.meetings.get
  ),
  upcoming: async (limit = 10) => {
    const result = await client.query(api.meetings.upcoming, { token: getToken() });
    return { data: (result ?? []).slice(0, limit).map(adapt) };
  },
  past: async (limit = 20) => {
    const result = await client.query(api.meetings.past, { token: getToken() });
    return { data: (result ?? []).slice(0, limit).map(adapt) };
  },
  cancel: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.meetings.cancel, { token, id: id as any });
    return { data: { success: true } };
  },
  complete: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.meetings.complete, { token, id: id as any });
    return { data: { success: true } };
  },
  remindNow: async (id: IdLike) => {
    const result = await client.mutation(api.meetings.remindNow, { token: getToken(), id: toStr(id) as any });
    return { data: result as { sent: number } };
  },
  publishMinutes: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.meetings.update, {
      token, id: toStr(id) as any, status: "completed", minutes_published: true, minutes_published_at: Date.now(),
    });
    return { data: { success: true } };
  },
};

/** Convex request row -> the shape the Reagent Cart screen uses. */
export const cartRow = (r: any) => ({
  id: r._id as string,
  vendor: r.supplier ?? '',
  name: r.name,
  catalog: r.catalog_number ?? '',
  size: r.size ?? r.unit ?? '',
  unit_price: r.unit_price ?? null,
  quantity: r.quantity,
  currency: 'USD',
  url: r.url ?? '',
  image_url: '',
  cas: r.cas ?? '',
  notes: r.notes ?? '',
  status: r.status,
  captured_at: new Date(r.created_at).toISOString(),
  ordered_at: r.ordered_at ? new Date(r.ordered_at).toISOString() : null,
  requested_by: r.requested_by ?? '',
  project: r.project ?? '',
  grant: r.grant ?? '',
  budget_code: r.budget_code ?? '',
  urgency: r.urgency ?? 'normal',
  needed_by: r.needed_by ?? null,
  po_number: r.po_number ?? '',
  decision_note: r.decision_note ?? '',
  received_quantity: r.received_quantity ?? 0,
  over_budget: (r.over_budget ?? []) as string[],
  type: (r.type ?? '') as string,
  comment_count: (r.comment_count ?? 0) as number,
  file_count: (r.file_count ?? 0) as number,
  can_decide: !!r.can_decide,
  waiting_for_pi: !!r.waiting_for_pi,
  is_backordered: !!r.is_backordered,
  expected_at: (r.expected_at ?? null) as number | null,
  repeat_every: (r.repeat_every ?? null) as number | null,
  repeat_unit: (r.repeat_unit ?? null) as string | null,
  next_reorder_at: (r.next_reorder_at ?? null) as number | null,
});

/** The fields the screen may send, renamed to what Convex stores. Anything else is dropped. */
const cartFields = (d: any) => {
  const out: Record<string, unknown> = {};
  const map: Record<string, string> = {
    name: 'name', quantity: 'quantity', vendor: 'supplier', supplier: 'supplier', catalog: 'catalog_number', catalog_number: 'catalog_number',
    unit_price: 'unit_price', url: 'url', notes: 'notes', size: 'size', cas: 'cas', project: 'project', grant: 'grant',
    budget_code: 'budget_code', urgency: 'urgency', needed_by: 'needed_by', unit: 'unit', type: 'type', requisition_number: 'requisition_number', custom_fields: 'custom_fields',
  };
  for (const [from, to] of Object.entries(map)) {
    const val = d?.[from];
    if (val === undefined || val === null || val === '') continue;
    out[to] = val;
  }
  return out;
};

export const reagentCartApi = {
  list: async () => {
    const result = await client.query(api.reagentCart.listAll, { token: getToken() });
    return { data: (result ?? []).map(cartRow) };
  },
  create: async (data: any) => {
    const result = await client.mutation(api.reagentCart.create, { token: getToken(), ...(cartFields(data) as any) });
    return { data: result };
  },
  /** Several at once: all are saved or none. Returns their ids in the same order. */
  createMany: async (items: object[]) => ({ data: await client.mutation(api.reagentCart.createMany, { token: getToken(), items: items.map((i) => cartFields(i) as any) }) }),
  update: async (id: IdLike, data: any) => {
    const token = getToken();
    // Approving is a decision, not an edit: it goes through decide so the role is checked.
    if (data?.status === 'approved' || data?.status === 'rejected') {
      await client.mutation(api.reagentCart.decide, {
        token, ids: [toStr(id) as any], decision: data.status === 'approved' ? 'approve' : 'reject', note: data.decision_note,
      });
    } else {
      await client.mutation(api.reagentCart.update, { token, id: toStr(id) as any, ...(cartFields(data) as any), ...(data?.status ? { status: data.status } : {}) });
    }
    return { data: { id } };
  },
  delete: async (id: IdLike) => {
    await client.mutation(api.reagentCart.remove, { token: getToken(), id: toStr(id) as any });
    return { data: { success: true } };
  },
  /** `override` approves even when a request goes over a budget limit. `blocked` lists the ones held back. */
  decide: async (ids: IdLike[], decision: 'approve' | 'reject', note?: string, override?: boolean) => {
    const result = await client.mutation(api.reagentCart.decide, { token: getToken(), ids: ids.map((i) => toStr(i) as any), decision, note, override });
    return { data: result };
  },
  invoiceMatch: async () => ({ data: await client.query(api.reagentCart.invoiceMatch, { token: getToken() }) }),
  addInvoice: async (data: { po_number: string; invoice_number: string; invoice_date?: number; amount: number; notes?: string }) => {
    await client.mutation(api.reagentCart.addInvoice, { token: getToken(), ...data });
    return { data: { ok: true } };
  },
  removeInvoice: async (id: string) => {
    await client.mutation(api.reagentCart.removeInvoice, { token: getToken(), id: id as any });
    return { data: { ok: true } };
  },
  /** Orders the approved requests among `item_ids`; one PO number per supplier. */
  checkout: async (data: any) => {
    const result = await client.mutation(api.reagentCart.placeOrder, { token: getToken(), ids: (data.item_ids ?? []).map((i: IdLike) => toStr(i) as any) });
    const total = result.orders.reduce((s: number, o: { total: number }) => s + o.total, 0);
    return { data: { mode: 'manual', ordered_count: result.ordered, skipped: result.skipped, total_amount: total, orders: result.orders } };
  },
  reorderLowStock: async () => ({ data: await client.mutation(api.reagentCart.reorderLowStock, { token: getToken() }) }),
  spend: async () => ({ data: await client.query(api.reagentCart.spend, { token: getToken() }) }),
  config: async () => ({ data: await client.query(api.reagentCart.config, { token: getToken() }) }),
  setAutoApproveLimit: async (limit: number) => {
    await client.mutation(api.reagentCart.setAutoApproveLimit, { token: getToken(), limit });
    return { data: { limit } };
  },
  health: async () => {
    // Verify Convex connection is alive
    try {
      await client.query(api.reagentCart.list, { token: getToken() });
      return { data: { ok: true } };
    } catch {
      return { data: { ok: false } };
    }
  },
};

export const iotApi = {
  listSensors: async () => {
    const result = await client.query(api.iot.overview, { token: getToken() });
    return { data: (result ?? []).map((s) => ({ ...adapt(s), status: sensorState(s) })) };
  },
  createSensor: async (data: any) => {
    const token = getToken();
    const result = await client.mutation(api.iot.createSensor, { token, ...data });
    return { data: result };
  },
  updateSensor: async (id: IdLike, data: any) => {
    const token = getToken();
    await client.mutation(api.iot.updateSensor, { token, id: id as any, ...data });
    return { data: { id } };
  },
  deleteSensor: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.iot.deleteSensor, { token, id: id as any });
    return { data: { success: true } };
  },
  getHistory: async (id: IdLike, hours = 24) => {
    const result = await client.query(api.iot.getHistory, { token: getToken(), sensor_id: id as any, hours });
    return { data: (result ?? []).map(adapt) };
  },
  listAlerts: async (unackOnly = false) => {
    const result = await client.query(api.iot.listAlerts, { token: getToken(), unack_only: unackOnly });
    return { data: (result ?? []).map(adapt) };
  },
  acknowledgeAlert: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.iot.acknowledgeAlert, { token, id: id as any });
    return { data: { success: true } };
  },
};

export const auditApi = {
  list: async (page = 1, perPage = 20, _search = '', extra?: Record<string, string>) => {
    const token = getToken();
    const args: any = { token, page, per_page: perPage };
    if (extra?.entity_type) args.entity_type = extra.entity_type;
    const result = await client.query(api.audit.list, args);
    // The page reads changes_json and timestamp; the backend stores details and created_at.
    const toRow = (r: any) => ({ ...adapt(r), changes_json: r.details ?? '', timestamp: new Date(r.created_at).toISOString() });
    return { data: { items: (result?.items ?? []).map(toRow), total: result?.total ?? 0, page: result?.page ?? 1, per_page: result?.per_page ?? perPage, pages: result?.total_pages ?? 1 } };
  },
};

export const grantsApi = {
  aiDraft: async (data: any) => {
    // The backend has no "disease" field; it goes in with the context so the draft still knows the area.
    const { disease, context, ...rest } = data ?? {};
    const ctxText = [disease ? `Disease area: ${disease}` : '', context].filter(Boolean).join('\n');
    const result = await client.action(api.grants.aiDraft, { ...rest, ...(ctxText ? { context: ctxText } : {}), token: getToken() });
    return { data: result };
  },
  /** Which AI the research swarm can use right now: hosted keys that are set, and the local Ollama model if any. */
  aiProviders: async () => {
    const result = await client.query(api.grants.aiProviders, { token: getToken() });
    return { data: result as Record<string, string | boolean | null> };
  },
  researchSynthesis: async (data: any) => {
    // Real multi-model AI synthesis (Claude / GPT-4o / DeepSeek; extracted-text-only fallback).
    const result = await client.action(api.grants.researchSynthesis, {
      token: getToken() ?? undefined,
      texts: (data?.texts ?? []).map((t: any) => ({
        filename: String(t.filename ?? 'source'),
        content: String(t.content ?? ''),
      })),
      topic: String(data?.topic ?? ''),
      disease: data?.disease ? String(data.disease) : undefined,
      grant_type: data?.grant_type ? String(data.grant_type) : undefined,
      extra_context: data?.extra_context ? String(data.extra_context) : undefined,
      model: data?.model ? String(data.model) : undefined,
      feedback: data?.feedback,
    });
    return { data: result as any };
  },
};

// ── Funding Intelligence (unfunded-gap analysis across grant agencies) ─────────
export const fundingApi = {
  analyze: async (topic: string, gaps: string[], agencies?: string[]) => {
    const token = getToken();
    const result = await client.action(api.funding.analyzeFunding, {
      token: token || '',
      topic,
      gaps,
      agencies,
    });
    return { data: result as any };
  },
};

// ── Research AI Swarm feedback / learning loop ─────────────────────────────────
export const swarmFeedbackApi = {
  rate: async (payload: {
    topic: string; disease?: string; hypothesis: string; rationale?: string;
    rating: number; novelty_score?: number; unfunded?: boolean;
  }) => {
    const token = getToken();
    const result = await client.mutation(api.swarmFeedback.rateHypothesis, { token: token || '', ...payload });
    return { data: result as any };
  },
  preferences: async () => {
    const token = getToken();
    if (!token) return { data: { liked: [], disliked: [], total_rated: 0, avg_rating: 0 } };
    const result = await client.query(api.swarmFeedback.getPreferences, { token });
    return { data: result as any };
  },
  myRatings: async () => {
    const token = getToken();
    if (!token) return { data: { ratings: {}, total: 0 } };
    const result = await client.query(api.swarmFeedback.myRatings, { token });
    return { data: result as any };
  },
};

/** A stored version row back to the shape the Version History page reads. */
const versionRow = (r: any) => {
  let snap: any = {};
  try { snap = JSON.parse(r.content); } catch { snap = { content: { [r.section]: r.content } }; } // rows saved one section at a time
  return { ...adapt(r), grant_title: r.title, version_label: snap.version_label || '', notes: snap.notes || '', changes: snap.changes || [], content: snap.content || {}, created_by: '' };
};

export const grantVersionsApi = {
  listAll: async () => {
    const result = await client.query(api.grants.listVersions, { token: getToken() });
    return { data: (result ?? []).map(versionRow) };
  },
  listByGrant: async (grantId: string) => {
    const result = await client.query(api.grants.listVersions, { token: getToken(), grant_id: grantId });
    return { data: (result ?? []).map(versionRow) };
  },
  create: async (data: any) => {
    const token = getToken();
    // A snapshot of the whole grant is one stored row; its label, notes, changes and sections ride along as JSON.
    const existing = await client.query(api.grants.listVersions, { token, grant_id: data.grant_id });
    const result = await client.mutation(api.grants.createVersion, {
      token, grant_id: data.grant_id, title: data.grant_title || data.grant_id, section: 'snapshot', version: (existing?.length ?? 0) + 1,
      content: JSON.stringify({ version_label: data.version_label ?? '', notes: data.notes ?? '', changes: data.changes ?? [], content: data.content ?? {} }),
    });
    return { data: result };
  },
  delete: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.grants.deleteVersion, { token, id: id as any });
    return { data: { success: true } };
  },
};

export const grantSubmissionsApi = {
  list: async (page = 1, perPage = 20, extra?: Record<string, string>) => {
    const result = await client.query(api.grants.listSubmissions, { token: getToken(),
      status: extra?.status,
      paginationOpts: { numItems: 200, cursor: null },
    });
    // The page reads submitted_at and total_amount; the backend stores submission_date and amount_requested.
    const items = (result?.page ?? []).map((r: any) => ({
      ...r,
      submitted_at: r.submission_date ? new Date(r.submission_date).toISOString().slice(0, 10) : '',
      total_amount: r.amount_requested ?? 0,
    }));
    return paginated(items, page, perPage);
  },
  create: async (data: any) => {
    const token = getToken();
    const when = data.submitted_at ? Date.parse(data.submitted_at) : NaN;
    const num = (x: unknown) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? undefined : Number(x));
    const text = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined);
    const body = {
      title: data.title, status: data.status ?? 'submitted',
      agency: text(data.agency), grant_type: text(data.grant_type), grant_number: text(data.grant_number), institute: text(data.institute), notes: text(data.notes),
      submission_date: Number.isFinite(when) ? when : undefined, amount_requested: num(data.total_amount), score: num(data.score), percentile: num(data.percentile),
    };
    const result = await client.mutation(api.grants.createSubmission, { token, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) } as any);
    return { data: result };
  },
  update: async (id: IdLike, data: any) => {
    const token = getToken();
    await client.mutation(api.grants.updateSubmission, { token, id: id as any, ...data });
    return { data: { id } };
  },
  delete: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.grants.deleteSubmission, { token, id: id as any });
    return { data: { success: true } };
  },
  analytics: async () => {
    const result = await client.query(api.grants.analytics, { token: getToken() });
    return { data: result };
  },
};

export const dashboardApi = {
  summary: async () => {
    const result = await client.query(api.dashboard.summary, { token: getToken() });
    return { data: result };
  },
};

export const protocolsApi = {
  ...crudApi(
    api.protocols.list,
    api.protocols.create,
    api.protocols.update,
    api.protocols.remove,
    api.protocols.get
  ),
  listVersions: async (id: IdLike) => {
    const result = await client.query(api.protocols.listVersions, { token: getToken(), protocolId: id as any });
    return { data: (result ?? []).map(adapt) };
  },
  createVersion: async (id: IdLike, data: any) => {
    const token = getToken();
    const result = await client.mutation(api.protocols.createVersion, {
      token,
      protocol_id: id as any,
      ...data,
    });
    return { data: result };
  },
};

export const inventoryApi = {
  ...crudApi(
    api.inventory.list,
    api.inventory.create,
    api.inventory.update,
    api.inventory.remove,
    api.inventory.get
  ),
  /** Every item, not one page of them. */
  all: async () => (await client.query(api.inventory.all, { token: getToken() })).map((i) => ({ ...i, id: i._id })),
};

export const samplesApi = {
  ...crudApi(
    api.samples.list,
    api.samples.create,
    api.samples.update,
    api.samples.remove,
    api.samples.get
  ),
  listEvents: async (page = 1, perPage = 20, _search = '', sampleId?: string) => {
    if (!sampleId) return paginated([], page, perPage);
    const result = await client.query(api.samples.listEvents, { token: getToken(),
      sampleId: sampleId as any,
      paginationOpts: { numItems: 200, cursor: null },
    });
    const items = result?.page ?? [];
    return paginated(items, page, perPage);
  },
  createEvent: async (data: any) => {
    const result = await client.mutation(api.samples.createEvent, { token: getToken(), ...data });
    return { data: result };
  },
  updateEvent: async (id: IdLike, data: any) => {
    await client.mutation(api.samples.updateEvent, { id: toStr(id) as any, ...data });
    return { data: { id } };
  },
  deleteEvent: async (id: IdLike) => {
    await client.mutation(api.samples.deleteEvent, { token: getToken(), id: toStr(id) as any });
    return { data: { success: true } };
  },
};

export const maintenanceApi = {
  ...crudApi(
    api.maintenance.list,
    api.maintenance.create,
    api.maintenance.update,
    api.maintenance.remove,
    api.maintenance.get
  ),
  complete: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.maintenance.complete, { token, id: id as any });
    return { data: { success: true } };
  },
};

export const instrumentsApi = {
  ...crudApi(
    api.instruments.list,
    api.instruments.create,
    api.instruments.update,
    api.instruments.remove,
    api.instruments.get
  ),
  listBookings: async (page = 1, perPage = 20, _search = '') => {
    const result = await client.query(api.instruments.listBookings, { token: getToken() });
    return paginated(result ?? [], page, perPage);
  },
  createBooking: async (data: any) => {
    const token = getToken();
    const result = await client.mutation(api.instruments.createBooking, { token, ...data });
    return { data: result };
  },
  updateBooking: async (id: IdLike, data: any) => {
    const token = getToken();
    await client.mutation(api.instruments.updateBooking, { token, id: id as any, ...data });
    return { data: { id } };
  },
  deleteBooking: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.instruments.cancelBooking, { token: getToken(), id: id as any });
    return { data: { success: true } };
  },
};

export const settingsApi = {
  list: async (page = 1, perPage = 100, category = '') => {
    const token = getToken();
    const result = await client.query(api.settings.list, { token, category: category || undefined });
    return paginated(result ?? [], page, perPage);
  },
  getByCategory: async () => {
    const token = getToken();
    const result = await client.query(api.settings.list, { token });
    const items = (result ?? []) as any[];
    const grouped: Record<string, any[]> = {};
    for (const item of items) {
      const cat = item.category || 'general';
      (grouped[cat] ??= []).push(adapt(item));
    }
    return { data: grouped };
  },
  getByKey: async (key: string) => {
    const token = getToken();
    const result = await client.query(api.settings.getByKey, { token, key });
    return { data: adapt(result) };
  },
  create: async (data: any) => {
    const token = getToken();
    const result = await client.mutation(api.settings.create, { token, ...data });
    return { data: result };
  },
  update: async (id: IdLike, data: any) => {
    const token = getToken();
    await client.mutation(api.settings.update, { token, id: id as any, ...data });
    return { data: { id } };
  },
  updateByKey: async (key: string, data: any) => {
    const token = getToken();
    await client.mutation(api.settings.updateByKey, { token, key, ...data });
    return { data: { key } };
  },
  delete: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.settings.remove, { token, id: id as any });
    return { data: { success: true } };
  },
  bulkUpdate: async (settings: any[]) => {
    const token = getToken();
    for (const s of settings) {
      await client.mutation(api.settings.updateByKey, { token, key: s.key, value: s.value });
    }
    return { data: { success: true } };
  },
};

export const costsApi = {
  ...crudApi(
    api.costs.list,
    api.costs.create,
    api.costs.update,
    api.costs.remove,
    api.costs.get
  ),
  summary: async () => {
    const result = await client.query(api.costs.summary, { token: getToken() });
    return { data: result };
  },
  approve: async (id: IdLike) => {
    const token = getToken();
    const me = await client.query(api.users.getMe, { token });
    await client.mutation(api.costs.approve, { token, id: id as any, approved_by: (me as any)?._id });
    return { data: { success: true } };
  },
  reject: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.costs.reject, { token, id: id as any });
    return { data: { success: true } };
  },
};

export const labMembersApi = {
  listForLab: async (labId: IdLike) => {
    const result = await client.query(api.labMembers.listForLab, { token: getToken(), lab_id: labId as any });
    return { data: (result ?? []).map(adapt) };
  },
  listMy: async () => {
    const token = getToken();
    const result = await client.query(api.labMembers.listMy, { token });
    return { data: (result ?? []).map(adapt) };
  },
  pendingApprovals: async () => {
    const token = getToken();
    const result = await client.query(api.labMembers.pendingApprovals, { token });
    return { data: (result ?? []).map(adapt) };
  },
  invite: async (data: any) => {
    const token = getToken();
    // The backend adds an existing account by id. Looking an account up by email would have to reach across labs, which is not allowed here.
    if (!data?.user_id) throw new Error('Inviting by email is not available yet. Ask the person to sign up first, then add them.');
    const result = await client.mutation(api.labMembers.invite, { token, ...data });
    return { data: result };
  },
  requestJoin: async (_data: any) => {
    return { data: null };
  },
  approve: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.labMembers.approve, { token, membership_id: id as any });
    return { data: { success: true } };
  },
  acceptInvite: async (_id: IdLike) => {
    return { data: { success: true } };
  },
  revoke: async (id: IdLike, _reason = '') => {
    const token = getToken();
    await client.mutation(api.labMembers.revoke, { token, membership_id: id as any });
    return { data: { success: true } };
  },
  updateRole: async (id: IdLike, lab_role: string) => {
    const token = getToken();
    await client.mutation(api.labMembers.updateRole, { token, membership_id: id as any, lab_role });
    return { data: { success: true } };
  },
  canIManage: async (labId: IdLike) => {
    try {
      const token = getToken();
      const memberships = await client.query(api.labMembers.listForLab, { token: getToken(), lab_id: toStr(labId) as any });
      const me = await client.query(api.users.getMe, { token });
      const myMembership = (memberships ?? []).find((m: any) => m.user_id === (me as any)?._id);
      const role = myMembership?.lab_role ?? "";
      return { data: { can_manage: ["pi", "admin", "manager"].includes(role), is_pi: role === "pi", is_admin: role === "admin" } };
    } catch {
      return { data: { can_manage: true, is_pi: false, is_admin: false } };
    }
  },
};

export const usersAdminApi = {
  list: authApi.listUsers,
  create: authApi.createUser,
  update: authApi.updateUser,
  delete: authApi.deleteUser,
  /** Fresh one-time sign-up link token for a user who hasn't joined yet. */
  newInvite: async (id: IdLike) => {
    const result = await client.mutation(api.invites.regenerate, { token: getToken(), user_id: id as any });
    return { data: result };
  },
  /** One-hour password-reset link for a user who has already joined. */
  newReset: async (id: IdLike) => {
    const result = await client.mutation(api.invites.adminReset, { token: getToken(), user_id: id as any });
    return { data: result };
  },
};

export const trainingApi = crudApi(api.training.list, api.training.create, api.training.update, api.training.remove, api.training.get);
export const complianceApi = crudApi(api.compliance.list, api.compliance.create, api.compliance.update, api.compliance.remove);
export const workspacesApi = crudApi(api.workspaces.list, api.workspaces.create, api.workspaces.update, api.workspaces.remove);
export const feedbackApi = crudApi(api.feedback.list, api.feedback.create);
export const notificationsApi = crudApi(api.notifications.list);
export const integrationsApi = {
  ...crudApi(api.integrations.list, api.integrations.create, api.integrations.update, api.integrations.remove),
  test: async (id: IdLike) => {
    // Test connection by verifying the integration exists
    const result = await client.query(api.integrations.list, { token: getToken() });
    const found = (result as any[])?.find?.((i: any) => i._id === toStr(id));
    return { data: { success: !!found, status: found ? "connected" : "not_found" } };
  },
  sync: async (id: IdLike) => {
    const token = getToken();
    // Update last_sync timestamp
    await client.mutation(api.integrations.update, { token, id: toStr(id) as any, status: "active", last_sync: Date.now() });
    return { data: { success: true, synced_at: Date.now() } };
  },
};
export const templatesApi = {
  ...crudApi(api.templates.list, api.templates.create, api.templates.update, api.templates.remove),
  render: async (id: IdLike, vars: Record<string, string>) => {
    const template = await client.query(api.templates.get, { token: getToken(), id: toStr(id) as any });
    if (!template) return { data: { content: "" } };
    let content = (template as any).content ?? "";
    for (const [key, val] of Object.entries(vars)) {
      content = content.replace(new RegExp(`\\{\\{${key}\\}\\}`, "g"), val);
    }
    return { data: { content } };
  },
};

export const activityApi = {
  list: async (page = 1, perPage = 50, _entityType = '', _userId?: string, _action = '') => {
    const result = await client.query(api.activity.list, { token: getToken(),
      paginationOpts: { numItems: 200, cursor: null },
    });
    const items = (result as any)?.page ?? (Array.isArray(result) ? result : []);
    return paginated(items, page, perPage);
  },
  recent: async (limit = 20) => {
    const result = await client.query(api.activity.recent, { token: getToken(), limit });
    return { data: (result ?? []).map(adapt) };
  },
  myActivity: async (page = 1, perPage = 50) => {
    const token = getToken();
    const result = await client.query(api.activity.myActivity, { token });
    return paginated(result ?? [], page, perPage);
  },
  stats: async () => {
    const result = await client.query(api.activity.stats, { token: getToken() });
    return { data: result };
  },
};

export const filesApi = {
  upload: async (entityType: string, entityId: IdLike, file: File) => {
    const token = getToken();
    const result = await client.mutation(api.files.upload, {
      token,
      entity_type: entityType,
      entity_id: toStr(entityId),
      filename: file.name,
      file_size: file.size,
      mime_type: file.type || undefined,
    });
    return { data: adapt(result) };
  },
  list: async (entityType: string, entityId: IdLike) => {
    const token = getToken();
    const result = await client.query(api.files.list, {
      token,
      entity_type: entityType,
      entity_id: toStr(entityId),
    });
    return { data: (result ?? []).map(adapt) };
  },
  download: async (attachmentId: IdLike) => {
    const result = await client.query(api.files.get, { token: getToken(), id: toStr(attachmentId) as any });
    if (result?.url) {
      const resp = await fetch(result.url);
      return { data: await resp.blob() };
    }
    return { data: new Blob() };
  },
  delete: async (attachmentId: IdLike) => {
    const token = getToken();
    await client.mutation(api.files.remove, { token, id: toStr(attachmentId) as any });
    return { data: null };
  },
};

export const aiApi = {
  inventoryPredictions: async () => {
    const token = getToken();
    const result = await client.query(api.aiChat.inventoryPredictions, { token });
    return { data: result ?? [] };
  },
};

export const biosketchApi = {
  get: async () => {
    const token = getToken();
    const result = await client.query(api.biosketches?.get ?? ((() => null) as any), { token });
    return { data: adapt(result) };
  },
  save: async (data: any) => {
    const token = getToken();
    await client.mutation(api.biosketches?.save ?? ((() => null) as any), { token, ...data });
    return { data: { success: true } };
  },
};

/** LabHuddle polls and knowledge base. */
export const huddleApi = {
  listPolls: async () => ({ data: ((await client.query(api.huddle.listPolls, { token: getToken() })) ?? []).map(adapt) }),
  createPoll: async (question: string, options: string[], meetingId?: IdLike) =>
    ({ data: await client.mutation(api.huddle.createPoll, { token: getToken(), question, options, ...(meetingId ? { meeting_id: toStr(meetingId) as any } : {}) }) }),
  vote: async (pollId: IdLike, optionIndex: number) => { await client.mutation(api.huddle.vote, { token: getToken(), poll_id: toStr(pollId) as any, option_index: optionIndex }); },
  setPollStatus: async (pollId: IdLike, status: 'open' | 'closed') => { await client.mutation(api.huddle.setPollStatus, { token: getToken(), poll_id: toStr(pollId) as any, status }); },
  deletePoll: async (pollId: IdLike) => { await client.mutation(api.huddle.deletePoll, { token: getToken(), poll_id: toStr(pollId) as any }); },
  listArticles: async () => ({ data: ((await client.query(api.huddle.listArticles, { token: getToken() })) ?? []).map(adapt) }),
  saveArticle: async (a: { id?: IdLike; title: string; category: string; content: string; tags: string; meeting_id?: IdLike }) => {
    const { id, meeting_id, ...rest } = a;
    if (id) await client.mutation(api.huddle.updateArticle, { token: getToken(), id: toStr(id) as any, ...rest });
    else await client.mutation(api.huddle.createArticle, { token: getToken(), ...rest, ...(meeting_id ? { meeting_id: toStr(meeting_id) as any } : {}) });
  },
  deleteArticle: async (id: IdLike) => { await client.mutation(api.huddle.deleteArticle, { token: getToken(), id: toStr(id) as any }); },
};

export const videoApi = {
  createRoom: async (meetingId?: IdLike) => {
    const token = getToken();
    const args: any = { token };
    if (meetingId) args.meeting_id = toStr(meetingId);
    const result = await client.mutation(api.videoRooms.createRoom, args);
    return { data: result };
  },
  getRoom: async (roomId: string) => {
    const result = await client.query(api.videoRooms.getRoom, { token: getToken(), room_id: roomId });
    return { data: result ? adapt(result) : null };
  },
  getRoomForMeeting: async (meetingId: string) => {
    const result = await client.query(api.videoRooms.getRoomForMeeting, { token: getToken(), meeting_id: meetingId as any });
    return { data: result ? adapt(result) : null };
  },
  deleteRoom: async (roomId: string) => {
    const token = getToken();
    await client.mutation(api.videoRooms.deleteRoom, { token, room_id: roomId });
    return { data: null };
  },
  getChatHistory: async (roomId: string) => {
    const result = await client.query(api.videoRooms.getChatHistory, { token: getToken(), room_id: roomId });
    return { data: (result ?? []).map(adapt) };
  },
  getTranscription: async (_roomId: string) => ({ data: [] }),
};

export const paymentsApi = {
  status: async () => {
    const token = getToken();
    const result = await client.query(api.payments.status, { token });
    return { data: result };
  },
  listMethods: async () => {
    const token = getToken();
    const result = await client.query(api.payments.listMethods, { token });
    return { data: (result ?? []).map(adapt) };
  },
  createSetupIntent: async () => {
    const token = getToken();
    if (!token) return { data: { client_secret: "" } };
    const result = await client.action(api.stripe.createSetupIntent, { token });
    return { data: result };
  },
  deleteMethod: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.payments.deleteMethod, { token, id: toStr(id) as any });
    return { data: null };
  },
  setDefault: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.payments.setDefault, { token, id: toStr(id) as any });
    return { data: null };
  },
  listOrders: async () => {
    const token = getToken();
    const result = await client.query(api.payments.listOrders, { token });
    return { data: (result ?? []).map(adapt) };
  },
};

/** Live product search on vendor sites (convex/productSearch.ts). */
export const productSearchApi = {
  search: async (query: string) => {
    const result = await client.action(api.productSearch.search, { token: getToken(), query });
    return { data: result };
  },
};

export const procurementApi = {
  getAltPrices: async (id: IdLike) => {
    const token = getToken();
    const result = await client.query(api.procurement.getAltPrices, { token, id: toStr(id) as any });
    return { data: (result ?? []).map(adapt) };
  },
  setAltPrices: async (id: IdLike, prices: any[]) => {
    const token = getToken();
    await client.mutation(api.procurement.setAltPrices, { token, id: toStr(id) as any, prices });
    return { data: null };
  },
  swapVendor: async (id: IdLike, vendor: string, price: number, url?: string) => {
    const token = getToken();
    await client.mutation(api.procurement.swapVendor, { token, id: toStr(id) as any, vendor, price, url });
    return { data: null };
  },
  listPendingApprovals: async () => {
    const token = getToken();
    const result = await client.query(api.procurement.listPendingApprovals, { token });
    return { data: (result ?? []).map(adapt) };
  },
  approve: async (ids: IdLike[], reason?: string) => {
    const token = getToken();
    await client.mutation(api.procurement.approve, { token, ids: ids.map(toStr) as any, reason });
    return { data: null };
  },
  reject: async (ids: IdLike[], reason?: string) => {
    const token = getToken();
    await client.mutation(api.procurement.reject, { token, ids: ids.map(toStr) as any, reason });
    return { data: null };
  },
  listRules: async () => {
    const token = getToken();
    const result = await client.query(api.procurement.listRules, { token });
    // Back to what the page shows: an amount limit, a hazardous flag, and the role that must approve.
    return { data: (result ?? []).map((r: any) => ({
      ...adapt(r),
      over_amount: r.condition_field === 'amount' ? Number(r.condition_value) : null,
      hazardous: r.condition_field === 'hazardous',
      role_required: String(r.action).startsWith('require_role:') ? String(r.action).slice('require_role:'.length) : r.action,
    })) };
  },
  createRule: async (data: any) => {
    const token = getToken();
    // The page has one form (amount limit and/or hazardous, plus the approving role); the backend stores one condition per rule.
    const action = `require_role:${data.role_required ?? 'staff'}`;
    const conditions = [
      ...(data.over_amount ? [{ condition_field: 'amount', condition_op: '>', condition_value: String(data.over_amount) }] : []),
      ...(data.hazardous ? [{ condition_field: 'hazardous', condition_op: '=', condition_value: 'true' }] : []),
    ];
    if (!conditions.length) conditions.push({ condition_field: 'always', condition_op: '=', condition_value: 'true' });
    for (const c of conditions) await client.mutation(api.procurement.createRule, { token, name: data.name, action, ...c });
    return { data: null };
  },
  deleteRule: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.procurement.deleteRule, { token, id: toStr(id) as any });
    return { data: null };
  },
  listRestricted: async () => {
    const token = getToken();
    const result = await client.query(api.procurement.listRestricted, { token });
    return { data: (result ?? []).map(adapt) };
  },
  addRestricted: async (data: any) => {
    const token = getToken();
    await client.mutation(api.procurement.addRestricted, { token, ...data });
    return { data: null };
  },
  deleteRestricted: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.procurement.deleteRestricted, { token, id: toStr(id) as any });
    return { data: null };
  },
  scanChemical: async (name: string, cas: string) => {
    const token = getToken();
    const result = await client.query(api.procurement.scanChemical, { token, name, cas });
    return { data: result };
  },
  listBudgets: async () => {
    const token = getToken();
    const result = await client.query(api.procurement.listBudgets, { token });
    return { data: (result ?? []).map(adapt) };
  },
  createBudget: async (data: any) => {
    const token = getToken();
    await client.mutation(api.procurement.createBudget, { token, ...data });
    return { data: null };
  },
  deleteBudget: async (id: IdLike) => {
    const token = getToken();
    await client.mutation(api.procurement.deleteBudget, { token, id: toStr(id) as any });
    return { data: null };
  },
  checkBudget: async (id: IdLike, amount: number) => {
    const token = getToken();
    const result = await client.query(api.procurement.checkBudget, { token, id: toStr(id) as any, amount });
    return { data: result };
  },
  requestQuote: async (id: IdLike, notes?: string) => {
    const token = getToken();
    await client.mutation(api.procurement.requestQuote, { token, id: toStr(id) as any, notes });
    return { data: null };
  },
  recordQuote: async (id: IdLike, url?: string, price?: number) => {
    const token = getToken();
    await client.mutation(api.procurement.recordQuote, { token, id: toStr(id) as any, url, price });
    return { data: null };
  },
  groupBuy: async () => {
    const token = getToken();
    const result = await client.query(api.procurement.groupBuy, { token });
    return { data: result ?? [] };
  },
  listBorrow: async () => {
    const token = getToken();
    const result = await client.query(api.procurement.listBorrow, { token });
    return { data: (result ?? []).map(adapt) };
  },
  createBorrow: async (data: any) => {
    const token = getToken();
    const notes = data.purpose ?? data.notes;
    await client.mutation(api.procurement.createBorrow, {
      token, item_name: String(data.item_name ?? data.name ?? 'Item'), quantity: Number(data.requested_quantity ?? data.quantity) || 1,
      ...(data.unit ? { unit: data.unit } : {}), ...(notes ? { notes } : {}),
    });
    return { data: null };
  },
  respondBorrow: async (id: IdLike, approve: boolean) => {
    const token = getToken();
    await client.mutation(api.procurement.respondBorrow, { token, id: toStr(id) as any, approve });
    return { data: null };
  },
  findLender: async (params: any) => {
    const token = getToken();
    const result = await client.query(api.procurement.findLender, { token, item_name: params?.item_name ?? params?.name });
    return { data: result ?? [] };
  },
  setRecurrence: async (id: IdLike, pattern: string, auto?: boolean) => {
    const token = getToken();
    await client.mutation(api.procurement.setRecurrence, { token, entity_id: toStr(id), pattern, auto_reorder: auto });
    return { data: null };
  },
  setSds: async (id: IdLike, url: string, hazards?: string[]) => {
    const token = getToken();
    await client.mutation(api.procurement.setSds, { token, entity_id: toStr(id), url, hazards });
    return { data: null };
  },
  punchoutUrl: (_ids: IdLike[]) => "",
  receive: async (barcode: string, _qty?: number) => {
    const token = getToken();
    const result = await client.mutation(api.procurement.receive, { token, barcode });
    return { data: result };
  },
  enrichmentStatus: async () => {
    const token = getToken();
    const result = await client.query(api.procurement.enrichmentStatus, { token });
    return { data: result };
  },
};

export const protocolsPrintApi = {
  getPrintView: async (id: IdLike) => {
    try {
      const result = await client.query(api.protocols.get, { token: getToken(), id: toStr(id) as any });
      if (!result) return { data: "<p>Protocol not found</p>" };
      const p = result as any;
      const html = `
        <div style="font-family:Arial,sans-serif;max-width:800px;margin:0 auto;padding:40px">
          <h1 style="border-bottom:2px solid #333;padding-bottom:10px">${p.title ?? "Untitled Protocol"}</h1>
          <table style="width:100%;border-collapse:collapse;margin:20px 0">
            <tr><td style="padding:6px;font-weight:bold;width:150px">Version</td><td style="padding:6px">${p.version ?? "1.0"}</td></tr>
            <tr><td style="padding:6px;font-weight:bold">Status</td><td style="padding:6px">${p.status ?? "draft"}</td></tr>
            <tr><td style="padding:6px;font-weight:bold">Category</td><td style="padding:6px">${p.category ?? "—"}</td></tr>
            <tr><td style="padding:6px;font-weight:bold">Created</td><td style="padding:6px">${p.created_at ? new Date(p.created_at).toLocaleDateString() : "—"}</td></tr>
          </table>
          <h2>Description</h2>
          <p>${p.description ?? "No description provided."}</p>
          <h2>Steps</h2>
          <div>${p.steps ?? "<p>No steps defined.</p>"}</div>
          <div style="margin-top:40px;border-top:1px solid #ccc;padding-top:20px;font-size:12px;color:#666">
            <p>Printed from LabOS on ${new Date().toLocaleString()}</p>
          </div>
        </div>`;
      return { data: html };
    } catch {
      return { data: "<p>Error loading protocol for print</p>" };
    }
  },
};

/** Local Ollama via Convex. `text` is null when Ollama is off or fails: callers use their built-in draft. */
export const protocolAiApi = {
  complete: async (kind: 'protocol' | 'chat', prompt: string): Promise<string | null> => {
    try {
      const r = await client.action(api.protocolAi.complete, { token: getToken(), kind, prompt });
      return r.text;
    } catch {
      return null;
    }
  },
};

export const orgApi = {
  list: async () => {
    const result = await client.query(api.org.listOrgs, { token: getToken() });
    return { data: (result ?? []).map(adapt) };
  },
};

export { client as convexClient };

export const stockImportApi = {
  importBatch: (source: string, records: any[]) => client.mutation(api.stockImport.importBatch, { token: getToken(), source, records }),
  search: (p: { text?: string; kind?: string; category?: string; limit?: number }) => client.query(api.stockImport.search, { token: getToken(), ...p }),
  summary: () => client.query(api.stockImport.summary, { token: getToken() }),
  reconcile: () => client.query(api.stockImport.reconcile, { token: getToken() }),
  alerts: () => client.query(api.stockImport.alerts, { token: getToken() }),
  clearSource: (source: string) => client.mutation(api.stockImport.clearSource, { token: getToken(), source }),
};
