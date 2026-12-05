import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Builder, type BuilderProposal, type BuilderItem, type MemberOption } from "./Builder";
import { SentView, type SentProposal } from "./SentView";
import type { ProposalStatus } from "../format";

export const metadata: Metadata = { title: "Proposal — Travis" };
export const dynamic = "force-dynamic";

type DbProposal = {
  id: string;
  proposal_no: string;
  title: string;
  destination: string | null;
  status: ProposalStatus;
  per_pax_price: number | null;
  pax: number | null;
  total_price: number | null;
  valid_until: string | null;
  sent_at: string | null;
  decided_at: string | null;
  decline_reason: string | null;
  member_id: string | null;
  member: { name: string; phone: string | null } | null;
  enquiry: { enquiry_no: string; name: string } | null;
  scenario: { scenario_no: string } | null;
  booking: { booking_no: string } | null;
};

export default async function ProposalPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const session = await getSessionProfile();
  const canWrite = ["super_admin", "admin", "sales", "ops"].includes(
    session?.profile.role_key ?? "",
  );

  const [{ data: prop }, { data: items }, { data: tokens }] = await Promise.all([
    supabase
      .from("proposals")
      .select(
        "id, proposal_no, title, destination, status, per_pax_price, pax, total_price, valid_until, sent_at, decided_at, decline_reason, member_id, member:members!proposals_member_id_fkey(name, phone), enquiry:enquiries!proposals_enquiry_id_fkey(enquiry_no, name), scenario:calc_scenarios!proposals_calc_scenario_id_fkey(scenario_no), booking:bookings!proposals_booking_id_fkey(booking_no)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("proposal_items")
      .select("id, position, description, quantity, unit_price, amount")
      .eq("proposal_id", id)
      .order("position"),
    supabase
      .from("proposal_tokens")
      .select("view_count, expires_at")
      .eq("proposal_id", id)
      .eq("kind", "view"),
  ]);

  const p = prop as unknown as DbProposal | null;
  if (!p)
    return (
      <Card>
        <EmptyState title="Proposal not found">
          It may have been deleted, or it belongs to another salesperson.
        </EmptyState>
      </Card>
    );

  const itemRows: BuilderItem[] = (items ?? []).map((it) => ({
    description: it.description,
    quantity: Number(it.quantity),
    unitPrice: it.unit_price === null ? null : Number(it.unit_price),
  }));

  if (p.status === "draft" && canWrite) {
    let members: MemberOption[] = [];
    if (!p.member_id) {
      const { data } = await supabase
        .from("members")
        .select("id, member_no, name")
        .is("deleted_at", null)
        .order("name")
        .limit(200);
      members = (data ?? []) as MemberOption[];
    }
    const proposal: BuilderProposal = {
      id: p.id,
      proposal_no: p.proposal_no,
      title: p.title,
      destination: p.destination,
      valid_until: p.valid_until,
      per_pax_price: p.per_pax_price === null ? null : Number(p.per_pax_price),
      pax: p.pax,
      member_id: p.member_id,
      member_name: p.member?.name ?? null,
      enquiry_no: p.enquiry?.enquiry_no ?? null,
      enquiry_name: p.enquiry?.name ?? null,
      scenario_no: p.scenario?.scenario_no ?? null,
    };
    return <Builder proposal={proposal} initialItems={itemRows} members={members} />;
  }

  const viewCount = (tokens ?? []).reduce((s, t) => s + t.view_count, 0);
  const sent: SentProposal = {
    id: p.id,
    proposal_no: p.proposal_no,
    title: p.title,
    destination: p.destination,
    status: p.status,
    per_pax_price: p.per_pax_price === null ? null : Number(p.per_pax_price),
    pax: p.pax,
    total_price: p.total_price === null ? null : Number(p.total_price),
    valid_until: p.valid_until,
    sent_at: p.sent_at,
    decided_at: p.decided_at,
    decline_reason: p.decline_reason,
    member_name: p.member?.name ?? null,
    enquiry_no: p.enquiry?.enquiry_no ?? null,
    scenario_no: p.scenario?.scenario_no ?? null,
    booking_no: p.booking?.booking_no ?? null,
    view_count: viewCount,
  };
  return <SentView proposal={sent} items={itemRows} canWrite={canWrite} />;
}
