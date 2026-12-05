import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { fyOf } from "@/lib/tax";
import { todayIST } from "../bookings/format";
import { memberStats } from "../customers/format";
import {
  SettingsView,
  type ProfileRow,
  type RoutingRuleRow,
  type DocSequenceRow,
  type SequenceRow,
  type TaxRuleRow,
  type Compliance,
} from "./SettingsView";
import type { TaskTemplateRow } from "./TaskTemplatesCard";
import type { DsrRow } from "./ComplianceCards";

export const metadata: Metadata = { title: "Settings — Travis" };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const [session, params] = await Promise.all([
    getSessionProfile(),
    searchParams,
  ]);
  if (!session) return null; // layout already redirects to /login
  const role = session.profile.role_key;
  const canAdmin = role === "super_admin" || role === "admin";

  const fy = fyOf(new Date());

  const supabase = await createClient();
  const [profilesRes, rulesRes, seqRes, taxRes, docSeqRes, templatesRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, name, email, role_key, active, created_at")
      .order("name"),
    canAdmin
      ? supabase
          .from("routing_rules")
          .select(
            "id, destination_pattern, assignee_profile_id, priority, active, last_assigned_at",
          )
          .order("priority")
          .order("created_at")
      : Promise.resolve({ data: [] }),
    role === "super_admin"
      ? supabase
          .from("id_sequences")
          .select("kind, prefix, current_value, seeded_at")
      : Promise.resolve({ data: [] }),
    supabase
      .from("tax_rules")
      .select(
        "id, rule_key, rate_percent, threshold_min, threshold_max, tcs_base, fy, notes",
      )
      .order("rule_key")
      .order("fy"),
    role === "super_admin"
      ? supabase
          .from("doc_sequences")
          .select("doc_type, fy, last_value, seeded_at")
          .lte("fy", fy) // earlier FYs tell the card a new FY auto-opens (021)
      : Promise.resolve({ data: [] }),
    supabase
      .from("task_templates")
      .select("id, title, applies_to, days_before, active"),
  ]);

  // Invite status lives in auth.users (not exposed to RLS) — read it with the
  // service role, only for SA/admin, and only as a boolean per profile.
  let pendingIds = new Set<string>();
  if (canAdmin) {
    const { data } = await createAdminClient().auth.admin.listUsers({ perPage: 1000 });
    pendingIds = new Set(
      (data?.users ?? [])
        .filter((u) => u.invited_at && !u.last_sign_in_at)
        .map((u) => u.id),
    );
  }
  // DPDP (050): consent, data requests and audit — admins only.
  let compliance: Compliance | null = null;
  if (canAdmin) {
    const today = todayIST();
    const [consentRes, allConsentRes, openDsrRes, closedDsrRes, auditRes] = await Promise.all([
      supabase
        .from("consent_records")
        .select("member_id, granted, created_at, policy_version, member:members(name)")
        .order("created_at", { ascending: false })
        .limit(10),
      // ponytail: every consent row, to count customers by their latest state; a count view when this grows
      supabase.from("consent_records").select("member_id, granted, created_at"),
      // every open request (soonest due first), then the latest closed ones
      supabase
        .from("dsr_requests")
        .select("id, requester_name, contact, kind, details, received_on, due_on, status, resolution")
        .in("status", ["open", "in_progress"])
        .order("due_on"),
      supabase
        .from("dsr_requests")
        .select("id, requester_name, contact, kind, details, received_on, due_on, status, resolution")
        .in("status", ["done", "rejected"])
        .order("closed_at", { ascending: false })
        .limit(20),
      supabase
        .from("audit_log")
        .select("id, action, entity_table, entity_id, created_at, actor_profile_id")
        .order("created_at", { ascending: false })
        .limit(50),
    ]);
    const names = Object.fromEntries(((profilesRes.data ?? []) as ProfileRow[]).map((p) => [p.id, p.name]));
    compliance = {
      today,
      ...(() => {
        const latest = [...memberStats([], allConsentRes.data ?? []).values()].map((m) => m.consent);
        return { granted: latest.filter((c) => c?.granted).length, withdrawn: latest.filter((c) => c && !c.granted).length };
      })(),
      consents: (consentRes.data ?? []).map((c) => ({
        member_id: c.member_id,
        member_name: (c.member as unknown as { name: string } | null)?.name ?? "Customer",
        granted: c.granted,
        created_at: c.created_at,
        policy_version: c.policy_version,
      })),
      dsr: [...(openDsrRes.data ?? []), ...(closedDsrRes.data ?? [])] as DsrRow[],
      audit: (auditRes.data ?? []).map((a) => ({
        id: a.id,
        actor: a.actor_profile_id ? (names[a.actor_profile_id] ?? "Staff") : "System",
        action: a.action,
        entity_table: a.entity_table,
        entity_id: a.entity_id,
        created_at: a.created_at,
      })),
    };
  }

  const profiles = ((profilesRes.data ?? []) as ProfileRow[]).map((p) => ({
    ...p,
    pending_invite: pendingIds.has(p.id),
  }));

  return (
    <SettingsView
      role={role}
      meId={session.profile.id}
      profiles={profiles}
      rules={(rulesRes.data ?? []) as RoutingRuleRow[]}
      sequences={(seqRes.data ?? []) as SequenceRow[]}
      taxRules={(taxRes.data ?? []) as TaxRuleRow[]}
      fy={fy}
      docSequences={(docSeqRes.data ?? []) as DocSequenceRow[]}
      taskTemplates={(templatesRes.data ?? []) as TaskTemplateRow[]}
      compliance={compliance}
      initialTab={params.tab}
    />
  );
}
