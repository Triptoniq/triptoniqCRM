"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";
import { NUMERIC_12_2_MAX } from "@/lib/forms";

const GENERIC_ERROR = "Something went wrong — the change was not saved.";
const NOT_SEEDED_MESSAGE =
  "ID sequences not seeded yet — Super Admin must seed in Settings.";
const MAX_ITEMS = 50;

/**
 * Messages migration 008 raises with clean human-readable text — surface
 * these verbatim (brief: "surface DB's clean errors verbatim").
 */
const VERBATIM_NEEDLES = [
  "cannot send proposal",
  "invalid proposal status transition",
  "proposal is immutable once sent",
  "proposal items are frozen",
  "only draft proposals may be deleted",
  "proposal is closed",
  "not permitted to issue tokens",
  "not permitted to edit this proposal",
  "proposal has expired",
  "line item",
];

const ERROR_MAP: [string, string][] = [
  ["NOT SEEDED", NOT_SEEDED_MESSAGE],
  ["not permitted", "You don't have permission to do that."],
  ["row-level security", "You don't have permission to do that."],
  ["proposal not found", "This proposal no longer exists — refresh the page."],
];

function friendly(message: string): string {
  for (const needle of VERBATIM_NEEDLES)
    if (message.includes(needle)) return message;
  for (const [needle, out] of ERROR_MAP)
    if (message.includes(needle)) return out;
  return GENERIC_ERROR;
}

function isNotSeeded(message: string | null | undefined) {
  return !!message && message.includes("NOT SEEDED");
}

// ============================================================
// Create draft (from an enquiry, optionally seeded by a calc scenario)
// ============================================================

export type CreateProposalResult =
  | { ok: true; id: string }
  | { ok: false; error: string; notSeeded?: boolean };

export async function createProposal(input: {
  enquiryId: string;
  scenarioId: string | null;
  title: string;
  destination: string;
}): Promise<CreateProposalResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  const session = guard.session;
  if (!input.enquiryId)
    return { ok: false, error: "Pick the enquiry this proposal answers." };

  const supabase = await createClient();
  const { data: enquiry, error: eErr } = await supabase
    .from("enquiries")
    .select("id, member_id, destination_interest")
    .eq("id", input.enquiryId)
    .maybeSingle();
  if (eErr) return { ok: false, error: friendly(eErr.message) };
  if (!enquiry)
    return {
      ok: false,
      error: "That enquiry no longer exists — refresh and try again.",
    };

  let seed: {
    calc_scenario_id?: string;
    pricing_snapshot?: unknown;
    per_pax_price?: number | null;
    pax?: number | null;
    total_price?: number | null;
  } = {};
  let scenarioName = "";
  if (input.scenarioId) {
    const { data: scen, error: sErr } = await supabase
      .from("calc_scenarios")
      .select("id, name, outputs, per_pax_price, pax, total_price")
      .eq("id", input.scenarioId)
      .is("deleted_at", null)
      .maybeSingle();
    if (sErr) return { ok: false, error: friendly(sErr.message) };
    if (!scen)
      return {
        ok: false,
        error: "That calculator scenario no longer exists — refresh and try again.",
      };
    seed = {
      calc_scenario_id: scen.id,
      pricing_snapshot: scen.outputs,
      per_pax_price: scen.per_pax_price,
      pax: scen.pax,
      total_price: scen.total_price,
    };
    scenarioName = scen.name ?? "";
  }

  const title =
    input.title.trim().slice(0, 200) ||
    scenarioName ||
    enquiry.destination_interest ||
    "Trip proposal";
  const destination =
    input.destination.trim().slice(0, 300) ||
    enquiry.destination_interest ||
    null;

  const { data, error } = await supabase
    .from("proposals")
    .insert({
      enquiry_id: enquiry.id,
      member_id: enquiry.member_id,
      title,
      destination,
      created_by: session.profile.id,
      ...seed,
    })
    .select("id")
    .single();
  if (error)
    return {
      ok: false,
      error: friendly(error.message),
      notSeeded: isNotSeeded(error.message),
    };

  revalidatePath("/proposals");
  return { ok: true, id: data.id };
}

// ============================================================
// Save draft (cover fields + replace items) — RLS-scoped, draft-only
// (item freeze + content freeze are DB triggers; their errors surface verbatim)
// ============================================================

export type ItemInput = {
  description: string;
  quantity: number;
  unitPrice: number | null;
};

export type SaveDraftResult = { ok: true } | { ok: false; error: string };

export async function saveDraft(
  id: string,
  patch: {
    title: string;
    destination: string;
    validUntil: string | null;
    perPax: number | null;
    pax: number | null;
    memberId?: string | null;
  },
  items: ItemInput[],
): Promise<SaveDraftResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;

  const title = patch.title.trim();
  if (!title) return { ok: false, error: "Title is required." };
  if (items.length > MAX_ITEMS)
    return { ok: false, error: `Too many line items — the limit is ${MAX_ITEMS}.` };
  for (const it of items) {
    if (!it.description.trim())
      return { ok: false, error: "Every line item needs a description." };
    if (!Number.isFinite(it.quantity) || it.quantity < 1 || it.quantity > 9999)
      return { ok: false, error: "Item quantity must be between 1 and 9,999." };
    if (
      it.unitPrice !== null &&
      (!Number.isFinite(it.unitPrice) ||
        it.unitPrice < 0 ||
        it.unitPrice > NUMERIC_12_2_MAX)
    )
      return { ok: false, error: "Item unit price is out of range." };
  }
  const perPax = patch.perPax;
  const pax = patch.pax;
  if (perPax !== null && (!Number.isFinite(perPax) || perPax < 0 || perPax > NUMERIC_12_2_MAX))
    return { ok: false, error: "Per-pax price is out of range." };
  if (pax !== null && (!Number.isFinite(pax) || pax < 1 || pax > 999))
    return { ok: false, error: "Pax must be between 1 and 999." };
  const total = perPax !== null && pax !== null ? perPax * pax : null;
  if (total !== null && total > NUMERIC_12_2_MAX)
    return {
      ok: false,
      error: "Amounts too large — reduce the numbers and try again.",
    };

  const supabase = await createClient();
  const update: Record<string, unknown> = {
    title: title.slice(0, 200),
    destination: patch.destination.trim().slice(0, 300) || null,
    valid_until: patch.validUntil || null,
    per_pax_price: perPax,
    pax,
    total_price: total,
  };
  if (patch.memberId !== undefined) update.member_id = patch.memberId;

  const { data, error } = await supabase
    .from("proposals")
    .update(update)
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data || data.length === 0)
    return {
      ok: false,
      error:
        "You don't own this proposal — only the owner or an admin can edit it.",
    };

  // Atomic replace via RPC — no delete-then-insert window (migration 010).
  const { error: itemsErr } = await supabase.rpc("replace_proposal_items", {
    p_proposal_id: id,
    p_items: items.map((it) => ({
      description: it.description.trim().slice(0, 500),
      quantity: it.quantity,
      unit_price: it.unitPrice,
    })),
  });
  if (itemsErr) return { ok: false, error: friendly(itemsErr.message) };

  revalidatePath("/proposals");
  revalidatePath(`/proposals/${id}`);
  return { ok: true };
}

// ============================================================
// Send flow — mark sent, then mint the public link (view + accept + decline).
// Raw tokens are returned to the caller ONCE and never stored anywhere.
// ============================================================

export type IssueLinksResult =
  | {
      ok: true;
      /** Relative public path — client prepends its own origin. */
      path: string;
      expiresAt: string;
      proposalNo: string;
      memberPhone: string | null;
    }
  | { ok: false; error: string };

const VIEW_TTL_HOURS = 720; // 30 days

export async function issueLinks(id: string): Promise<IssueLinksResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;

  const supabase = await createClient();
  const { data: prop, error: pErr } = await supabase
    .from("proposals")
    .select("proposal_no, status, member:members!proposals_member_id_fkey(phone)")
    .eq("id", id)
    .maybeSingle();
  if (pErr) return { ok: false, error: friendly(pErr.message) };
  if (!prop)
    return { ok: false, error: "This proposal no longer exists — refresh the page." };
  if (prop.status === "draft")
    return {
      ok: false,
      error: "This proposal is still a draft — send it first to mint a link.",
    };

  type TokenRow = { o_token: string; o_kind: string; o_expires_at: string };
  const tokens: Record<string, TokenRow> = {};
  for (const kind of ["view", "accept", "decline"] as const) {
    const { data, error } = await supabase.rpc("issue_proposal_token", {
      p_proposal_id: id,
      p_kind: kind,
      p_ttl_hours: VIEW_TTL_HOURS,
    });
    if (error) return { ok: false, error: friendly(error.message) };
    const row = (data as TokenRow[] | null)?.[0];
    if (!row) return { ok: false, error: GENERIC_ERROR };
    tokens[kind] = row;
  }

  const member = prop.member as unknown as { phone: string | null } | null;
  return {
    ok: true,
    path: `/p/proposal/${tokens.view!.o_token}?a=${tokens.accept!.o_token}&d=${tokens.decline!.o_token}`,
    expiresAt: tokens.view!.o_expires_at,
    proposalNo: prop.proposal_no,
    memberPhone: member?.phone ?? null,
  };
}

export async function sendProposal(id: string): Promise<IssueLinksResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("proposals")
    .update({ status: "sent" })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data || data.length === 0)
    return {
      ok: false,
      error:
        "You don't own this proposal — only the owner or an admin can send it.",
    };

  // No revalidatePath here — it would swap the builder for the read-only view
  // before the once-only link modal can be shown. The client refreshes the
  // route when the modal closes; all proposals pages are force-dynamic.
  return issueLinks(id);
}
