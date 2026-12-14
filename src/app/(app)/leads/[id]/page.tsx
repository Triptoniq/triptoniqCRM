import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip, type Status } from "@/components/ui/StatusChip";
import {
  CALL_SLOT_LABEL,
  ENQUIRY_STATUS_LABEL,
  formatDate,
  formatPhone,
  SOURCE_CHIP,
  type CallSlot,
} from "../../customers/format";
import { STATUS_LABEL, type ProposalStatus } from "../../proposals/format";
import {
  formatPaise,
  PAYMENT_STATUS_LABEL,
  TYPE_CHIP,
  type BookingType,
  type PaymentStatus,
  todayIST,
} from "../../bookings/format";
import { AssignLead } from "./AssignLead";
import { InlineField } from "./InlineField";
import { LeadCategorySelect } from "./LeadCategory";
import type { LeadCategory, LeadDetailsInput } from "../actions";
import { LeadUpdates, type LeadUpdateRow } from "./LeadUpdates";
import { AddTaskForm, TaskBoard, type BoardTask } from "../../tasks/TaskBoard";

export const metadata: Metadata = { title: "Lead — Travis" };

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5";

type Enquiry = {
  id: string;
  enquiry_no: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: string;
  meta: Record<string, string> | null;
  destination_interest: string | null;
  budget: number | null;
  pax: number | null;
  travel_type: string | null;
  call_slot: CallSlot | null;
  status: keyof typeof ENQUIRY_STATUS_LABEL;
  lost_reason: string | null;
  category: LeadCategory | null;
  won_at: string | null;
  created_at: string;
  owner_profile_id: string | null;
  next_follow_up_on: string | null;
  last_update_on: string | null;
  member: { id: string; member_no: string; name: string } | null;
  owner: { name: string } | null;
};

function Facts({ rows, size = "text-tt-md" }: { rows: [string, React.ReactNode][]; size?: string }) {
  return (
    <dl className={`grid grid-cols-[140px_1fr] gap-x-3 gap-y-2.5 ${size}`}>
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-tt-muted">{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Lead record: details (editable), a dated log of what the customer said
 *  with follow-ups (055), proposals and bookings. RLS: sales see every lead
 *  (066) and edit their own. */
export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const supabase = await createClient();
  const [{ data, error }, { data: proposals }, { data: bookings }, session, { data: updates }, { data: staff }, { data: tasks }] =
    await Promise.all([
      supabase
        .from("enquiries")
        .select(
          "id, enquiry_no, name, phone, email, source, meta, destination_interest, budget, pax, travel_type, call_slot, status, lost_reason, category, won_at, created_at, owner_profile_id, next_follow_up_on, last_update_on, member:members!enquiries_member_id_fkey(id, member_no, name), owner:profiles!enquiries_owner_profile_id_fkey(name)",
        )
        .eq("id", id)
        .maybeSingle(),
      supabase
        .from("proposals")
        .select("id, proposal_no, title, status, total_price, created_at")
        .eq("enquiry_id", id)
        .order("created_at", { ascending: false }),
      supabase
        .from("bookings")
        .select(
          "id, booking_no, type, description, total_amount, payment_status, status",
        )
        .eq("enquiry_id", id)
        .order("created_at", { ascending: false }),
      getSessionProfile(),
      supabase
        .from("enquiry_updates")
        .select(
          "id, update_on, note, status_after, follow_up_on, created_by, created_at, author:profiles!enquiry_updates_created_by_fkey(name)",
        )
        .eq("enquiry_id", id)
        .order("update_on", { ascending: false })
        .order("created_at", { ascending: false }),
      // who a lead can be assigned to (056)
      supabase
        .from("profiles")
        .select("id, name")
        .eq("active", true)
        .in("role_key", ["super_admin", "admin", "sales", "ops"])
        .order("name"),
      // open tasks on this lead (065); RLS: sales see the ones given to them or that they made
      supabase
        .from("pre_trip_tasks")
        .select("id, title, due_date, assignee_id, trip_id, enquiry_id")
        .eq("enquiry_id", id)
        .eq("status", "open")
        .order("due_date", { nullsFirst: false }),
    ]);
  // a failed query (e.g. a migration not yet applied) must not look like a missing lead
  if (error)
    return (
      <Card>
        <EmptyState title="Could not load lead">{error.message}</EmptyState>
      </Card>
    );
  if (!data) notFound();
  const e = data as unknown as Enquiry;
  const canPropose =
    ["super_admin", "admin", "sales", "ops"].includes(
      session?.profile.role_key ?? "",
    ) && e.status !== "lost";
  const role = session?.profile.role_key ?? "";
  const meId = session?.profile.id ?? "";
  // mirrors enquiries_update RLS: admins and ops any lead, sales their own
  const canEdit =
    ["super_admin", "admin", "ops"].includes(role) ||
    (role === "sales" && e.owner_profile_id === meId);
  const today = todayIST();
  const followUpDue =
    !!e.next_follow_up_on &&
    e.next_follow_up_on <= today &&
    ["new", "contacted", "quoted"].includes(e.status);
  const src = SOURCE_CHIP[e.source] ?? SOURCE_CHIP.other!;
  // within_budget / travelling_with sit in Details, not Form answers
  const meta = Object.entries(e.meta ?? {}).filter(
    ([k, v]) => v && k !== "within_budget" && k !== "travelling_with" && k !== "call_slot",
  );

  const initial: LeadDetailsInput = {
    name: e.name,
    phone: e.phone ?? "",
    email: e.email ?? "",
    destination: e.destination_interest ?? "",
    budget: e.budget != null ? String(e.budget) : "",
    pax: e.pax != null ? String(e.pax) : "",
    travelType: e.travel_type ?? "",
    callSlot: e.call_slot ?? "",
  };
  // editable facts get a ✎ icon for the owner/admins; others read the value
  const edit = (field: keyof LeadDetailsInput, display: React.ReactNode, options?: [string, string][]) =>
    canEdit ? <InlineField id={e.id} field={field} initial={initial} display={display} options={options} /> : display;

  const left: [string, React.ReactNode][] = [
    ["Phone", edit("phone", formatPhone(e.phone))],
    ["Destination", edit("destination", e.destination_interest ?? "—")],
    ["Status", <StatusChip key="st" status={ENQUIRY_STATUS_LABEL[e.status]} />],
    [
      "Follow-up date",
      <span key="fu" className={followUpDue ? "font-semibold text-tt-red" : ""}>
        {e.next_follow_up_on ? formatDate(e.next_follow_up_on) : "—"}
      </span>,
    ],
    ["Last contacted", e.last_update_on ? formatDate(e.last_update_on) : "—"],
    ["Call time slot", edit("callSlot", e.call_slot ? CALL_SLOT_LABEL[e.call_slot] : "—", Object.entries(CALL_SLOT_LABEL))],
    ["Travel type", edit("travelType", e.travel_type ?? "—", [["FIT", "FIT (individual)"], ["GIT", "GIT (group)"]])],
    ["Category", canEdit ? <LeadCategorySelect key="cat" enquiryId={e.id} value={e.category} /> : e.category ? e.category[0].toUpperCase() + e.category.slice(1) : "—"],
    [
      "Owner",
      ["super_admin", "admin", "sales", "ops"].includes(role) ? (
        <AssignLead
          key="owner"
          enquiryId={e.id}
          ownerId={e.owner_profile_id}
          ownerName={e.owner?.name ?? null}
          meId={meId}
          staff={["super_admin", "admin", "ops"].includes(role) ? (staff ?? []) : null}
        />
      ) : (
        e.owner?.name ?? "Unassigned"
      ),
    ],
  ];
  if (e.status === "won") left.push(["Won on", formatDate(e.won_at)]);
  if (e.status === "lost") left.push(["Lost reason", e.lost_reason ?? "—"]);

  const right: [string, React.ReactNode][] = [
    ["Budget", edit("budget", e.budget != null ? formatPaise(Number(e.budget)) : "—")],
    ["Within budget", e.meta?.within_budget || "—"],
    ["Travellers", edit("pax", e.pax ?? "—")],
    ["Travelling with", e.meta?.travelling_with || "—"],
    ["Email", edit("email", e.email ?? "—")],
    [
      "Created",
      new Date(e.created_at).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    ],
    [
      "Customer",
      e.member ? (
        <Link
          href={`/customers/${e.member.id}`}
          className="font-semibold text-tt-navy hover:underline"
        >
          {e.member.name} · {e.member.member_no}
        </Link>
      ) : (
        "Not linked yet"
      ),
    ],
  ];

  return (
    <>
      <div className="mb-1.5 text-tt-sm text-tt-muted">
        <Link
          href="/leads"
          className="font-semibold !text-tt-muted no-underline hover:!text-tt-navy hover:underline"
        >
          ← Leads
        </Link>{" "}
        / {e.enquiry_no}
      </div>
      <div className="mb-[18px] flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-tt-h1 font-semibold">{edit("name", e.name)}</h1>
          <div className="mt-1 flex items-center gap-2 text-tt-sm text-tt-muted">
            <span className="font-mono">{e.enquiry_no}</span>
            <StatusChip status={ENQUIRY_STATUS_LABEL[e.status]} />
            <StatusChip variant={src.variant}>{src.label}</StatusChip>
          </div>
        </div>
        <div className="flex gap-2">
          {canPropose && (
            <Link
              href={`/proposals/new?enquiry=${e.id}`}
              className="rounded-tt-sm bg-tt-gold px-4 py-[9px] text-tt-md font-semibold text-tt-navy hover:brightness-95"
            >
              Create proposal
            </Link>
          )}
        </div>
      </div>

      <Card title="Details" className="mb-4">
        <Facts rows={left} size="text-[15px]" />
        {/* native disclosure: the trip facts stay hidden until asked for */}
        <details className="group mt-4">
          <summary className="inline-block cursor-pointer list-none rounded-tt-sm border border-tt-line bg-white px-4 py-[9px] font-ui text-tt-md font-semibold text-tt-navy hover:brightness-108 [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">More trip details</span>
            <span className="hidden group-open:inline">Hide trip details</span>
          </summary>
          <div className="mt-4 border-t border-tt-line-soft pt-4">
          <Facts rows={right} />
          {meta.length > 0 && (
            <details className="mt-4 border-t border-tt-line-soft pt-3">
              <summary className="cursor-pointer text-tt-sm font-semibold text-tt-muted hover:text-tt-navy">
                Form answers ({meta.length})
              </summary>
              <dl className="mt-3 grid grid-cols-[140px_1fr] gap-x-3 gap-y-2 text-tt-md">
                {meta.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-tt-muted">{k.replace(/_/g, " ")}</dt>
                    <dd className="break-words">{v}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          </div>
        </details>
      </Card>

      <Card title="Updates" className="mb-4">
        <LeadUpdates
          enquiryId={e.id}
          status={e.status}
          updates={(updates ?? []) as unknown as LeadUpdateRow[]}
          today={today}
          canWrite={canEdit}
          meId={meId}
          isAdmin={["super_admin", "admin"].includes(role)}
        />
      </Card>

      {["super_admin", "admin", "sales", "ops"].includes(role) && (
        <Card title="Tasks" className="mb-4">
          <AddTaskForm staff={staff ?? []} meId={meId} enquiryId={e.id} />
          {tasks && tasks.length > 0 && (
            <TaskBoard
              tasks={tasks.map((t): BoardTask => ({ ...t, trip: null, lead: { name: e.name } }))}
              names={Object.fromEntries((staff ?? []).map((s) => [s.id, s.name]))}
              staff={staff ?? []}
              today={today}
            />
          )}
        </Card>
      )}

      <Card title="Proposals" className="mb-4">
        {!proposals?.length ? (
          <p className="text-tt-md text-tt-muted">
            No proposals for this lead yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-tt-md">
              <thead>
                <tr>
                  <th className={TH}>PROPOSAL</th>
                  <th className={TH}>TITLE</th>
                  <th className={`${TH} text-right`}>TOTAL</th>
                  <th className={TH}>CREATED</th>
                  <th className={TH}>STATUS</th>
                </tr>
              </thead>
              <tbody>
                {proposals.map((p) => (
                  <tr key={p.id}>
                    <td className={`${TD} font-mono text-tt-sm`}>
                      <Link
                        href={`/proposals/${p.id}`}
                        className="text-tt-navy hover:underline"
                      >
                        {p.proposal_no}
                      </Link>
                    </td>
                    <td className={TD}>{p.title}</td>
                    <td className={`${TD} text-right font-mono text-tt-sm`}>
                      {p.total_price != null
                        ? formatPaise(Number(p.total_price))
                        : "—"}
                    </td>
                    <td className={`${TD} text-tt-muted`}>
                      {formatDate(p.created_at)}
                    </td>
                    <td className={TD}>
                      <StatusChip
                        status={
                          STATUS_LABEL[p.status as ProposalStatus] as Status
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Bookings">
        {!bookings?.length ? (
          <p className="text-tt-md text-tt-muted">
            No bookings for this lead yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-tt-md">
              <thead>
                <tr>
                  <th className={TH}>BOOKING</th>
                  <th className={TH}>TYPE</th>
                  <th className={TH}>DESCRIPTION</th>
                  <th className={`${TH} text-right`}>TOTAL</th>
                  <th className={TH}>PAYMENT</th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => {
                  const t = TYPE_CHIP[b.type as BookingType];
                  return (
                    <tr key={b.id}>
                      <td className={`${TD} font-mono text-tt-sm`}>
                        <Link
                          href={`/bookings/${b.id}`}
                          className="text-tt-navy hover:underline"
                        >
                          {b.booking_no}
                        </Link>
                      </td>
                      <td className={TD}>
                        {t && (
                          <StatusChip variant={t.variant}>{t.label}</StatusChip>
                        )}
                      </td>
                      <td className={TD}>
                        {b.description}
                        {b.status === "cancelled" && (
                          <span className="ml-1 text-tt-red">(cancelled)</span>
                        )}
                      </td>
                      <td className={`${TD} text-right font-mono text-tt-sm`}>
                        {formatPaise(Number(b.total_amount))}
                      </td>
                      <td className={TD}>
                        <StatusChip
                          status={
                            PAYMENT_STATUS_LABEL[
                              b.payment_status as PaymentStatus
                            ] as Status
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
