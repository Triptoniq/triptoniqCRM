"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";
import { matchStaff } from "@/lib/lead-import";
import { todayIST } from "../bookings/format";
import { CALL_SLOT_LABEL } from "../customers/format";

// note: "use server" modules may only export async functions — keep local
const NOT_SEEDED_MESSAGE =
  "ID sequences not seeded yet — Super Admin must seed in Settings.";
const GENERIC_ERROR = "Something went wrong — the change was not saved.";

function isNotSeeded(message: string | null | undefined) {
  return !!message && message.includes("NOT SEEDED");
}

/** Map raw DB/RLS/constraint errors to human messages — never leak raw text. */
const ERROR_MAP: [string, string][] = [
  ["NOT SEEDED", NOT_SEEDED_MESSAGE],
  ["not permitted", "You don't have permission to do that."],
  ["row-level security", "You don't have permission to do that."],
  [
    "phone already belongs",
    "This phone already belongs to an existing member — link the enquiry instead.",
  ],
  ["phone is unparseable", "Phone is unparseable — fix the enquiry's phone first."],
  ["review item not found", "This review no longer exists — refresh the page."],
  ["already resolved", "This review was already resolved — refresh the page."],
  ["not a listed candidate", "That member is not a candidate for this review."],
  ["candidate member no longer exists", "That member no longer exists."],
  ["lead name is required", "Lead name is required."],
  ["uq_members_phone_live", "A customer with this phone already exists."],
];

function friendly(message: string): string {
  for (const [needle, out] of ERROR_MAP)
    if (message.includes(needle)) return out;
  return GENERIC_ERROR;
}

export type ActionResult =
  | { ok: true; message: string; tone: "ok" | "warn" }
  | { ok: false; error: string; notSeeded?: boolean };

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type EnquiryStatus = "new" | "contacted" | "quoted" | "won" | "lost";

export async function updateEnquiryStatus(
  id: string,
  status: EnquiryStatus,
  lostReason?: string,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;

  const supabase = await createClient();
  const patch: { status: EnquiryStatus; lost_reason?: string | null } = {
    status,
  };
  if (status === "lost") patch.lost_reason = lostReason?.trim() || null;
  const { data, error } = await supabase
    .from("enquiries")
    .update(patch)
    .eq("id", id)
    .select("id");
  if (error)
    return {
      ok: false,
      error: friendly(error.message),
      notSeeded: isNotSeeded(error.message),
    };
  if (!data || data.length === 0)
    return {
      ok: false,
      error: "You don't own this lead — only the owner or an admin can move it.",
    };
  revalidatePath("/leads");
  return { ok: true, message: `Moved to ${status}`, tone: "ok" };
}

// ============================================================
// Dedupe pipeline — one atomic SECURITY DEFINER RPC (006):
// normalize phone → find_member_match → exact: link · none: create member +
// link (concurrent create races re-match) · email_only / conflict /
// unparseable: enquiry unlinked + review row(s) → assign_enquiry_owner.
// leadgen_id duplicates return outcome 'duplicate' with no partial writes.
// ============================================================

type PipelineRow = {
  enquiry_id: string;
  enquiry_no: string;
  outcome: "linked" | "member_created" | "review" | "duplicate";
  member_id: string | null;
};

type PipelineResult =
  | { kind: PipelineRow["outcome"]; enquiryId: string }
  | { kind: "error"; error: string; notSeeded: boolean };

async function runPipeline(
  supabase: Supabase,
  input: {
    name: string;
    phone: string | null;
    email: string | null;
    source: string;
    destination: string | null;
    budget: number | null;
    pax: number | null;
    note: string | null;
    leadgenId: string | null;
    meta: Record<string, string>;
    importRowId: string | null;
  },
): Promise<PipelineResult> {
  const { data, error } = await supabase.rpc("create_enquiry_pipeline", {
    p_name: input.name,
    p_phone: input.phone,
    p_email: input.email,
    p_source: input.source,
    p_destination: input.destination,
    p_budget: input.budget,
    p_pax: input.pax,
    p_note: input.note,
    p_leadgen_id: input.leadgenId,
    p_meta: input.meta,
    p_import_row_id: input.importRowId,
  });
  if (error)
    return {
      kind: "error",
      error: error.message,
      notSeeded: isNotSeeded(error.message),
    };
  const row = (data as PipelineRow[] | null)?.[0];
  if (!row) return { kind: "error", error: GENERIC_ERROR, notSeeded: false };
  return { kind: row.outcome, enquiryId: row.enquiry_id };
}

// ============================================================
// Validation limits (shared by quick add + import)
// ============================================================

const MAX_IMPORT_ROWS = 2000;
const MAX_RAW_BYTES = 8192; // per-row raw jsonb cap
const BUDGET_MAX = 99999999.99;
const PAX_MAX = 500;
const LIMITS = {
  name: 200,
  phone: 40,
  email: 320,
  leadgenId: 128,
  destination: 300,
  note: 2000,
} as const;

function rowError(r: ImportRowPayload, n: number): string | null {
  const at = `Row ${n}`;
  if (JSON.stringify(r.raw).length > MAX_RAW_BYTES)
    return `${at}: raw data exceeds ${MAX_RAW_BYTES / 1024}KB.`;
  if (r.name && r.name.length > LIMITS.name)
    return `${at}: name longer than ${LIMITS.name} characters.`;
  if (r.phone && r.phone.length > LIMITS.phone)
    return `${at}: phone longer than ${LIMITS.phone} characters.`;
  if (r.email && r.email.length > LIMITS.email)
    return `${at}: email longer than ${LIMITS.email} characters.`;
  if (r.leadgenId && r.leadgenId.length > LIMITS.leadgenId)
    return `${at}: external ID longer than ${LIMITS.leadgenId} characters.`;
  if (r.destination && r.destination.length > LIMITS.destination)
    return `${at}: destination longer than ${LIMITS.destination} characters.`;
  if (r.note && r.note.length > LIMITS.note)
    return `${at}: note longer than ${LIMITS.note} characters.`;
  if (r.comment && r.comment.length > LIMITS.note)
    return `${at}: comment longer than ${LIMITS.note} characters.`;
  if (r.status !== null && !["contacted", "quoted", "lost"].includes(r.status))
    return `${at}: unknown status.`;
  if (r.leadAt && Number.isNaN(Date.parse(r.leadAt))) return `${at}: check the lead date.`;
  if ([r.contactedOn, r.followUpOn].some((d) => d && !/^\d{4}-\d{2}-\d{2}$/.test(d)))
    return `${at}: check the contact and follow-up dates.`;
  if (r.owner && r.owner.length > LIMITS.name)
    return `${at}: assigned-to name longer than ${LIMITS.name} characters.`;
  if (r.budget !== null && (r.budget < 0 || r.budget > BUDGET_MAX))
    return `${at}: budget must be between 0 and ${BUDGET_MAX}.`;
  if (r.pax !== null && (r.pax < 1 || r.pax > PAX_MAX))
    return `${at}: pax must be between 1 and ${PAX_MAX}.`;
  if (JSON.stringify(r.meta).length > MAX_RAW_BYTES)
    return `${at}: campaign/meta data exceeds ${MAX_RAW_BYTES / 1024}KB.`;
  return null;
}

// ============================================================
// Quick add
// ============================================================

export type QuickAddInput = {
  name: string;
  phone: string;
  email: string;
  destination: string;
  pax: string;
  budget: string;
  source: string;
  note: string;
  callSlot?: string;
};

export async function quickAddEnquiry(
  input: QuickAddInput,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;

  const name = input.name.trim();
  const phone = input.phone.trim();
  if (!name || !phone)
    return { ok: false, error: "Name and phone are required." };
  if (name.length > LIMITS.name || phone.length > LIMITS.phone)
    return { ok: false, error: "Name or phone is too long." };

  const budget = Number(input.budget.replace(/[^\d.]/g, "")) || null;
  const pax = parseInt(input.pax, 10) || null;
  if (budget !== null && (budget < 0 || budget > BUDGET_MAX))
    return { ok: false, error: `Budget must be between 0 and ${BUDGET_MAX}.` };
  if (pax !== null && (pax < 1 || pax > PAX_MAX))
    return { ok: false, error: `Pax must be between 1 and ${PAX_MAX}.` };

  const supabase = await createClient();
  const result = await runPipeline(supabase, {
    name,
    phone,
    email: input.email.trim().slice(0, LIMITS.email) || null,
    source: input.source,
    destination: input.destination.trim().slice(0, LIMITS.destination) || null,
    budget,
    pax,
    note: input.note.trim().slice(0, LIMITS.note) || null,
    leadgenId: null,
    // the insert trigger (068) copies this into call_slot
    meta: input.callSlot && input.callSlot in CALL_SLOT_LABEL ? { call_slot: input.callSlot } : {},
    importRowId: null,
  });

  if (result.kind === "error")
    return {
      ok: false,
      error: friendly(result.error),
      notSeeded: result.notSeeded,
    };
  revalidatePath("/leads");
  const suffix =
    result.kind === "linked"
      ? "linked to existing member"
      : result.kind === "member_created"
        ? "new member created"
        : result.kind === "duplicate"
          ? "already exists"
          : "sent to review queue";
  return {
    ok: true,
    message: `✓ Lead added — ${name} · ${suffix}`,
    tone: result.kind === "review" ? "warn" : "ok",
  };
}

// ============================================================
// Review queue resolution — atomic resolve_review RPC (006)
// ============================================================

export async function resolveReview(input: {
  action: "link" | "new_member" | "dismiss";
  queueId: string;
  memberId?: string;
}): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  if (!input.queueId)
    return { ok: false, error: "This review no longer exists — refresh the page." };
  if (input.action === "link" && !input.memberId)
    return { ok: false, error: "No candidate member selected." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_review", {
    p_queue_id: input.queueId,
    p_action: input.action === "new_member" ? "create_new" : input.action,
    p_member_id: input.memberId ?? null,
  });
  if (error)
    return {
      ok: false,
      error: friendly(error.message),
      notSeeded: isNotSeeded(error.message),
    };

  revalidatePath("/leads");
  const message =
    input.action === "link"
      ? "✓ Enquiry linked to existing member"
      : input.action === "new_member"
        ? "✓ New member created — enquiry attached"
        : "Review dismissed — enquiry stays unlinked";
  return { ok: true, message, tone: input.action === "dismiss" ? "warn" : "ok" };
}

// ============================================================
// CSV import — import_batches + import_rows + per-row pipeline RPC.
// Bookkeeping goes through record_import_row / finalize_import_batch
// (definer fns, uploader-or-admin) so sales never needs UPDATE RLS here.
// ============================================================

export type ImportRowPayload = {
  raw: Record<string, string>;
  name: string | null;
  phone: string | null;
  email: string | null;
  leadgenId: string | null;
  destination: string | null;
  pax: number | null;
  budget: number | null;
  note: string | null;
  meta: Record<string, string>;
  /** sheet Status already mapped to a stage; null = stays new */
  status: "contacted" | "quoted" | "lost" | null;
  /** saved as a lead update (and lost reason when lost) */
  comment: string | null;
  /** when the enquiry came in (IST timestamp) → the lead's created date */
  leadAt: string | null;
  /** YYYY-MM-DD; dates the comment */
  contactedOn: string | null;
  /** YYYY-MM-DD */
  followUpOn: string | null;
  /** staff name from the sheet; unknown names are auto-assigned */
  owner: string | null;
};

export type ImportResult =
  | {
      ok: true;
      imported: number;
      review: number;
      duplicates: number;
      rejected: number;
      /** leads created but whose status/comment/owner/date was refused (e.g. not the owner) */
      unsaved: number;
    }
  | { ok: false; error: string; notSeeded?: boolean };

export async function importEnquiries(
  filename: string,
  rows: ImportRowPayload[],
): Promise<ImportResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  const session = guard.session;
  if (rows.length === 0) return { ok: false, error: "No rows to import." };
  if (rows.length > MAX_IMPORT_ROWS)
    return {
      ok: false,
      error: `Too many rows — the limit is ${MAX_IMPORT_ROWS} per import. Split the file and retry.`,
    };
  // validate everything BEFORE any insert
  for (let i = 0; i < rows.length; i++) {
    const err = rowError(rows[i]!, i + 1);
    if (err) return { ok: false, error: err };
  }

  const supabase = await createClient();
  const { data: batch, error: bErr } = await supabase
    .from("import_batches")
    .insert({
      source: "meta_csv",
      filename,
      uploaded_by: session.profile.id,
      row_count: rows.length,
    })
    .select("id")
    .single();
  if (bErr) return { ok: false, error: friendly(bErr.message) };

  let imported = 0;
  let review = 0;
  let duplicates = 0;
  let rejected = 0;
  const unsaved = new Set<string>();
  const dated: { id: string; at: string }[] = [];
  let notSeeded = false;
  const today = todayIST();
  const { data: staff } = await supabase
    .from("profiles")
    .select("id, name")
    .eq("active", true)
    .in("role_key", ["super_admin", "admin", "sales", "ops"]);

  // ponytail: sequential per-row RPC calls — ~3 round-trips/row caps this at
  // roughly 2–4 rows/sec. Fine for 2000-row Meta exports; upgrade path is a
  // set-based import RPC taking the whole payload as jsonb.
  for (const r of rows) {
    const { data: importRow, error: irErr } = await supabase
      .from("import_rows")
      .insert({ batch_id: batch.id, raw: r.raw })
      .select("id")
      .single();
    if (irErr) {
      rejected++;
      continue;
    }
    const setRow = (
      status: string,
      error: string | null = null,
      enquiryId: string | null = null,
    ) =>
      supabase.rpc("record_import_row", {
        p_row_id: importRow.id,
        p_status: status,
        p_error: error,
        p_enquiry_id: enquiryId,
      });

    if (!r.name) {
      rejected++;
      await setRow("rejected", "missing lead name");
      continue;
    }

    // Already in the CRM: this phone has an open lead, or one at least as recent
    // as this row. Someone whose old lead is closed and who asks again gets a new one.
    // ponytail: sales only see their own + unassigned leads, so their imports can
    // miss a colleague's; move into create_enquiry_pipeline if that matters.
    const digits = (r.phone ?? "").replace(/\D/g, "").slice(-10);
    if (digits.length === 10) {
      const { data: prior } = await supabase
        .from("enquiries")
        .select("id, status, created_at, destination_interest, email, meta")
        .like("phone_normalized", `%${digits}`)
        .order("created_at", { ascending: false });
      const covered = prior?.some(
        (e) =>
          ["new", "contacted", "quoted"].includes(e.status) ||
          (r.leadAt !== null && Date.parse(e.created_at) >= Date.parse(r.leadAt)),
      );
      if (covered) {
        // Re-export of a lead we already have: refresh what the customer filled in
        // (form answers, call slot, email) on the lead for this trip, else the newest.
        // Stage, owner, updates and follow-ups stay as staff left them.
        const word = (d: string | null) => (d ?? "").split(/[\s,&/]+/)[0]!.toLowerCase();
        const target =
          prior!.find((e) => r.destination && word(e.destination_interest) === word(r.destination)) ?? prior![0]!;
        const meta = { ...(target.meta as Record<string, string> | null), ...r.meta };
        const { error } = await supabase
          .from("enquiries")
          .update({
            meta,
            email: r.email ?? target.email,
            call_slot: meta.call_slot?.toLowerCase().match(/morning|afternoon|evening/)?.[0] ?? null,
          })
          .eq("id", target.id);
        if (error) unsaved.add(target.id);
        duplicates++;
        await setRow("duplicate", null, target.id);
        continue;
      }
    }

    const result = await runPipeline(supabase, {
      name: r.name,
      phone: r.phone,
      email: r.email,
      source: "meta_lead_ads",
      destination: r.destination,
      budget: r.budget,
      pax: r.pax,
      note: r.note,
      leadgenId: r.leadgenId,
      meta: r.meta,
      importRowId: importRow.id,
    });

    if (result.kind === "error") {
      rejected++;
      await setRow("rejected", result.error);
      if (result.notSeeded) {
        notSeeded = true;
        rejected += rows.length - (imported + review + duplicates + rejected);
        break; // every remaining row would fail identically
      }
      continue;
    }
    if (result.kind === "duplicate") {
      // already in the CRM: its stage and updates live there now, a re-import must not rewrite them
      duplicates++;
      await setRow("duplicate");
      continue;
    }
    if (result.kind === "review") {
      review++;
      await setRow("review", null, result.enquiryId);
    } else {
      imported++;
      await setRow("imported", null, result.enquiryId);
    }

    if (r.leadAt && Date.parse(r.leadAt) <= Date.now()) dated.push({ id: result.enquiryId, at: r.leadAt });

    const owner = r.owner ? matchStaff(r.owner, staff ?? []) : null;
    if (owner) {
      const { error } = await supabase.rpc("assign_enquiry", {
        p_enquiry_id: result.enquiryId,
        p_assignee: owner,
      });
      if (error) unsaved.add(result.enquiryId);
    }

    // the sheet's own progress: comment / follow-up → update (moves status too), else just the status
    const said = [r.contactedOn, r.leadAt?.slice(0, 10)].find((d) => d && d <= today) ?? today;
    // a follow-up from before the last contact has already happened
    const followUp = r.followUpOn && r.followUpOn >= said ? r.followUpOn : "";
    const after = r.comment || followUp
      ? await addLeadUpdate(result.enquiryId, {
          updateOn: said,
          note: r.comment ?? "Follow-up date from the imported sheet",
          followUpOn: followUp,
          status: r.status ?? "",
        })
      : r.status
        ? await updateEnquiryStatus(result.enquiryId, r.status)
        : null;
    if (after && !after.ok) unsaved.add(result.enquiryId);
  }

  // Dates go on last: auto-assign picks whoever got a lead longest ago (by
  // created_at), so back-dating as we go would send every lead to one person.
  for (const { id, at } of dated) {
    const { data } = await supabase.from("enquiries").update({ created_at: at }).eq("id", id).select("id");
    if (!data?.length) unsaved.add(id);
  }

  await supabase.rpc("finalize_import_batch", {
    p_batch_id: batch.id,
    p_imported: imported,
    p_review: review,
    p_rejected: rejected,
    p_status: notSeeded ? "failed" : "done",
    p_error: notSeeded ? NOT_SEEDED_MESSAGE : null,
  });

  revalidatePath("/leads");
  if (notSeeded) return { ok: false, error: NOT_SEEDED_MESSAGE, notSeeded };
  return { ok: true, imported, review, duplicates, rejected, unsaved: unsaved.size };
}

// ============================================================
// Edit a lead's details after it was created (RLS: admins/ops any, sales own).
// Changing the phone doesn't re-link the customer: the member stays as is.
// ============================================================

export type LeadDetailsInput = {
  name: string;
  phone: string;
  email: string;
  destination: string;
  budget: string;
  pax: string;
  travelType: string;
  callSlot: string;
};

export async function updateLeadDetails(
  id: string,
  input: LeadDetailsInput,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;

  const name = input.name.trim();
  const phone = input.phone.trim();
  const email = input.email.trim();
  const destination = input.destination.trim();
  if (!name) return { ok: false, error: "Lead name is required." };
  if (
    name.length > LIMITS.name ||
    phone.length > LIMITS.phone ||
    email.length > LIMITS.email ||
    destination.length > LIMITS.destination
  )
    return { ok: false, error: "One of the fields is too long." };
  const budget = input.budget.trim() ? Number(input.budget.replace(/[^\d.]/g, "")) : null;
  const pax = input.pax.trim() ? parseInt(input.pax, 10) : null;
  if (budget !== null && !(budget >= 0 && budget <= BUDGET_MAX))
    return { ok: false, error: `Budget must be between 0 and ${BUDGET_MAX}.` };
  if (pax !== null && !(pax >= 1 && pax <= PAX_MAX))
    return { ok: false, error: `Travellers must be between 1 and ${PAX_MAX}.` };
  if (input.travelType && !["FIT", "GIT"].includes(input.travelType))
    return { ok: false, error: GENERIC_ERROR };
  if (input.callSlot && !(input.callSlot in CALL_SLOT_LABEL)) return { ok: false, error: GENERIC_ERROR };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("enquiries")
    .update({
      name,
      phone: phone || null,
      email: email || null,
      destination_interest: destination || null,
      budget,
      pax,
      travel_type: input.travelType || null,
      call_slot: input.callSlot || null,
    })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length)
    return { ok: false, error: "You don't own this lead — only the owner or an admin can edit it." };
  revalidatePath("/leads");
  revalidatePath(`/leads/${id}`);
  return { ok: true, message: "Lead updated", tone: "ok" };
}

// ============================================================
// Assign a lead by hand (056): sales take unassigned leads for themselves;
// admins and ops assign any lead to anyone who works leads.
// ============================================================

export async function assignEnquiry(id: string, assigneeId: string): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  const supabase = await createClient();
  const { error } = await supabase.rpc("assign_enquiry", {
    p_enquiry_id: id,
    p_assignee: assigneeId,
  });
  if (error) {
    if (error.message.includes("already assigned"))
      return { ok: false, error: "Someone else took this lead — refresh the page." };
    if (error.message.includes("assignee is not active"))
      return { ok: false, error: "That person can't be assigned leads." };
    return { ok: false, error: friendly(error.message) };
  }
  revalidatePath("/leads");
  revalidatePath(`/leads/${id}`);
  return { ok: true, message: "Lead assigned", tone: "ok" };
}

// ============================================================
// Lead updates (055): what the customer said, on which day, with an optional
// status change and next follow-up date.
// ============================================================

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UPDATE_ERRORS: [string, string][] = [
  ["in the future", "The update date can't be in the future."],
  ["follow_up_after", "The follow-up date can't be before the update date."],
];
const updateError = (m: string) =>
  UPDATE_ERRORS.find(([needle]) => m.includes(needle))?.[1] ?? friendly(m);

export type LeadUpdateInput = {
  updateOn: string;
  note: string;
  followUpOn: string;
};

function checkUpdate(input: LeadUpdateInput): string | null {
  if (!DATE_RE.test(input.updateOn)) return "Pick the date of the update.";
  if (input.followUpOn && !DATE_RE.test(input.followUpOn)) return "Check the follow-up date.";
  const note = input.note.trim();
  if (!note) return "Write what the customer said.";
  if (note.length > LIMITS.note) return `Keep it under ${LIMITS.note} characters.`;
  return null;
}

export async function addLeadUpdate(
  enquiryId: string,
  input: LeadUpdateInput & { status: EnquiryStatus | "" },
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  const bad = checkUpdate(input);
  if (bad) return { ok: false, error: bad };

  // update first, then the status: if the move is refused, the update is taken
  // back out, so neither is left half-saved
  const supabase = await createClient();
  const { data: row, error } = await supabase
    .from("enquiry_updates")
    .insert({
      enquiry_id: enquiryId,
      update_on: input.updateOn,
      note: input.note.trim(),
      status_after: input.status || null,
      follow_up_on: input.followUpOn || null,
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: updateError(error.message) };
  if (input.status) {
    const moved = await updateEnquiryStatus(
      enquiryId,
      input.status,
      input.status === "lost" ? input.note.trim().slice(0, 500) : undefined,
    );
    if (!moved.ok) {
      await supabase.from("enquiry_updates").delete().eq("id", row.id);
      return moved;
    }
  }
  revalidatePath("/leads");
  revalidatePath(`/leads/${enquiryId}`);
  return { ok: true, message: "Update saved", tone: "ok" };
}

export async function editLeadUpdate(
  id: string,
  input: LeadUpdateInput,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  const bad = checkUpdate(input);
  if (bad) return { ok: false, error: bad };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("enquiry_updates")
    .update({
      update_on: input.updateOn,
      note: input.note.trim(),
      follow_up_on: input.followUpOn || null,
    })
    .eq("id", id)
    .select("enquiry_id");
  if (error) return { ok: false, error: updateError(error.message) };
  if (!data?.length)
    return { ok: false, error: "Only the person who wrote this update or an admin can change it." };
  revalidatePath("/leads");
  revalidatePath(`/leads/${data[0]!.enquiry_id}`);
  return { ok: true, message: "Update changed", tone: "ok" };
}

export async function deleteLeadUpdate(id: string): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("enquiry_updates")
    .delete()
    .eq("id", id)
    .select("enquiry_id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length)
    return { ok: false, error: "Only the person who wrote this update or an admin can delete it." };
  revalidatePath("/leads");
  revalidatePath(`/leads/${data[0]!.enquiry_id}`);
  return { ok: true, message: "Update deleted", tone: "ok" };
}

// ============================================================
// Lead category (067): hot / warm / cold, or cleared.
// ============================================================

export type LeadCategory = "hot" | "warm" | "cold";

export async function setLeadCategory(id: string, category: LeadCategory | ""): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  if (category && !["hot", "warm", "cold"].includes(category)) return { ok: false, error: GENERIC_ERROR };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("enquiries")
    .update({ category: category || null })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length)
    return { ok: false, error: "You don't own this lead — only the owner or an admin can edit it." };
  revalidatePath("/leads");
  revalidatePath(`/leads/${id}`);
  return { ok: true, message: "Category updated", tone: "ok" };
}
