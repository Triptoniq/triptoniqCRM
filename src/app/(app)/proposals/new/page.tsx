import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  NewProposalForm,
  type EnquiryOption,
  type ScenarioOption,
} from "./NewProposalForm";

export const metadata: Metadata = { title: "New proposal — Travis" };
export const dynamic = "force-dynamic";

type EnquiryDb = {
  id: string;
  enquiry_no: string;
  name: string;
  destination_interest: string | null;
  status: string;
  member: { id: string; name: string } | null;
};

type ScenarioDb = {
  id: string;
  scenario_no: string;
  name: string;
  enquiry_id: string | null;
  per_pax_price: number | null;
  pax: number | null;
  total_price: number | null;
};

export default async function NewProposalPage({
  searchParams,
}: {
  searchParams: Promise<{ scenario?: string; enquiry?: string }>;
}) {
  const { scenario: scenarioParam, enquiry: enquiryParam } = await searchParams;
  const session = await getSessionProfile();
  const canWrite = ["super_admin", "admin", "sales", "ops"].includes(
    session?.profile.role_key ?? "",
  );
  if (!canWrite)
    return (
      <Card>
        <EmptyState title="No access">
          Only Sales and Admin roles can create proposals.
        </EmptyState>
      </Card>
    );

  const supabase = await createClient();
  const [{ data: enquiries }, { data: scenarios }] = await Promise.all([
    supabase
      .from("enquiries")
      .select(
        "id, enquiry_no, name, destination_interest, status, member:members!enquiries_member_id_fkey(id, name)",
      )
      .neq("status", "lost")
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("calc_scenarios")
      .select(
        "id, scenario_no, name, enquiry_id, per_pax_price, pax, total_price",
      )
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  const enquiryOptions: EnquiryOption[] = (
    (enquiries ?? []) as unknown as EnquiryDb[]
  ).map((e) => ({
    id: e.id,
    label: `${e.name} · ${e.enquiry_no}`, // name first: typing in the select jumps to it
    memberName: e.member?.name ?? null,
    destination: e.destination_interest,
  }));

  const scenarioOptions: ScenarioOption[] = (
    (scenarios ?? []) as unknown as ScenarioDb[]
  ).map((s) => ({
    id: s.id,
    enquiryId: s.enquiry_id,
    label: `${s.scenario_no} · ${s.name}`,
    perPax: s.per_pax_price,
    pax: s.pax,
    total: s.total_price,
  }));

  return (
    <>
      <div className="mb-1.5 text-tt-sm text-tt-muted">
        <Link
          href="/proposals"
          className="font-semibold !text-tt-muted no-underline hover:!text-tt-navy hover:underline"
        >
          ← Proposals
        </Link>{" "}
        / New
      </div>
      <div className="mb-[18px]">
        <h1 className="text-tt-h1 font-semibold">New proposal</h1>
        <p className="mt-[2px] text-tt-md text-tt-muted">
          Every proposal answers an enquiry. Pricing can be seeded from a saved
          calculator scenario and edited until the proposal is sent.
        </p>
      </div>
      <NewProposalForm
        enquiries={enquiryOptions}
        scenarios={scenarioOptions}
        // from the calculator's "Create proposal" link; unknown ids are ignored
        initialScenarioId={
          scenarioOptions.some((s) => s.id === scenarioParam)
            ? scenarioParam
            : undefined
        }
        // from the lead page's "Create proposal" button; the form ignores unknown ids
        initialEnquiryId={enquiryParam}
      />
    </>
  );
}
