import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { logRead } from "@/lib/audit";
import { StatusChip } from "@/components/ui/StatusChip";
import { formatDate, formatPhone, formatState, initials } from "../format";
import { DetailTabs, type Enquiry, type Member } from "./DetailTabs";
import { ConsentWithdraw } from "./ConsentWithdraw";

export const metadata: Metadata = { title: "Customer — Travis" };

export default async function CustomerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const supabase = await createClient();
  const { data: member } = await supabase
    .from("members")
    .select(
      "id, member_no, name, phone, email, billing_address, state_code, gstin, notes, created_at",
    )
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!member) notFound();
  const session = await getSessionProfile();
  const isAdmin = ["super_admin", "admin"].includes(session?.profile.role_key ?? "");
  logRead(supabase, session?.profile.id, "members", id);
  const { data: consent } = await supabase
    .from("consent_records")
    .select("granted, created_at")
    .eq("member_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: enquiries } = await supabase
    .from("enquiries")
    .select(
      "id, enquiry_no, destination_interest, source, pax, budget, status, created_at",
    )
    .eq("member_id", id)
    .order("created_at", { ascending: false });

  const enqList: Enquiry[] = enquiries ?? [];
  const firstEnquiry = enqList[enqList.length - 1];
  const metaParts = [
    formatPhone(member.phone),
    member.email,
    member.state_code ? formatState(member.state_code) : null,
  ].filter(Boolean);

  return (
    <>
      <div className="mb-2.5 text-[12.5px] text-tt-muted">
        <Link href="/customers" className="font-semibold text-tt-muted no-underline hover:text-tt-navy">
          ← Customers
        </Link>{" "}
        / {member.name}
      </div>

      <div className="mb-4 flex items-start gap-4">
        <div className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full bg-tt-gold-soft font-display text-[20px] font-bold text-tt-gold-ink">
          {initials(member.name)}
        </div>
        <div>
          <h1 className="text-tt-h1 font-semibold">{member.name}</h1>
          <div className="mt-[3px] text-tt-md text-tt-muted">
            <b className="font-semibold text-tt-ink">{member.member_no}</b> ·{" "}
            {metaParts.join(" · ")}
          </div>
          <div className="mt-2 flex gap-1.5">
            {firstEnquiry && (
              <StatusChip variant="gold">
                From {firstEnquiry.enquiry_no}
              </StatusChip>
            )}
            <StatusChip variant={member.billing_address && member.state_code ? "green" : "amber"}>
              {member.billing_address && member.state_code
                ? "Billing complete"
                : "Billing incomplete"}
            </StatusChip>
            {consent && (
              <StatusChip variant={consent.granted ? "green" : "red"}>
                {consent.granted ? "Consent given" : "Consent withdrawn"} {formatDate(consent.created_at)}
              </StatusChip>
            )}
          </div>
          {isAdmin && consent?.granted && <ConsentWithdraw memberId={member.id} />}
        </div>
        <div className="flex-1" />
        <div className="flex shrink-0 gap-2">
          <a
            href={`https://wa.me/${member.phone.replace(/\D/g, "")}`}
            target="_blank"
            rel="noreferrer"
            className="rounded-tt-sm border border-tt-line bg-white px-4 py-[9px] font-ui text-tt-md font-semibold text-tt-navy no-underline hover:brightness-108"
          >
            Send WhatsApp
          </a>
          <button
            className="cursor-not-allowed rounded-tt-sm bg-tt-gold px-4 py-[9px] font-ui text-tt-md font-semibold text-tt-navy opacity-50"
            disabled
            title="Proposals arrive later this sprint"
          >
            + New proposal
          </button>
        </div>
      </div>

      <DetailTabs member={member as Member} enquiries={enqList} />
    </>
  );
}
