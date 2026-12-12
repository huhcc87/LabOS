import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { approvalValidator } from "./protocolRules";

export default defineSchema({
  // ── Sessions (custom password auth) ──────────────────────────────────
  sessions: defineTable({
    user_id: v.id("users"),
    token: v.string(),
    expires_at: v.number(),
    created_at: v.number(),
  }).index("by_token", ["token"]).index("by_user", ["user_id"]),

  // One-time sign-in links made from the terminal (./run-local.sh --login-link). Only the hash is stored.
  login_links: defineTable({
    user_id: v.id("users"),
    code_hash: v.string(),
    expires_at: v.number(),
  }).index("by_code", ["code_hash"]),

  // Long-lived key for the LabOS Reagent Capture browser extension. One live key per person; only the hash is stored.
  // Not a lab table: it belongs to a person, and the lab is read from that person when the key is used.
  extension_keys: defineTable({
    user_id: v.id("users"),
    key_hash: v.string(),
    key_hint: v.string(), // last 4 characters, so a person can tell which key they hold
    created_at: v.number(),
    last_used_at: v.optional(v.number()),
    revoked_at: v.optional(v.number()),
  }).index("by_hash", ["key_hash"]).index("by_user", ["user_id"]),

  // ── Users ────────────────────────────────────────────────────────────
  // Sliding-window counters that slow down password guessing and abuse. Shared by every function instance.
  rate_limits: defineTable({
    key: v.string(),
    window_start: v.number(),
    count: v.number(),
  }).index("by_key", ["key"]),

  // Right-to-erasure requests: a person asks, an admin reviews.
  erasure_requests: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    reason: v.optional(v.string()),
    status: v.string(),
    reviewed_by: v.optional(v.id("users")),
    rejection_reason: v.optional(v.string()),
    created_at: v.number(),
    reviewed_at: v.optional(v.number()),
  }).index("by_lab", ["lab_id"]).index("by_user", ["user_id"]),

  users: defineTable({
    email: v.string(),
    hashed_password: v.string(),
    full_name: v.string(),
    role: v.union(
      v.literal("superadmin"), v.literal("admin"), v.literal("pi"),
      v.literal("manager"), v.literal("staff"), v.literal("trainee")
    ),
    is_active: v.boolean(),
    department: v.optional(v.string()),
    phone: v.optional(v.string()),
    avatar_url: v.optional(v.string()),
    totp_secret: v.optional(v.string()),
    totp_enabled: v.boolean(),
    // SHA-256 hashes of unused one-time recovery codes for when the authenticator is lost.
    recovery_codes: v.optional(v.array(v.string())),
    failed_login_attempts: v.number(),
    locked_until: v.optional(v.number()),
    data_classification_clearance: v.optional(v.string()),
    stripe_customer_id: v.optional(v.string()),
    // Academic position (BSc, MSc, PG, PhD, Postdoc) — a label, separate from the permission role.
    position: v.optional(v.string()),
    // PI-controlled access: the student's PI and the hubs that PI allows.
    pi_id: v.optional(v.id("users")),
    allowed_hubs: v.optional(v.array(v.string())),
    // The lab this person belongs to. A super admin can look at another lab by setting active_lab_id.
    home_lab_id: v.optional(v.id("labs")),
    active_lab_id: v.optional(v.id("labs")),
    created_at: v.number(),
    updated_at: v.number(),
  })
    .index("by_home_lab", ["home_lab_id"])
    .index("by_email", ["email"])
    .index("by_role", ["role"])
    .index("by_pi", ["pi_id"]),

  // One-time sign-up links: an invited user opens the link and sets their own password.
  invites: defineTable({
    user_id: v.id("users"),
    token: v.string(),
    // "invite" = first sign-up (default when missing), "reset" = forgot password.
    kind: v.optional(v.union(v.literal("invite"), v.literal("reset"))),
    expires_at: v.number(),
    created_by: v.id("users"),
    created_at: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_user", ["user_id"]),

  // ── Protocols ────────────────────────────────────────────────────────
  protocols: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    description: v.optional(v.string()),
    category: v.optional(v.string()),
    version: v.string(),
    // Optional: a protocol may have no status ("active" | "draft" | "archived" otherwise).
    status: v.optional(v.string()),
    content: v.optional(v.string()),
    steps: v.optional(v.string()),
    materials: v.optional(v.string()),
    safety: v.optional(v.string()),
    duration: v.optional(v.string()),
    approval: v.optional(approvalValidator),
    use_count: v.optional(v.number()),
    author_id: v.id("users"),
    tags: v.optional(v.string()),
    estimated_duration: v.optional(v.number()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_author", ["author_id"])
    .index("by_status", ["status"])
    .searchIndex("search_title", { searchField: "title" }),

  protocol_versions: defineTable({
    lab_id: v.optional(v.id("labs")),
    protocol_id: v.id("protocols"),
    version: v.string(),
    content: v.optional(v.string()),
    change_summary: v.optional(v.string()),
    created_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_protocol", ["protocol_id"]),

  // ── Instruments ──────────────────────────────────────────────────────
  instruments: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    model: v.optional(v.string()),
    serial_number: v.optional(v.string()),
    location: v.optional(v.string()),
    status: v.string(),
    last_calibrated: v.optional(v.number()),
    next_calibration: v.optional(v.number()),
    notes: v.optional(v.string()),
    // Hours bookable without approval, as minutes after local midnight (default 08:00-18:00); set by an admin/PI
    work_start_min: v.optional(v.number()),
    work_end_min: v.optional(v.number()),
    // Booking rules, set by a manager, PI or admin
    requires_training: v.optional(v.boolean()), // only people with current training can book
    retrain_months: v.optional(v.number()),
    block_when_calibration_due: v.optional(v.boolean()),
    check_in_minutes: v.optional(v.number()), // free the slot when nobody checks in within this many minutes
    check_in_since: v.optional(v.number()), // when that rule was switched on; earlier bookings are left alone
    rate_per_hour: v.optional(v.number()), // internal price, in dollars
    external_rate_per_hour: v.optional(v.number()),
    no_show_fee: v.optional(v.number()),
    // Extra columns the lab keeps: its own fields, and anything brought over from another app
    custom_fields: v.optional(v.array(v.object({ label: v.string(), value: v.string() }))),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).searchIndex("search_name", { searchField: "name" }),

  bookings: defineTable({
    lab_id: v.optional(v.id("labs")),
    instrument_id: v.id("instruments"),
    user_id: v.id("users"),
    start_time: v.number(),
    end_time: v.number(),
    purpose: v.optional(v.string()),
    status: v.string(),
    notes: v.optional(v.string()),
    // Auto reminder to the person who booked: every 2 days until the booking starts
    lab_name: v.optional(v.string()),
    person_name: v.optional(v.string()),
    room: v.optional(v.string()),
    when_text: v.optional(v.string()), // "Mon, Oct 19, 9:00 AM to Tue, Oct 20, 5:00 PM" in the booker's time zone, for reminders
    remind_every_2_days: v.optional(v.boolean()),
    last_reminded_at: v.optional(v.number()),
    outside_hours: v.optional(v.boolean()), // status "pending_approval" until an admin/PI decides
    decided_by: v.optional(v.id("users")),
    series_id: v.optional(v.string()), // the same on every date of one repeating booking
    checked_in_at: v.optional(v.number()),
    ended_at: v.optional(v.number()), // marked complete, possibly before end_time
    account_id: v.optional(v.id("billing_accounts")), // who pays
    bill_id: v.optional(v.id("instrument_bills")), // set once it is on a bill
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_instrument", ["instrument_id"])
    .index("by_instrument_start", ["instrument_id", "start_time"])
    .index("by_user", ["user_id"])
    .index("by_start", ["start_time"]),

  // Who pays for instrument time: a grant or fund in the lab, or an outside customer (convex/coreBilling.ts)
  billing_accounts: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    kind: v.string(), // internal | external (pays the outside price)
    code: v.optional(v.string()), // grant, fund or PO number
    contact: v.optional(v.string()),
    email: v.optional(v.string()),
    people: v.array(v.id("users")), // their bookings go here unless they choose otherwise; empty = open to everyone in the lab
    is_active: v.boolean(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),
  instrument_bills: defineTable({
    lab_id: v.optional(v.id("labs")),
    number: v.string(), // B-2026-001
    account_id: v.id("billing_accounts"),
    account_name: v.string(),
    account_code: v.optional(v.string()),
    contact: v.optional(v.string()),
    email: v.optional(v.string()),
    from: v.number(),
    to: v.number(),
    lines: v.array(v.object({
      booking_id: v.id("bookings"), instrument: v.string(), person: v.string(), start_time: v.number(), hours: v.number(), rate: v.number(), amount: v.number(),
      what: v.string(), // use | missed
      purpose: v.optional(v.string()),
    })),
    total: v.number(),
    status: v.string(), // draft | sent | paid | void
    sent_at: v.optional(v.number()),
    paid_at: v.optional(v.number()),
    created_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),
  // Links that let people outside the lab ask for instrument time (convex/outsideBooking.ts). Only a hash of the link is stored.
  booking_links: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    instrument_ids: v.array(v.id("instruments")),
    token_hash: v.string(),
    is_active: v.boolean(),
    expires_at: v.number(),
    created_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_hash", ["token_hash"]),
  outside_requests: defineTable({
    lab_id: v.optional(v.id("labs")),
    link_id: v.id("booking_links"),
    instrument_id: v.id("instruments"),
    name: v.string(),
    email: v.string(),
    organisation: v.string(),
    purpose: v.string(),
    start_time: v.number(),
    end_time: v.number(),
    tz: v.string(),
    status: v.string(), // waiting | approved | declined | withdrawn
    note: v.optional(v.string()), // the lab's answer
    booking_id: v.optional(v.id("bookings")),
    decided_by: v.optional(v.id("users")),
    decided_at: v.optional(v.number()),
    ref_hash: v.string(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_ref", ["ref_hash"]),

  // People waiting for a taken slot, first come first served
  booking_waitlist: defineTable({
    lab_id: v.optional(v.id("labs")),
    instrument_id: v.id("instruments"),
    user_id: v.id("users"),
    person_name: v.optional(v.string()),
    start_time: v.number(),
    end_time: v.number(),
    purpose: v.optional(v.string()),
    when_text: v.optional(v.string()),
    needs_approval: v.optional(v.boolean()), // outside working hours
    status: v.string(), // waiting, booked, left, expired
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_instrument", ["instrument_id", "status"]),

  // ── Inventory ────────────────────────────────────────────────────────
  inventory: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    catalog_number: v.optional(v.string()),
    supplier: v.optional(v.string()),
    category: v.optional(v.string()),
    quantity: v.number(),
    unit: v.optional(v.string()),
    location: v.optional(v.string()),
    minimum_quantity: v.optional(v.number()),
    expiry_date: v.optional(v.number()),
    cost_per_unit: v.optional(v.number()),
    notes: v.optional(v.string()),
    barcode: v.optional(v.string()),
    sds_url: v.optional(v.string()),
    hazards: v.optional(v.string()),
    maximum_quantity: v.optional(v.number()), // the most the lab keeps; a reorder fills up to it. 0 = not set
    auto_reorder: v.optional(v.boolean()), // request more as soon as stock falls to its minimum
    // Extra columns the lab keeps: its own fields, and anything brought over from another app
    custom_fields: v.optional(v.array(v.object({ label: v.string(), value: v.string() }))),
    created_by: v.optional(v.id("users")),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_category", ["category"])
    .searchIndex("search_name", { searchField: "name" }),

  // One row per received lot of an inventory item (traceability: which lot, expiry, where it went).
  inventory_lots: defineTable({
    lab_id: v.optional(v.id("labs")),
    inventory_id: v.id("inventory"),
    lot_number: v.string(),
    expiry_date: v.optional(v.number()),
    quantity_received: v.number(),
    quantity_remaining: v.number(),
    unit: v.optional(v.string()),
    location: v.optional(v.string()),
    supplier: v.optional(v.string()),
    cart_item_id: v.optional(v.id("reagent_cart")),
    notes: v.optional(v.string()),
    received_by: v.id("users"),
    received_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_inventory", ["inventory_id"])
    .index("by_expiry", ["expiry_date"]),

  // ── Samples ──────────────────────────────────────────────────────────
  samples: defineTable({
    lab_id: v.optional(v.id("labs")),
    sample_id: v.string(),
    name: v.string(),
    type: v.optional(v.string()),
    status: v.string(),
    location: v.optional(v.string()),
    collected_at: v.optional(v.number()),
    collected_by: v.optional(v.id("users")),
    description: v.optional(v.string()),
    barcode: v.optional(v.string()),
    metadata: v.optional(v.string()),
    expires_at: v.optional(v.number()),
    // Extra columns the lab keeps: its own fields, and anything brought over from another app
    custom_fields: v.optional(v.array(v.object({ label: v.string(), value: v.string() }))),
    freeze_thaws: v.optional(v.number()), // counted when a sample comes back thawed
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_status", ["status"])
    .index("by_sample_id", ["sample_id"])
    .searchIndex("search_name", { searchField: "name" }),

  // A sample taken out of storage for a while. Its freezer position stays reserved.
  sample_checkouts: defineTable({
    lab_id: v.optional(v.id("labs")),
    sample_id: v.id("samples"),
    user_id: v.id("users"),
    taken_at: v.number(),
    due_at: v.number(),
    purpose: v.optional(v.string()),
    status: v.string(), // out | returned | used_up | ended (the sample was changed elsewhere)
    was: v.string(), // the sample's status before it was taken
    returned_at: v.optional(v.number()),
    told_at: v.optional(v.number()),
    managers_told_at: v.optional(v.number()),
  }).index("by_lab", ["lab_id"]).index("by_status", ["status", "due_at"]).index("by_sample", ["sample_id", "status"]),

  // Projects group samples: make Project 1, add samples to it, then Project 2, and so on.
  sample_projects: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    description: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  sample_events: defineTable({
    lab_id: v.optional(v.id("labs")),
    sample_id: v.id("samples"),
    event_type: v.string(),
    description: v.optional(v.string()),
    performed_by: v.optional(v.id("users")),
    performed_at: v.number(),
    notes: v.optional(v.string()),
  }).index("by_lab", ["lab_id"]).index("by_sample", ["sample_id"]),

  // ── Training ─────────────────────────────────────────────────────────
  training: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    training_name: v.string(),
    instrument_id: v.optional(v.id("instruments")), // set when this training allows the person to book that instrument
    category: v.optional(v.string()),
    status: v.string(), // required | in_progress | completed | expired
    due_at: v.optional(v.number()),
    completed_at: v.optional(v.number()),
    verified_by: v.optional(v.id("users")), // the manager or PI who confirmed it
    expires_at: v.optional(v.number()),
    score: v.optional(v.number()),
    notes: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_user", ["user_id"])
    .index("by_status", ["status"]),

  // ── Incidents ────────────────────────────────────────────────────────
  incidents: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    description: v.optional(v.string()),
    severity: v.string(),
    status: v.string(),
    incident_type: v.optional(v.string()),
    location: v.optional(v.string()),
    reported_by: v.id("users"),
    assigned_to: v.optional(v.id("users")),
    occurred_at: v.optional(v.number()),
    resolved_at: v.optional(v.number()),
    root_cause: v.optional(v.string()),
    corrective_action: v.optional(v.string()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_severity", ["severity"])
    .index("by_status", ["status"]),

  // ── Tasks ─────────────────────────────────────────────────────────────
  tasks: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    description: v.optional(v.string()),
    status: v.string(),
    priority: v.optional(v.string()),
    assigned_to: v.optional(v.id("users")),
    created_by: v.id("users"),
    due_date: v.optional(v.number()),
    completed_at: v.optional(v.number()),
    tags: v.optional(v.string()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_assigned", ["assigned_to"])
    .index("by_status", ["status"]),

  // ── Scheduling ───────────────────────────────────────────────────────
  calendar_events: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    description: v.optional(v.string()),
    start_time: v.number(),
    end_time: v.number(),
    event_type: v.optional(v.string()),
    location: v.optional(v.string()),
    created_by: v.id("users"),
    attendees: v.optional(v.string()),
    recurrence: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_start", ["start_time"])
    .index("by_creator", ["created_by"]),

  reminders: defineTable({
    lab_id: v.optional(v.id("labs")),
    entity_type: v.string(),
    entity_id: v.string(),
    message: v.string(),
    due_at: v.number(),
    channel: v.string(),
    status: v.string(),
    user_id: v.id("users"),
    sent_at: v.optional(v.number()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_user", ["user_id"])
    .index("by_status", ["status"])
    .index("by_due", ["due_at"]),

  // ── SOPs ─────────────────────────────────────────────────────────────
  sops: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    content: v.optional(v.string()),
    category: v.optional(v.string()),
    version: v.string(),
    status: v.string(),
    author_id: v.id("users"),
    approved_by: v.optional(v.id("users")),
    approved_at: v.optional(v.number()),
    review_date: v.optional(v.number()),
    // Uploaded document (anyone uploads; status stays "pending" until a PI approves or rejects it)
    storage_id: v.optional(v.id("_storage")),
    file_name: v.optional(v.string()),
    file_type: v.optional(v.string()),
    file_size: v.optional(v.number()),
    decision_note: v.optional(v.string()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_status", ["status"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["status"] }),

  // An SOP/protocol one lab shares with a collaborator's lab on LabOS (cross-lab, so not lab-scoped:
  // convex/sopSharing.ts checks owner_lab_id / to_lab_id itself).
  sop_shares: defineTable({
    sop_id: v.id("sops"),
    owner_lab_id: v.id("labs"),
    to_lab_id: v.id("labs"),
    to_user_id: v.id("users"), // the collaborator it was shared with (their lab gets access)
    permission: v.union(v.literal("view"), v.literal("view_download")),
    citation: v.string(), // how the receiving lab must cite it
    note: v.optional(v.string()),
    shared_by: v.id("users"),
    status: v.union(v.literal("active"), v.literal("revoked")),
    created_at: v.number(),
  }).index("by_sop", ["sop_id"])
    .index("by_to_lab", ["to_lab_id"]),

  // ── Maintenance ──────────────────────────────────────────────────────
  maintenance: defineTable({
    lab_id: v.optional(v.id("labs")),
    instrument_id: v.optional(v.id("instruments")),
    maintenance_type: v.string(),
    status: v.string(),
    scheduled_date: v.optional(v.number()),
    completed_date: v.optional(v.number()),
    performed_by: v.optional(v.id("users")),
    notes: v.optional(v.string()),
    cost: v.optional(v.number()),
    next_due: v.optional(v.number()),
    // Problem reports: anyone reports, a PI/admin handles (status reported -> in_progress -> completed)
    reported_by: v.optional(v.id("users")),
    not_working: v.optional(v.boolean()),
    category: v.optional(v.string()),
    priority: v.optional(v.string()),
    impact: v.optional(v.string()),
    error_code: v.optional(v.string()),
    vendor: v.optional(v.string()),
    expected_date: v.optional(v.number()),
    updates: v.optional(v.array(v.object({ at: v.number(), by: v.string(), status: v.string(), note: v.optional(v.string()) }))),
    resolution_note: v.optional(v.string()),
    handled_by: v.optional(v.id("users")),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_instrument", ["instrument_id"]),

  protocol_library: defineTable({
    lab_id: v.optional(v.id("labs")),
    key: v.string(),
    data: v.string(),
    created_by: v.id("users"),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_key", ["key"]),

  // ── Experiments Hub ──────────────────────────────────────────────────
  experiments: defineTable({
    lab_id: v.optional(v.id("labs")),
    code: v.string(), // EXP-001
    title: v.string(),
    description: v.string(),
    protocol: v.string(),
    status: v.string(),
    priority: v.string(),
    start_date: v.string(),
    end_date: v.optional(v.string()),
    lead_researcher: v.string(),
    team: v.array(v.object({ id: v.string(), name: v.string(), role: v.string() })),
    steps: v.array(v.object({ id: v.string(), name: v.string(), description: v.string(), status: v.string(), startedAt: v.optional(v.string()), completedAt: v.optional(v.string()), notes: v.optional(v.string()) })),
    samples: v.array(v.string()),
    tags: v.array(v.string()),
    created_by: v.id("users"),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]),
  experiment_results: defineTable({
    lab_id: v.optional(v.id("labs")),
    code: v.string(), // RES-001
    experiment_id: v.id("experiments"),
    title: v.string(),
    type: v.string(),
    value: v.string(),
    unit: v.optional(v.string()),
    notes: v.string(),
    recorded_by: v.string(),
    recorded_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_experiment", ["experiment_id"]),
  experiment_files: defineTable({
    lab_id: v.optional(v.id("labs")),
    experiment_id: v.id("experiments"),
    name: v.string(),
    type: v.string(),
    size: v.number(),
    category: v.string(),
    storage_id: v.id("_storage"),
    uploaded_by: v.string(),
    uploaded_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_experiment", ["experiment_id"]),
  experiment_events: defineTable({
    lab_id: v.optional(v.id("labs")),
    experiment_id: v.optional(v.id("experiments")),
    experiment_title: v.string(),
    type: v.string(),
    description: v.string(),
    user: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // ── Costs ────────────────────────────────────────────────────────────
  costs: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    category: v.string(),
    amount: v.number(),
    currency: v.string(),
    status: v.string(),
    submitted_by: v.id("users"),
    approved_by: v.optional(v.id("users")),
    approved_at: v.optional(v.number()),
    description: v.optional(v.string()),
    receipt_url: v.optional(v.string()),
    grant_id: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_status", ["status"])
    .index("by_submitter", ["submitted_by"]),

  // ── Templates ────────────────────────────────────────────────────────
  templates: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    category: v.string(),
    content: v.string(),
    variables: v.optional(v.string()),
    created_by: v.id("users"),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).searchIndex("search_name", { searchField: "name" }),

  // ── Notifications ────────────────────────────────────────────────────
  // Short notes people pin to a day on the instrument calendar (optionally for one instrument)
  calendar_notes: defineTable({
    lab_id: v.optional(v.id("labs")),
    instrument_id: v.optional(v.id("instruments")),
    user_id: v.id("users"),
    date: v.string(), // YYYY-MM-DD in the writer's time zone
    text: v.string(),
    created_at: v.number(),
  }).index("by_date", ["date"]).index("by_instrument", ["instrument_id"]),

  // A limited user asks their PI / admin for a hub they can see but not open. Only a PI / admin decides.
  access_requests: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    hub: v.string(),
    note: v.optional(v.string()),
    status: v.string(), // pending | approved | declined
    decided_by: v.optional(v.id("users")),
    decided_at: v.optional(v.number()),
    created_at: v.number(),
  }).index("by_user", ["user_id"]).index("by_status", ["status"]),

  notifications: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    title: v.string(),
    message: v.string(),
    channel: v.string(),
    is_read: v.boolean(),
    entity_type: v.optional(v.string()),
    entity_id: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_user", ["user_id"])
    .index("by_user_read", ["user_id", "is_read"])
    .index("by_read", ["is_read"]),

  // What a lab wants to be told about, and who to tell (convex/alertRules.ts)
  alert_rules: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    kind: v.string(), // stock_low | stock_expiry | sample_expiry | calibration | freezer
    days: v.optional(v.number()), // how far ahead to look for the expiry and calibration kinds
    below: v.optional(v.number()), // stock_low: the minimum for items that have none of their own
    contains: v.optional(v.string()), // only things that mention this
    draft_order: v.optional(v.boolean()),
    critical_only: v.optional(v.boolean()),
    email: v.string(), // none | instant | daily
    user_ids: v.array(v.id("users")),
    is_active: v.boolean(),
    created_by: v.id("users"),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]),
  // Things a rule already told people about, removed when they stop matching
  alert_hits: defineTable({
    lab_id: v.optional(v.id("labs")),
    rule_id: v.id("alert_rules"),
    key: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_rule", ["rule_id"]),

  // ── Audit Logs ───────────────────────────────────────────────────────
  audit_logs: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.optional(v.id("users")),
    action: v.string(),
    entity_type: v.string(),
    entity_id: v.optional(v.string()),
    details: v.optional(v.string()),
    ip_address: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_user", ["user_id"])
    .index("by_entity", ["entity_type"])
    .index("by_entity_id", ["entity_id"])
    .index("by_lab_action", ["lab_id", "action", "created_at"]),

  // ── Compliance ───────────────────────────────────────────────────────
  compliance: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    regulation: v.optional(v.string()),
    auditor: v.optional(v.string()),
    status: v.string(),
    due_date: v.optional(v.number()),
    completed_at: v.optional(v.number()),
    assigned_to: v.optional(v.id("users")),
    notes: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_status", ["status"]),

  // ── Workspaces ───────────────────────────────────────────────────────
  workspaces: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    description: v.optional(v.string()),
    capacity: v.optional(v.number()),
    location: v.optional(v.string()),
    status: v.string(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // ── Feedback ─────────────────────────────────────────────────────────
  feedback: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.optional(v.id("users")),
    category: v.optional(v.string()),
    message: v.string(),
    rating: v.optional(v.number()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // ── Files / Attachments ──────────────────────────────────────────────
  attachments: defineTable({
    lab_id: v.optional(v.id("labs")),
    entity_type: v.string(),
    entity_id: v.string(),
    filename: v.string(),
    file_size: v.optional(v.number()),
    mime_type: v.optional(v.string()),
    storage_id: v.optional(v.id("_storage")),
    url: v.optional(v.string()),
    uploaded_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_entity", ["entity_type", "entity_id"]),

  // ── Lab Meetings ─────────────────────────────────────────────────────
  meetings: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    meeting_type: v.string(),
    status: v.string(),
    scheduled_at: v.number(),
    duration_minutes: v.optional(v.number()),
    location: v.optional(v.string()),
    agenda: v.optional(v.string()),
    minutes: v.optional(v.string()),
    organizer_id: v.id("users"),
    attendees: v.optional(v.string()),
    recording_url: v.optional(v.string()),
    end_time: v.optional(v.number()),
    description: v.optional(v.string()),
    video_link: v.optional(v.string()),
    is_recurring: v.optional(v.boolean()),
    recurring_pattern: v.optional(v.string()),
    tags: v.optional(v.string()),
    minutes_published: v.optional(v.boolean()),
    minutes_published_at: v.optional(v.number()),
    action_items: v.optional(v.string()),     // JSON array
    progress_reports: v.optional(v.string()), // JSON array
    organizer_name: v.optional(v.string()),
    reminders: v.optional(v.string()),      // JSON number[]: minutes before the start
    reminders_sent: v.optional(v.string()), // JSON number[]: offsets already sent
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_organizer", ["organizer_id"])
    .index("by_scheduled", ["scheduled_at"]),

  // ── Suppliers ────────────────────────────────────────────────────────
  suppliers: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    category: v.optional(v.string()),
    contact_email: v.optional(v.string()),
    contact_phone: v.optional(v.string()),
    website: v.optional(v.string()),
    approval_status: v.string(),
    rating: v.optional(v.number()),
    notes: v.optional(v.string()),
    // The lab's own contact at the vendor; contact_email / contact_phone are that person's.
    sales_rep_name: v.optional(v.string()),
    subcategory: v.optional(v.string()),
    description: v.optional(v.string()),
    priority: v.optional(v.string()),      // High | Medium | Low | Specialty
    budget_tier: v.optional(v.string()),   // Premium | Mid-market | Economy
    country: v.optional(v.string()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).searchIndex("search_name", { searchField: "name" }),

  purchase_orders: defineTable({
    lab_id: v.optional(v.id("labs")),
    supplier_id: v.optional(v.id("suppliers")),
    status: v.string(),
    total_amount: v.optional(v.number()), // US dollars
    currency: v.string(),
    ordered_by: v.id("users"),
    approved_by: v.optional(v.id("users")),
    notes: v.optional(v.string()),
    items: v.optional(v.string()),
    po_number: v.optional(v.string()),
    urgency: v.optional(v.string()),       // normal | urgent | critical
    project_code: v.optional(v.string()),  // grant or account to charge
    expected_delivery: v.optional(v.string()),
    // Who the PO is for: copied from the lab's saved university details when the PO is made, so its PDF never changes.
    institution: v.optional(v.string()),
    department: v.optional(v.string()),
    ship_to: v.optional(v.string()),
    last_emailed_to: v.optional(v.string()),
    last_emailed_at: v.optional(v.number()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_status", ["status"]),

  // ── Lab Notebook ─────────────────────────────────────────────────────
  lab_notebook: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    content: v.optional(v.string()),
    author_id: v.id("users"),
    tags: v.optional(v.string()),
    experiment_type: v.optional(v.string()),
    signed_at: v.optional(v.number()),
    signed_by: v.optional(v.id("users")),
    witnessed_by: v.optional(v.id("users")),
    witnessed_at: v.optional(v.number()),
    is_locked: v.boolean(),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_author", ["author_id"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["author_id"] }),

  // ── IoT ──────────────────────────────────────────────────────────────
  iot_sensors: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    sensor_type: v.string(),
    location: v.optional(v.string()),
    unit: v.optional(v.string()),
    min_threshold: v.optional(v.number()),
    max_threshold: v.optional(v.number()),
    is_active: v.boolean(),
    api_key: v.optional(v.string()), // keys made before hashing; replaced when rotated
    api_key_hash: v.optional(v.string()),
    preset: v.optional(v.string()),
    freezer_id: v.optional(v.id("freezers")),
    critical_min: v.optional(v.number()),
    critical_max: v.optional(v.number()),
    offline_after_min: v.optional(v.number()),
    last_reading: v.optional(v.number()),
    last_reading_at: v.optional(v.number()),
    told: v.optional(v.object({ kind: v.string(), rank: v.number(), at: v.number() })), // the problem people were last told about; cleared when readings are normal again
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_key_hash", ["api_key_hash"]),

  iot_readings: defineTable({
    lab_id: v.optional(v.id("labs")),
    sensor_id: v.id("iot_sensors"),
    value: v.number(),
    timestamp: v.number(),
    metadata: v.optional(v.string()),
  }).index("by_lab", ["lab_id"])
    .index("by_sensor", ["sensor_id"])
    .index("by_timestamp", ["timestamp"]),

  iot_alerts: defineTable({
    lab_id: v.optional(v.id("labs")),
    sensor_id: v.id("iot_sensors"),
    message: v.string(),
    severity: v.string(),
    kind: v.optional(v.string()), // "high" | "low" | "offline"
    value: v.optional(v.number()),
    is_acknowledged: v.boolean(),
    acknowledged_by: v.optional(v.id("users")),
    acknowledged_at: v.optional(v.number()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_sensor", ["sensor_id"]),

  // ── Org Hierarchy ────────────────────────────────────────────────────
  organizations: defineTable({
    name: v.string(),
    description: v.optional(v.string()),
    website: v.optional(v.string()),
    created_at: v.number(),
  }),

  sites: defineTable({
    organization_id: v.id("organizations"),
    name: v.string(),
    address: v.optional(v.string()),
    city: v.optional(v.string()),
    country: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_org", ["organization_id"]),

  labs: defineTable({
    site_id: v.optional(v.id("sites")),
    name: v.string(),
    description: v.optional(v.string()),
    pi_user_id: v.optional(v.id("users")),
    department: v.optional(v.string()),
    brand_name: v.optional(v.string()),   // name shown in the app header instead of the lab name
    logo_url: v.optional(v.string()),     // https link to the lab's logo
    billing_name: v.optional(v.string()), // who receipts are made out to
    billing_address: v.optional(v.string()),
    tax_id: v.optional(v.string()),       // VAT / GST / EIN shown on receipts
    referral_code: v.optional(v.string()), // share with another lab: both get a free month
    referred_by: v.optional(v.id("labs")),
    created_at: v.number(),
  }).index("by_site", ["site_id"]),

  // ── Subscriptions (one row per lab, managed by super admins; see plans.ts) ──
  lab_subscriptions: defineTable({
    lab_id: v.id("labs"),
    plan: v.string(),            // basic | pro | advanced
    status: v.string(),          // trialing | active | past_due | canceled
    seats: v.optional(v.number()), // override of the plan's included people
    extra_seats: v.optional(v.number()), // add-on: people beyond the plan, billed per seat
    billing_cycle: v.optional(v.string()), // monthly | annual (annual = 2 months free)
    discount_percent: v.optional(v.number()), // coupon / agreed discount, 0-100
    coupon: v.optional(v.string()),
    current_period_end: v.optional(v.number()),
    reminded_stage: v.optional(v.string()), // last renewal reminder sent: "30", "20", "10" (invoice emails), "7", "1" or "due"
    invoice_reminders: v.optional(v.boolean()), // false: don't email the renewal invoice 30, 20 and 10 days before an annual plan renews
    usage_flags: v.optional(v.array(v.string())), // limits already warned about, e.g. "samples:80"
    past_due_since: v.optional(v.number()),        // when the status became "past due"; hubs lock after the grace period
    over_seats_since: v.optional(v.number()),      // when the lab first had more people than seats
    admin_alerts: v.optional(v.array(v.string())), // alerts already sent to super admins
    tax_percent: v.optional(v.number()),           // tax included in what the lab pays (shown on receipts)
    custom_price: v.optional(v.number()),          // agreed monthly price (Enterprise or a special deal)
    pending_change: v.optional(v.object({         // takes effect when the paid period ends
      kind: v.string(),                            // cancel | downgrade
      plan: v.optional(v.string()),
      requested_by: v.optional(v.id("users")),
      requested_at: v.number(),
    })),
    extra_hubs: v.optional(v.array(v.string())),   // hubs switched on beyond the plan
    blocked_hubs: v.optional(v.array(v.string())), // hubs switched off even though the plan has them
    notes: v.optional(v.string()),
    updated_by: v.id("users"),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // Who changed which lab's plan, and when (super admins only).
  subscription_events: defineTable({
    lab_id: v.id("labs"),
    actor_id: v.optional(v.id("users")),
    action: v.string(),   // set | clear | trial | request | downgrade
    summary: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_at", ["at"]),

  // Payments a super admin recorded for a lab (cheque, bank transfer, card taken elsewhere). Powers invoices and receipts.
  subscription_payments: defineTable({
    lab_id: v.id("labs"),
    invoice_number: v.string(),   // INV-2026-0001
    amount: v.number(),           // USD
    paid_at: v.number(),
    method: v.string(),           // card | bank transfer | cheque | cash | other
    plan: v.optional(v.string()),
    period_start: v.optional(v.number()),
    period_end: v.optional(v.number()),
    reference: v.optional(v.string()), // bank reference, last 4 of card, cheque number
    notes: v.optional(v.string()),
    voided: v.optional(v.boolean()),
    invoice_id: v.optional(v.id("invoices")), // the invoice this payment settled
    recorded_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_paid_at", ["paid_at"]),

  // Invoices for buying LabOS: issued when a lab starts or renews a paid plan, kept for audit (never deleted; voided instead).
  invoices: defineTable({
    lab_id: v.id("labs"),
    number: v.string(),                 // INV-2026-0001
    issued_at: v.number(),
    due_at: v.number(),
    plan: v.string(),
    period_start: v.optional(v.number()),
    period_end: v.optional(v.number()),
    lines: v.array(v.object({ description: v.string(), amount: v.number() })),
    subtotal: v.number(),
    tax_percent: v.number(),
    tax: v.number(),
    total: v.number(),
    status: v.string(),                 // open | paid | void
    paid_at: v.optional(v.number()),
    payment_id: v.optional(v.id("subscription_payments")),
    billed_to: v.object({ name: v.string(), address: v.string(), tax_id: v.string() }), // copied at issue time
    created_by: v.optional(v.id("users")),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_issued", ["issued_at"]).index("by_status", ["status"]),

  // AI requests a lab made in a month, counted against its plan's AI credits.
  ai_usage: defineTable({
    lab_id: v.id("labs"),
    month: v.string(), // "2026-12"
    used: v.number(),
  }).index("by_lab_month", ["lab_id", "month"]),

  // A PI asking for a different plan; a super admin answers it on the Subscriptions page.
  upgrade_requests: defineTable({
    lab_id: v.id("labs"),
    requested_by: v.id("users"),
    plan: v.string(),
    note: v.optional(v.string()),
    status: v.string(),   // pending | done | declined
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_status", ["status"]),

  // ── Lab Members ──────────────────────────────────────────────────────
  lab_memberships: defineTable({
    lab_id: v.id("labs"),
    user_id: v.id("users"),
    lab_role: v.string(),
    status: v.string(),
    invited_by: v.optional(v.id("users")),
    notes: v.optional(v.string()),
    joined_at: v.optional(v.number()),
    created_at: v.number(),
  })
    .index("by_lab", ["lab_id"])
    .index("by_user", ["user_id"]),

  // ── Freezer / Biobank ────────────────────────────────────────────────
  freezers: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    location: v.optional(v.string()),
    temperature: v.optional(v.number()),
    capacity_racks: v.optional(v.number()),
    capacity_boxes: v.optional(v.number()),
    notes: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // Freezer → Shelf (top to bottom) → Rack → Box → positions (freezer_slots)
  freezer_shelves: defineTable({
    lab_id: v.optional(v.id("labs")),
    freezer_id: v.id("freezers"),
    name: v.string(),
    position: v.number(), // 0 = top shelf
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_freezer", ["freezer_id", "position"]),

  freezer_racks: defineTable({
    lab_id: v.optional(v.id("labs")),
    freezer_id: v.id("freezers"),
    shelf_id: v.id("freezer_shelves"),
    name: v.string(),
    position: v.number(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_shelf", ["shelf_id", "position"])
    .index("by_freezer", ["freezer_id"]),

  freezer_boxes: defineTable({
    lab_id: v.optional(v.id("labs")),
    freezer_id: v.id("freezers"),
    rack_id: v.id("freezer_racks"),
    name: v.string(),
    rows: v.number(),
    cols: v.number(),
    position: v.number(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_rack", ["rack_id", "position"])
    .index("by_freezer", ["freezer_id"]),

  freezer_slots: defineTable({
    lab_id: v.optional(v.id("labs")),
    freezer_id: v.id("freezers"),
    // New slots live in a box (row/col are 0-based inside it). Old numeric rack/box slots keep working.
    box_id: v.optional(v.id("freezer_boxes")),
    rack: v.optional(v.number()),
    box: v.optional(v.number()),
    row: v.number(),
    col: v.number(),
    sample_id: v.optional(v.string()),
    label: v.optional(v.string()),
    sample_type: v.optional(v.string()),
    owner: v.optional(v.string()),
    volume: v.optional(v.string()),
    barcode: v.optional(v.string()),
    expiry_date: v.optional(v.number()),
    notes: v.optional(v.string()),
    // Set when the sample was stored by scanning a printed label
    label_code: v.optional(v.string()),
    // Extra fields from the label (origin, purpose, lot, hazard…)
    details: v.optional(v.record(v.string(), v.string())),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_freezer", ["freezer_id"])
    .index("by_freezer_pos", ["freezer_id", "rack", "box", "row", "col"])
    .index("by_box", ["box_id", "row", "col"])
    .index("by_label", ["label_code"]),

  // Saved setups on the Reports page (what to include, how often). "Generate" downloads the data.
  report_configs: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    description: v.optional(v.string()),
    type: v.string(),
    schedule: v.string(),
    sources: v.array(v.string()),
    enabled: v.boolean(),
    recipients: v.optional(v.string()),
    last_generated: v.optional(v.number()),
    created_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // Stored / moved / removed history of a label, kept even when there is no Samples-page record behind it.
  label_events: defineTable({
    lab_id: v.optional(v.id("labs")),
    code: v.string(),
    event_type: v.string(),
    description: v.string(),
    performed_by: v.id("users"),
    performed_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_code", ["code"]),

  // Printed labels: the code in the QR/barcode, what was written on it, and where it went.
  sample_labels: defineTable({
    lab_id: v.optional(v.id("labs")),
    code: v.string(),
    details: v.record(v.string(), v.string()),
    slot_id: v.optional(v.id("freezer_slots")),
    created_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_code", ["code"]),

  // ── Grants ───────────────────────────────────────────────────────────
  grant_versions: defineTable({
    lab_id: v.optional(v.id("labs")),
    grant_id: v.string(),
    title: v.string(),
    section: v.string(),
    content: v.string(),
    version: v.number(),
    created_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_grant", ["grant_id"]),

  grant_submissions: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    agency: v.optional(v.string()),
    grant_type: v.optional(v.string()),
    status: v.string(),
    submission_date: v.optional(v.number()),
    amount_requested: v.optional(v.number()),
    outcome: v.optional(v.string()),
    notes: v.optional(v.string()),
    grant_number: v.optional(v.string()),
    institute: v.optional(v.string()),
    score: v.optional(v.number()),
    percentile: v.optional(v.number()),
    submitted_by: v.id("users"),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_submitter", ["submitted_by"]),

  // ── Biosketch ────────────────────────────────────────────────────────
  biosketches: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    personal_statement: v.optional(v.string()),
    positions: v.optional(v.string()),
    contributions: v.optional(v.string()),
    research_support: v.optional(v.string()),
    publications: v.optional(v.string()),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_user", ["user_id"]),

  // ── Settings ─────────────────────────────────────────────────────────
  settings: defineTable({
    lab_id: v.optional(v.id("labs")),
    key: v.string(),
    value: v.optional(v.string()),
    category: v.optional(v.string()),
    label: v.optional(v.string()),
    description: v.optional(v.string()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_key", ["key"]),

  // ── Reagent Cart ─────────────────────────────────────────────────────
  reagent_cart: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    name: v.string(),
    catalog_number: v.optional(v.string()),
    supplier: v.optional(v.string()),
    quantity: v.number(),
    unit: v.optional(v.string()),
    unit_price: v.optional(v.number()),
    url: v.optional(v.string()),
    notes: v.optional(v.string()),
    status: v.string(),
    received_quantity: v.optional(v.number()),
    received_at: v.optional(v.number()),
    // Request details (vendor, purpose, who pays, urgency): what it is for, who pays, how urgent
    size: v.optional(v.string()),
    cas: v.optional(v.string()),
    project: v.optional(v.string()),
    grant: v.optional(v.string()),
    budget_code: v.optional(v.string()),
    urgency: v.optional(v.string()),
    needed_by: v.optional(v.number()),
    // Approval and ordering
    approved_by: v.optional(v.id("users")),
    approved_at: v.optional(v.number()),
    decision_note: v.optional(v.string()),
    po_number: v.optional(v.string()),
    ordered_at: v.optional(v.number()),
    endorsed_by: v.optional(v.id("users")), // a manager said yes and it now waits for the PI
    endorsed_at: v.optional(v.number()),
    type: v.optional(v.string()), // kind of product: Antibody, Enzyme, Consumables…
    // After ordering: what the vendor told us
    requisition_number: v.optional(v.string()),
    confirmation_number: v.optional(v.string()),
    tracking_number: v.optional(v.string()),
    shipping_cost: v.optional(v.number()),
    is_backordered: v.optional(v.boolean()),
    expected_at: v.optional(v.number()),
    imported_requested_at: v.optional(v.number()), // request date in the app it was imported from
    // Extra columns the lab keeps: its own fields, and anything brought over from another app
    custom_fields: v.optional(v.array(v.object({ label: v.string(), value: v.string() }))),
    // Repeat order: a copy is requested every `repeat_every` days/weeks/months (convex/repeatOrders.ts)
    repeat_every: v.optional(v.number()),
    repeat_unit: v.optional(v.string()), // day | week | month
    next_reorder_at: v.optional(v.number()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_user", ["user_id"]).index("by_next_reorder", ["next_reorder_at"]),

  // Quotes asked of vendors for a request: emailed with a private reply link, or typed in by hand (convex/quotes.ts)
  quote_requests: defineTable({
    lab_id: v.optional(v.id("labs")),
    request_id: v.id("reagent_cart"),
    vendor: v.string(),
    email: v.optional(v.string()),        // where the request went; none when typed in by hand
    token_hash: v.optional(v.string()),   // the vendor's reply link (only its hash is kept)
    expires_at: v.optional(v.number()),
    status: v.string(),                   // sent | answered | declined
    unit_price: v.optional(v.number()),   // USD per unit
    lead_time_days: v.optional(v.number()),
    quote_number: v.optional(v.string()),
    valid_until: v.optional(v.number()),
    note: v.optional(v.string()),
    sent_by: v.id("users"),
    sent_at: v.number(),
    answered_at: v.optional(v.number()),
  }).index("by_lab", ["lab_id"]).index("by_request", ["request_id"]).index("by_hash", ["token_hash"]),

  request_comments: defineTable({
    lab_id: v.optional(v.id("labs")),
    request_id: v.id("reagent_cart"),
    user_id: v.id("users"),
    text: v.string(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_request", ["request_id"]),

  // Copies of the lab's records as CSV files, made on a schedule (convex/backups.ts)
  lab_backups: defineTable({
    lab_id: v.optional(v.id("labs")),
    kind: v.string(),
    name: v.string(),
    rows: v.number(),
    size: v.number(),
    storage_id: v.id("_storage"),
    is_automatic: v.boolean(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // Supplier invoices entered against a PO, for the PO / receipt / invoice match.
  cart_invoices: defineTable({
    lab_id: v.optional(v.id("labs")),
    po_number: v.string(),
    invoice_number: v.string(),
    invoice_date: v.optional(v.number()),
    amount: v.number(),
    notes: v.optional(v.string()),
    entered_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_po", ["po_number"]),

  // ── CAPA ─────────────────────────────────────────────────────────────
  capa: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    description: v.optional(v.string()),
    source: v.optional(v.string()),
    status: v.string(),
    priority: v.optional(v.string()),
    assigned_to: v.optional(v.id("users")),
    due_date: v.optional(v.number()),
    closed_at: v.optional(v.number()),
    created_by: v.id("users"),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_status", ["status"]),

  // ── Privacy / GDPR ───────────────────────────────────────────────────
  consent_records: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    consent_type: v.string(),
    granted: v.boolean(),
    version: v.optional(v.string()),
    ip_address: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_user", ["user_id"]),

  // ── Activity ─────────────────────────────────────────────────────────
  activity: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.optional(v.id("users")),
    action: v.string(),
    entity_type: v.optional(v.string()),
    entity_id: v.optional(v.string()),
    description: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_user", ["user_id"])
    .index("by_created", ["created_at"]),

  // ── Integrations ─────────────────────────────────────────────────────
  integrations: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    integration_type: v.string(),
    description: v.optional(v.string()),
    config: v.optional(v.string()),
    status: v.string(),
    last_sync: v.optional(v.number()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // ── Procurement ─────────────────────────────────────────────────────
  procurement_rules: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    condition_field: v.string(),
    condition_op: v.string(),
    condition_value: v.string(),
    action: v.string(),
    created_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  procurement_budgets: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    amount: v.number(),
    spent: v.number(),
    period: v.string(),
    department: v.optional(v.string()),
    owner_id: v.optional(v.id("users")), // hears about requests on this budget and may approve them
    created_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  restricted_chemicals: defineTable({
    lab_id: v.optional(v.id("labs")),
    name: v.string(),
    cas_number: v.optional(v.string()),
    reason: v.optional(v.string()),
    added_by: v.id("users"),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  borrow_requests: defineTable({
    lab_id: v.optional(v.id("labs")),
    item_name: v.string(),
    quantity: v.number(),
    unit: v.optional(v.string()),
    requester_id: v.id("users"),
    lender_id: v.optional(v.id("users")),
    status: v.string(),
    notes: v.optional(v.string()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_status", ["status"])
    .index("by_requester", ["requester_id"]),

  // ── Video Rooms ─────────────────────────────────────────────────────
  // exports kept as exported (items, instances, orders, requests), each with its original id and columns.
  stock_import_records: defineTable({
    lab_id: v.optional(v.id("labs")),
    kind: v.string(), // item | instance | order | request
    external_id: v.string(),
    category: v.optional(v.string()),
    name: v.string(),
    vendor: v.optional(v.string()),
    catalog: v.optional(v.string()),
    status: v.optional(v.string()),
    date: v.optional(v.number()),
    amount: v.optional(v.number()),
    data: v.string(), // every original column as JSON
    source: v.string(), // the file it came from
    search_text: v.string(),
    imported_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_key", ["kind", "external_id"])
    .searchIndex("by_text", { searchField: "search_text", filterFields: ["kind", "category"] }),

  // ── Moving data in from another app ──────────────────────────────────
  // One row per imported file (or sheet), so it can be reviewed and undone.
  transfer_batches: defineTable({
    lab_id: v.optional(v.id("labs")),
    source: v.string(), // "Quartzy", "Excel or Google Sheets"…
    target: v.string(), // samples | inventory | orders | equipment | notebook
    file_name: v.string(),
    status: v.string(), // importing | done | undone
    total_rows: v.number(),
    added: v.number(),
    duplicates: v.number(),
    failed: v.number(),
    kept_on_undo: v.optional(v.number()), // edited after the import, so undo left them alone
    created_by: v.id("users"),
    created_at: v.number(),
    finished_at: v.optional(v.number()),
    undone_at: v.optional(v.number()),
  }).index("by_lab", ["lab_id"]),

  // What each import created. `records` is one imported row with everything made for it;
  // the fingerprint shows whether it was edited later.
  transfer_items: defineTable({
    lab_id: v.optional(v.id("labs")),
    batch_id: v.id("transfer_batches"),
    records: v.array(v.object({ table: v.string(), id: v.string(), fingerprint: v.string() })),
    kept: v.optional(v.boolean()),
    key: v.optional(v.string()), // notebook pages: what the original page was, to spot the same page again
  }).index("by_lab", ["lab_id"]).index("by_batch", ["batch_id"]),

  // Remembered column matching per source app and kind of data.
  transfer_mappings: defineTable({
    lab_id: v.optional(v.id("labs")),
    source: v.string(),
    target: v.string(),
    mapping: v.string(), // JSON: { column heading: field }
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // The lab's own extra fields on samples and stock items.
  custom_field_defs: defineTable({
    lab_id: v.optional(v.id("labs")),
    target: v.string(), // samples | inventory
    label: v.string(),
    kind: v.string(), // text | number | date | choice
    options: v.optional(v.array(v.string())),
    required: v.boolean(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  // LabHuddle polls: one row per poll, one row per person's vote (so nobody can vote twice).
  meeting_polls: defineTable({
    lab_id: v.optional(v.id("labs")),
    question: v.string(),
    options: v.array(v.string()),
    status: v.string(), // "open" | "closed"
    meeting_id: v.optional(v.id("meetings")),
    created_by: v.id("users"),
    created_by_name: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  poll_votes: defineTable({
    lab_id: v.optional(v.id("labs")),
    poll_id: v.id("meeting_polls"),
    user_id: v.id("users"),
    option_index: v.number(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_poll", ["poll_id"]),

  // Community reagent catalog: products any LabOS lab has captured from a vendor site with the browser extension.
  // Shared by every lab on purpose, so it holds public product facts only: no lab, no person, no price, no quantity.
  community_reagents: defineTable({
    key: v.string(), // vendor + catalog number (or vendor + name) in lower case, so the same product is stored once
    name: v.string(),
    vendor: v.optional(v.string()),
    catalog_number: v.optional(v.string()),
    size: v.optional(v.string()),
    cas: v.optional(v.string()),
    url: v.optional(v.string()),
    image_url: v.optional(v.string()),
    search_text: v.string(),
    times_added: v.number(), // how many times labs have captured it (a count only)
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_key", ["key"]).index("by_updated", ["updated_at"])
    .searchIndex("by_text", { searchField: "search_text" }),

  // Vendors added to Shop & Vendors by LabOS users (automatically from captures and requests, or by hand).
  // Shared by every lab on purpose: public facts about the vendor only, no lab and no person.
  community_vendors: defineTable({
    key: v.string(), // the vendor's website host without www, so one site is stored once
    name: v.string(),
    website: v.string(),
    category: v.string(),
    source: v.string(), // "auto" or "custom"
    notes: v.optional(v.string()),
    times_added: v.number(),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_key", ["key"]).index("by_updated", ["updated_at"]),

  // LabHuddle knowledge base: short write-ups captured from meetings.
  knowledge_articles: defineTable({
    lab_id: v.optional(v.id("labs")),
    title: v.string(),
    category: v.string(),
    content: v.string(),
    tags: v.optional(v.string()), // comma separated
    meeting_id: v.optional(v.id("meetings")),
    created_by: v.id("users"),
    created_by_name: v.optional(v.string()),
    created_at: v.number(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]),

  video_rooms: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    meeting_id: v.optional(v.id("meetings")),
    status: v.string(),
    created_by: v.id("users"),
    created_at: v.number(),
    ended_at: v.optional(v.number()),
  }).index("by_lab", ["lab_id"]).index("by_room_id", ["room_id"])
    .index("by_meeting", ["meeting_id"]),

  // LabHuddle in-call extras: room state (lock, agenda step), host actions, reactions, chat, whiteboard, shared lab items, saved recordings.
  huddle_room: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    locked: v.boolean(),
    agenda_index: v.number(),
    agenda_started_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  huddle_controls: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    target: v.string(), // a user id, or "all"
    kind: v.string(), // "mute" | "kick"
    by: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  huddle_reactions: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    user_id: v.string(), // a member's id, or g_… for a guest
    name: v.string(),
    emoji: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  huddle_chat: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    user_id: v.string(), // a member's id, or g_… for a guest
    name: v.string(),
    text: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  huddle_strokes: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    user_id: v.string(), // a member's id, or g_… for a guest
    color: v.string(),
    width: v.number(),
    points: v.string(), // JSON [[x,y],...] with x and y from 0 to 1
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  huddle_shared: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    user_id: v.id("users"),
    name: v.string(),
    kind: v.string(), // "protocol" | "sample" | "experiment"
    title: v.string(),
    detail: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  huddle_recordings: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    meeting_id: v.optional(v.id("meetings")),
    storage_id: v.id("_storage"),
    file_name: v.string(),
    size: v.number(),
    user_id: v.id("users"),
    by_name: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  video_chat_messages: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    user_id: v.id("users"),
    message: v.string(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  // LabHuddle live calls: who is in a room, WebRTC hand-shake messages, spoken lines (for the summary) and shared notes.
  huddle_peers: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    user_id: v.string(), // a member's id, or g_… for a guest
    name: v.string(),
    sharing: v.boolean(),
    hand: v.optional(v.boolean()),
    admitted: v.optional(v.boolean()),
    joined_at: v.number(),
    last_seen: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  huddle_signals: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    from: v.string(),
    to: v.string(),
    channel: v.string(), // "cam" or "screen"
    kind: v.string(), // "offer" | "answer" | "ice" | "stop"
    data: v.string(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room_to", ["room_id", "to"]),

  huddle_lines: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    user_id: v.string(), // a member's id, or g_… for a guest
    name: v.string(),
    text: v.string(),
    at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  // LabHuddle guests: a link a member makes for one call, and the people who joined through it (they wait for the host to let them in).
  huddle_guest_links: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    title: v.string(),
    code: v.string(), // secret in the link
    created_by: v.id("users"),
    created_at: v.number(),
    expires_at: v.number(),
    revoked: v.boolean(),
  }).index("by_lab", ["lab_id"]).index("by_code", ["code"]).index("by_room", ["room_id"]),

  huddle_guests: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    link_id: v.id("huddle_guest_links"),
    token_hash: v.string(), // the guest keeps the secret; only its hash is stored
    name: v.string(),
    created_at: v.number(),
    expires_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_token", ["token_hash"]).index("by_link", ["link_id"]),

  huddle_notes: defineTable({
    lab_id: v.optional(v.id("labs")),
    room_id: v.string(),
    text: v.string(),
    updated_by: v.string(),
    updated_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_room", ["room_id"]),

  // ── Payments ────────────────────────────────────────────────────────
  payment_methods: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    method_type: v.string(),
    label: v.string(),
    last_four: v.optional(v.string()),
    is_default: v.boolean(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_user", ["user_id"]),

  payment_orders: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    amount: v.number(),
    currency: v.string(),
    status: v.string(),
    description: v.optional(v.string()),
    payment_method_id: v.optional(v.id("payment_methods")),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_user", ["user_id"]),

  // ── Procurement extras ──────────────────────────────────────────────
  alt_prices: defineTable({
    lab_id: v.optional(v.id("labs")),
    purchase_order_id: v.id("purchase_orders"),
    vendor: v.string(),
    price: v.number(),
    url: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_order", ["purchase_order_id"]),

  sds_records: defineTable({
    lab_id: v.optional(v.id("labs")),
    entity_id: v.string(),
    url: v.string(),
    hazards: v.optional(v.string()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_entity", ["entity_id"]),

  recurrence_rules: defineTable({
    lab_id: v.optional(v.id("labs")),
    entity_id: v.string(),
    pattern: v.string(),
    auto_reorder: v.boolean(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_entity", ["entity_id"]),

  // ── AI Chat ─────────────────────────────────────────────────────────
  // Changes the assistant suggested. Each one runs only after the person who asked approves it (convex/assistant.ts)
  ai_actions: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    kind: v.string(), // order | stock | task | checkout | book
    args: v.string(), // JSON, checked when it was suggested
    summary: v.string(),
    status: v.string(), // proposed | done | dismissed
    created_at: v.number(),
    decided_at: v.optional(v.number()),
  }).index("by_lab", ["lab_id"]).index("by_user", ["user_id"]),
  ai_chat_history: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    question: v.string(),
    answer: v.string(),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"]).index("by_user", ["user_id"]),

  // ── Research AI Swarm: hypothesis ratings (feedback / learning loop) ──
  hypothesis_ratings: defineTable({
    lab_id: v.optional(v.id("labs")),
    user_id: v.id("users"),
    topic: v.string(),
    disease: v.optional(v.string()),
    hypothesis: v.string(),
    rationale: v.optional(v.string()),
    rating: v.number(), // 1-5 stars
    novelty_score: v.optional(v.number()),
    unfunded: v.optional(v.boolean()),
    created_at: v.number(),
  }).index("by_lab", ["lab_id"])
    .index("by_user", ["user_id"])
    .index("by_topic", ["topic"]),
});
