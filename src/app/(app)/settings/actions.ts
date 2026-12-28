"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { type Role } from "@/lib/auth";
import { requireRole } from "@/lib/api-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { siteUrl } from "@/lib/site-url";
import { canDeleteEmployee } from "@/lib/employee-delete";

export type ActionResult = { ok: true } | { ok: false; error: string };

const GENERIC_ERROR = "Something went wrong — the change was not saved.";
const NO_ROWS_ERROR =
  "Nothing was changed — you may not have permission, or the record no longer exists.";

// These DB-raised messages are already human — surface them verbatim.
const PASSTHROUGH = [
  "only super_admin",
  "seed value must",
  "unknown or already seeded",
  "NOT SEEDED",
  "last filed number must",
];

/** Map raw DB/RLS/constraint errors to human messages — never leak raw text. */
const ERROR_MAP: [string, string][] = [
  ["row-level security", "You don't have permission to do that."],
  ["not permitted", "You don't have permission to do that."],
  ["duplicate key", "A record like that already exists."],
  ["violates foreign key", "That record is referenced elsewhere and can't be changed."],
];

function friendly(message: string): string {
  for (const p of PASSTHROUGH) if (message.includes(p)) return message;
  for (const [needle, out] of ERROR_MAP)
    if (message.includes(needle)) return out;
  return GENERIC_ERROR;
}

export async function seedSequence(
  kind: string,
  currentMax: number,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin"]);
  if (!guard.ok) return guard;
  if (!Number.isFinite(currentMax) || currentMax < 0)
    return { ok: false, error: "Enter the current max as a number ≥ 0." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("seed_id_sequence", {
    p_kind: kind,
    p_current_max: Math.trunc(currentMax),
  });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/settings");
  return { ok: true };
}

/**
 * Set the last invoice / credit-note number already filed for an FY, so the
 * system continues from it. seed_doc_sequence() (020) refuses once that FY's
 * numbering is in use.
 */
export async function seedDocSequence(
  docType: "invoice" | "credit_note",
  fy: string,
  lastValue: number,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin"]);
  if (!guard.ok) return guard;
  if (!Number.isInteger(lastValue) || lastValue < 0 || lastValue > 9999)
    return { ok: false, error: "Enter the last filed number as a whole number from 0 to 9999." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("seed_doc_sequence", {
    p_doc_type: docType,
    p_fy: fy,
    p_last_value: lastValue,
  });
  if (error)
    return {
      ok: false,
      error: error.message.includes("already in use")
        ? `FY ${fy} numbering is already in use and can't be changed.`
        : friendly(error.message),
    };
  revalidatePath("/settings");
  return { ok: true };
}

// Only the rules invoicing and the calculator read (src/lib/tax.ts, 017, 022).
// TCS base isn't editable: invoices always take TCS on the GST-inclusive amount.
const TAX_RULE_KEYS = ["gst_tour", "tcs_intl_package"] as const;

export type TaxRuleInput = {
  id: string | null;
  rule_key: string;
  fy: string;
  rate_percent: number;
  notes: string;
};

export async function saveTaxRule(input: TaxRuleInput): Promise<ActionResult> {
  const guard = await requireRole(["super_admin"]);
  if (!guard.ok) return guard;
  const rate = input.rate_percent;
  // rate_percent is numeric(6,3): Postgres rounds anything finer
  if (!Number.isFinite(rate) || rate < 0 || rate > 100)
    return { ok: false, error: "Enter a rate from 0 to 100." };
  const notes = input.notes.trim() || null;
  const supabase = await createClient();

  if (input.id) {
    const { data: before } = await supabase
      .from("tax_rules")
      .select("rule_key, fy, rate_percent, notes")
      .eq("id", input.id)
      .maybeSingle();
    const { data, error } = await supabase
      .from("tax_rules")
      .update({ rate_percent: rate, notes })
      .eq("id", input.id)
      .select("id");
    if (error) return { ok: false, error: friendly(error.message) };
    if (!data?.length) return { ok: false, error: NO_ROWS_ERROR };
    await audit(guard.session.profile.id, "tax_rule.update", input.id, {
      rule_key: before?.rule_key,
      fy: before?.fy,
      from: before ? Number(before.rate_percent) : null,
      to: rate,
    }, "tax_rules");
  } else {
    if (!(TAX_RULE_KEYS as readonly string[]).includes(input.rule_key))
      return { ok: false, error: "Pick a rule." };
    const m = /^(\d{2})-(\d{2})$/.exec(input.fy.trim());
    if (!m || (Number(m[1]) + 1) % 100 !== Number(m[2]))
      return { ok: false, error: "Enter the FY like 27-28." };
    const { data, error } = await supabase
      .from("tax_rules")
      .insert({
        rule_key: input.rule_key,
        fy: m[0],
        rate_percent: rate,
        tcs_base: input.rule_key === "tcs_intl_package" ? "incl_gst" : null,
        notes,
      })
      .select("id")
      .single();
    if (error)
      return {
        ok: false,
        error: error.message.includes("duplicate key")
          ? `There is already a ${input.rule_key} rule for FY ${m[0]} — edit that one.`
          : friendly(error.message),
      };
    await audit(guard.session.profile.id, "tax_rule.create", data.id, {
      rule_key: input.rule_key,
      fy: m[0],
      to: rate,
    }, "tax_rules");
  }
  revalidatePath("/settings");
  return { ok: true };
}

export type RoutingRuleInput = {
  id: string | null;
  destination_pattern: string;
  assignee_profile_id: string;
  priority: number;
  active: boolean;
};

export async function saveRoutingRule(
  input: RoutingRuleInput,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  const pattern = input.destination_pattern.trim();
  if (!pattern) return { ok: false, error: "Destination pattern is required." };
  if (!input.assignee_profile_id)
    return { ok: false, error: "Pick an assignee." };
  const row = {
    destination_pattern: pattern,
    assignee_profile_id: input.assignee_profile_id,
    priority: Number.isFinite(input.priority) ? Math.trunc(input.priority) : 100,
    active: input.active,
  };
  const supabase = await createClient();
  const { data, error } = input.id
    ? await supabase
        .from("routing_rules")
        .update(row)
        .eq("id", input.id)
        .select("id")
    : await supabase.from("routing_rules").insert(row).select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data || data.length === 0) return { ok: false, error: NO_ROWS_ERROR };
  revalidatePath("/settings");
  return { ok: true };
}

export async function deleteRoutingRule(id: string): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("routing_rules")
    .delete()
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data || data.length === 0) return { ok: false, error: NO_ROWS_ERROR };
  revalidatePath("/settings");
  return { ok: true };
}

export async function updateProfileRole(
  id: string,
  roleKey: Role,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin"]);
  if (!guard.ok) return guard;
  if (id === guard.session.profile.id)
    return { ok: false, error: "You cannot change your own role." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ role_key: roleKey })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data || data.length === 0) return { ok: false, error: NO_ROWS_ERROR };
  revalidatePath("/settings");
  return { ok: true };
}

export async function setProfileActive(
  id: string,
  active: boolean,
): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  const me = guard.session.profile;
  if (id === me.id)
    return { ok: false, error: "You cannot deactivate yourself." };
  // Same ladder as delete for admins: an admin never switches another admin
  // (or the super admin) on or off. The super admin may deactivate anyone.
  const { data: target } = await createAdminClient()
    .from("profiles")
    .select("id, role_key")
    .eq("id", id)
    .maybeSingle();
  if (!target) return { ok: false, error: NO_ROWS_ERROR };
  if (me.role_key !== "super_admin" && !canDeleteEmployee(me, target))
    return { ok: false, error: "You don't have permission to do that." };
  if (active) {
    // Never activate a public self-signup nobody invited and whose email
    // was never verified — that's exactly the account 012 locks out.
    const { data: u } = await createAdminClient().auth.admin.getUserById(id);
    if (u?.user && !u.user.invited_at && !u.user.email_confirmed_at)
      return {
        ok: false,
        error: "This is an unverified self-signup nobody invited — delete it in Supabase instead of activating it.",
      };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ active })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data || data.length === 0) return { ok: false, error: NO_ROWS_ERROR };
  revalidatePath("/settings");

  // RLS already authorised the change above. Ban/unban at the auth layer so a
  // deactivated user's refresh tokens stop working too (middleware blocks
  // their next request either way).
  const { error: banError } = await createAdminClient().auth.admin.updateUserById(
    id,
    { ban_duration: active ? "none" : BAN_FOREVER },
  );
  if (banError)
    return {
      ok: false,
      error: active
        ? "Reactivated, but the sign-in unlock failed — try again."
        : "Deactivated, but revoking their sessions failed — they are still blocked on their next page load.",
    };
  return { ok: true };
}

// ============================================================
// Employee access — invite + one-time access links (service role).
// Every function re-checks the caller's role BEFORE touching the admin
// client, because the service-role key bypasses RLS and the role guard.
// ============================================================

const BAN_FOREVER = "876000h"; // ~100 years
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Roles a caller may hand out. Mirrors the DB guard: only super_admin sets non-sales roles. */
function grantableRoles(caller: Role): Role[] {
  if (caller === "super_admin") return ["admin", "sales", "ops", "hr"];
  if (caller === "admin") return ["sales"];
  return [];
}

export type AccessLinkResult =
  | { ok: true; link: string; kind: "invite" | "recovery"; email: string; name: string }
  | { ok: false; error: string };

function accessLink(base: string, hashedToken: string, kind: "invite" | "recovery") {
  const q = new URLSearchParams({
    token_hash: hashedToken,
    type: kind,
    next: "/login/set-password",
  });
  return `${base}/auth/confirm?${q.toString()}`;
}

async function audit(
  actorId: string,
  action: string,
  entityId: string,
  detail: Record<string, unknown>,
  entityTable = "profiles",
) {
  await createAdminClient().from("audit_log").insert({
    actor_profile_id: actorId,
    action,
    entity_table: entityTable,
    entity_id: entityId,
    detail,
  });
}

export async function inviteEmployee(input: {
  name: string;
  email: string;
  role: Role;
}): Promise<AccessLinkResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  const me = guard.session.profile;

  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name || name.length > 100)
    return { ok: false, error: "Enter the employee's name." };
  if (!EMAIL_RE.test(email) || email.length > 254)
    return { ok: false, error: "Enter a valid email address." };
  if (!grantableRoles(me.role_key).includes(input.role))
    return {
      ok: false,
      error:
        me.role_key === "admin"
          ? "Admins can invite Sales staff only — ask the Super Admin for other roles."
          : "That role can't be assigned by invite.",
    };

  const admin = createAdminClient();

  // Existing account for this email? (every auth user has a profile row)
  const { data: existing } = await admin
    .from("profiles")
    .select("id, active")
    .ilike("email", email)
    .maybeSingle();
  if (existing) {
    const { data: u } = await admin.auth.admin.getUserById(existing.id);
    if (u?.user && !u.user.invited_at && !u.user.email_confirmed_at)
      return {
        ok: false,
        error:
          "An unverified self-signup already exists for this email. Delete it in Supabase → Authentication → Users, then invite again.",
      };
    return {
      ok: false,
      error: existing.active
        ? "That email already has an active account."
        : "That email already has an account — reactivate it from the list instead.",
    };
  }

  const { data, error } = await admin.auth.admin.generateLink({
    type: "invite",
    email,
    options: { data: { name } },
  });
  if (error || !data?.user || !data.properties?.hashed_token)
    return { ok: false, error: "Couldn't create the invite — try again." };

  // handle_new_user() made an inactive 'sales' profile; set the real role +
  // activate. Service-role context is trusted by guard_profile_role_change.
  const { error: upErr } = await admin
    .from("profiles")
    .update({ name, role_key: input.role, active: true })
    .eq("id", data.user.id);
  if (upErr) {
    // profiles.id → auth.users is ON DELETE RESTRICT: drop the profile first.
    await admin.from("profiles").delete().eq("id", data.user.id);
    await admin.auth.admin.deleteUser(data.user.id);
    return { ok: false, error: "Couldn't set up the employee profile — nothing was created." };
  }

  await audit(me.id, "profile.invite", data.user.id, { email, role: input.role });
  revalidatePath("/settings");
  return {
    ok: true,
    kind: "invite",
    email,
    name,
    link: accessLink(await siteUrl(), data.properties.hashed_token, "invite"),
  };
}

/**
 * New one-time link for an existing employee: a fresh invite link if they
 * never accepted, otherwise a password-reset link. Admins may only do this
 * for sales/ops/hr — never for another admin or the super admin.
 */
export async function issueAccessLink(profileId: string): Promise<AccessLinkResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  const me = guard.session.profile;
  if (profileId === me.id)
    return { ok: false, error: "Use “Forgot password?” on the sign-in page for your own account." };

  const admin = createAdminClient();
  const { data: target } = await admin
    .from("profiles")
    .select("id, name, email, role_key, active")
    .eq("id", profileId)
    .maybeSingle();
  if (!target) return { ok: false, error: NO_ROWS_ERROR };
  if (!target.active)
    return { ok: false, error: "Reactivate this employee before sending a link." };
  if (
    target.role_key === "super_admin" ||
    (me.role_key === "admin" && target.role_key === "admin")
  )
    return { ok: false, error: "You don't have permission to do that." };

  const { data: u } = await admin.auth.admin.getUserById(target.id);
  if (!u?.user?.email) return { ok: false, error: NO_ROWS_ERROR };
  // The login account's email, never profiles.email: the link must go to
  // whoever can actually sign in, and only the super admin may edit that.
  const email = u.user.email;
  const kind: "invite" | "recovery" = u.user.email_confirmed_at ? "recovery" : "invite";
  if (kind === "invite" && !u.user.invited_at)
    return {
      ok: false,
      error: "This is an unverified self-signup, not an invite — delete it in Supabase and invite again.",
    };

  const { data, error } = await admin.auth.admin.generateLink({
    type: kind,
    email,
  });
  if (error || !data?.properties?.hashed_token)
    return { ok: false, error: "Couldn't create the link — try again." };

  await audit(me.id, kind === "invite" ? "profile.reinvite" : "profile.recovery_link", target.id, {
    email,
  });
  return {
    ok: true,
    kind,
    email,
    name: target.name,
    link: accessLink(await siteUrl(), data.properties.hashed_token, kind),
  };
}

/**
 * Permanently delete an employee who has no records (e.g. a wrong-email
 * invite). Every FK to profiles is RESTRICT, so the DB itself refuses anyone
 * who owns or did anything — they get deactivated instead.
 */
export async function deleteEmployee(profileId: string): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin", "hr"]);
  if (!guard.ok) return guard;
  const me = guard.session.profile;

  const admin = createAdminClient();
  const { data: target } = await admin
    .from("profiles")
    .select("id, name, email, role_key")
    .eq("id", profileId)
    .maybeSingle();
  if (!target) return { ok: false, error: NO_ROWS_ERROR };
  if (!canDeleteEmployee(me, target))
    return {
      ok: false,
      error: target.id === me.id ? "You cannot delete yourself." : "You don't have permission to do that.",
    };

  // profiles.id → auth.users is ON DELETE RESTRICT: profile first, then login.
  const { error } = await admin.from("profiles").delete().eq("id", target.id);
  if (error)
    return {
      ok: false,
      error: error.message.includes("violates foreign key")
        ? `${target.name} has records in the CRM and can't be deleted — deactivate them instead.`
        : GENERIC_ERROR,
    };
  const { error: authErr } = await admin.auth.admin.deleteUser(target.id);

  await audit(me.id, "profile.delete", target.id, {
    email: target.email,
    name: target.name,
    role: target.role_key,
    ...(authErr ? { auth_delete_failed: true } : {}),
  });
  revalidatePath("/settings");
  if (authErr)
    return {
      ok: false,
      error: "Profile deleted, but removing their login failed — delete it in Supabase → Authentication → Users.",
    };
  return { ok: true };
}

// ---- Pre-trip task templates (047) ----------------------------------------

const APPLIES_TO = ["all", "domestic", "international"] as const;

/** Add (no id) or edit a template. Admins only (RLS 047). Existing trip
 *  checklists keep their copies; only new generates use the change. */
export async function saveTaskTemplate(_prev: ActionResult | null, f: FormData): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  const id = String(f.get("id") ?? "");
  const title = String(f.get("title") ?? "").trim();
  const appliesTo = String(f.get("applies_to") ?? "all");
  const days = Number(f.get("days_before"));
  if (!title) return { ok: false, error: "Give the task a title." };
  if (!APPLIES_TO.includes(appliesTo as (typeof APPLIES_TO)[number])) return { ok: false, error: GENERIC_ERROR };
  if (!Number.isInteger(days) || days < 0 || days > 365) return { ok: false, error: "Days before departure: 0–365." };
  const row = { title: title.slice(0, 160), applies_to: appliesTo, days_before: days };

  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("task_templates").update(row).eq("id", id).select("id")
    : await supabase.from("task_templates").insert(row).select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length) return { ok: false, error: NO_ROWS_ERROR };
  revalidatePath("/settings");
  return { ok: true };
}

export async function setTaskTemplateActive(id: string, active: boolean): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  const supabase = await createClient();
  const { data, error } = await supabase.from("task_templates").update({ active }).eq("id", id).select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length) return { ok: false, error: NO_ROWS_ERROR };
  revalidatePath("/settings");
  return { ok: true };
}

// ---- DPDP data-subject requests (050) — admins --------------------------

const DSR_KINDS = ["access", "correction", "erasure", "withdraw_consent", "grievance"];
const DSR_STATUSES = ["open", "in_progress", "done", "rejected"];

export async function addDsrRequest(_prev: ActionResult | null, f: FormData): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  const name = String(f.get("requester_name") ?? "").trim();
  const contact = String(f.get("contact") ?? "").trim();
  const kind = String(f.get("kind") ?? "");
  const received = String(f.get("received_on") ?? "").trim();
  if (!name || contact.length < 3) return { ok: false, error: "Who asked, and how do we reach them?" };
  if (!DSR_KINDS.includes(kind)) return { ok: false, error: "Pick the type of request." };
  if (received && !/^\d{4}-\d{2}-\d{2}$/.test(received)) return { ok: false, error: "Check the date received." };
  const supabase = await createClient();
  const { error } = await supabase.from("dsr_requests").insert({
    requester_name: name.slice(0, 160),
    contact: contact.slice(0, 200),
    kind,
    details: String(f.get("details") ?? "").trim().slice(0, 2000) || null,
    ...(received ? { received_on: received } : {}),
  });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/settings");
  return { ok: true };
}

export async function updateDsrRequest(id: string, status: string, resolution: string): Promise<ActionResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  if (!DSR_STATUSES.includes(status)) return { ok: false, error: GENERIC_ERROR };
  if ((status === "done" || status === "rejected") && !resolution.trim())
    return { ok: false, error: "Note what was done (or why it was refused) before closing." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("dsr_requests")
    .update({ status, resolution: resolution.trim().slice(0, 2000) || null })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length) return { ok: false, error: NO_ROWS_ERROR };
  revalidatePath("/settings");
  return { ok: true };
}
