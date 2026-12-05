"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { StatusChip, type Status } from "@/components/ui/StatusChip";
import { LinkModal } from "./LinkModal";
import { issueLinks, type IssueLinksResult } from "./actions";
import {
  displayStatus,
  formatDate,
  formatMoney,
  STATUS_LABEL,
  type ProposalStatus,
} from "./format";

export type ProposalRow = {
  id: string;
  proposal_no: string;
  title: string;
  destination: string | null;
  status: ProposalStatus;
  per_pax_price: number | null;
  pax: number | null;
  total_price: number | null;
  sent_at: string | null;
  valid_until: string | null;
  decline_reason: string | null;
  member_name: string | null;
  enquiry_no: string | null;
  owner_name: string | null;
  booking_no: string | null;
  view_count: number;
};

const FILTERS: ("all" | ProposalStatus)[] = [
  "all",
  "draft",
  "sent",
  "viewed",
  "accepted",
  "declined",
  "expired",
];

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5";

function chipFor(row: ProposalRow) {
  const st = displayStatus(row.status, row.valid_until);
  if (st === "viewed" && row.view_count >= 2)
    return <StatusChip variant="gold">Viewed {row.view_count}×</StatusChip>;
  if (st === "expired")
    return (
      <span className="opacity-70">
        <StatusChip status="Expired" />
      </span>
    );
  return <StatusChip status={STATUS_LABEL[st] as Status} />;
}

export function ProposalsTable({
  rows,
  canWrite,
  page,
  pageCount,
  total,
}: {
  rows: ProposalRow[];
  canWrite: boolean;
  page: number;
  pageCount: number;
  total: number;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<"all" | ProposalStatus>("all");
  const [q, setQ] = useState("");
  const [modal, setModal] = useState<Extract<IssueLinksResult, { ok: true }> | null>(null);
  const [resendError, setResendError] = useState("");
  const [busyId, setBusyId] = useState("");

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length };
    for (const r of rows) {
      const st = displayStatus(r.status, r.valid_until);
      c[st] = (c[st] ?? 0) + 1;
    }
    return c;
  }, [rows]);

  const shown = rows.filter((r) => {
    const st = displayStatus(r.status, r.valid_until);
    if (filter !== "all" && st !== filter) return false;
    if (!q) return true;
    const hay =
      `${r.proposal_no} ${r.member_name ?? ""} ${r.title} ${r.destination ?? ""} ${r.enquiry_no ?? ""}`.toLowerCase();
    return hay.includes(q.toLowerCase());
  });

  const resend = async (id: string) => {
    setBusyId(id);
    setResendError("");
    const res = await issueLinks(id);
    setBusyId("");
    if (res.ok) setModal(res);
    else setResendError(res.error);
  };

  const action = (r: ProposalRow) => {
    const st = displayStatus(r.status, r.valid_until);
    if (st === "accepted" && r.booking_no)
      return (
        <span className="text-tt-sm font-semibold text-[#157347]">
          Booking {r.booking_no}
        </span>
      );
    if (st === "declined")
      return (
        <span className="text-tt-sm text-tt-muted">
          {r.decline_reason ? `“${r.decline_reason}”` : "—"}
        </span>
      );
    if ((st === "sent" || st === "viewed") && canWrite)
      return (
        <button
          className="cursor-pointer rounded-tt-sm border border-tt-line bg-white px-2.5 py-[5px] font-ui text-tt-sm font-semibold text-tt-navy hover:brightness-108 disabled:opacity-50"
          disabled={busyId === r.id}
          onClick={(e) => {
            e.stopPropagation();
            void resend(r.id);
          }}
        >
          {busyId === r.id ? "Minting…" : "Resend link"}
        </button>
      );
    if (st === "draft" && canWrite)
      return (
        <Link
          href={`/proposals/${r.id}`}
          onClick={(e) => e.stopPropagation()}
          className="rounded-tt-sm bg-tt-navy px-2.5 py-[5px] font-ui text-tt-sm font-semibold !text-white no-underline hover:brightness-108"
        >
          Send to customer
        </Link>
      );
    return <span className="text-tt-muted">—</span>;
  };

  return (
    <>
      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`cursor-pointer rounded-tt-pill border px-[13px] py-[5px] font-ui text-tt-sm font-semibold ${
              filter === f
                ? "border-tt-navy bg-tt-navy text-white"
                : "border-tt-line bg-white text-tt-muted hover:border-tt-gold hover:text-tt-navy"
            }`}
          >
            {f === "all" ? "All" : STATUS_LABEL[f]}
            <span className="ml-1 font-medium opacity-65">{counts[f] ?? 0}</span>
          </button>
        ))}
        <input data-guard-ignore
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter by customer or trip…"
          aria-label="Filter proposals"
          className="ml-auto w-[240px] rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none"
        />
      </div>

      {resendError && (
        <div className="mb-2 text-tt-caption font-semibold text-tt-red">
          {resendError}
        </div>
      )}

      <div className="rounded-tt border border-tt-line bg-tt-card px-4 pt-1.5 pb-3.5">
        <div className="overflow-x-auto">
        <table className="w-full border-collapse text-tt-md">
          <thead>
            <tr>
              <th className={TH}>#</th>
              <th className={TH}>CUSTOMER</th>
              <th className={TH}>TRIP</th>
              <th className={`${TH} text-right`}>PER PAX</th>
              <th className={`${TH} text-right`}>TOTAL</th>
              <th className={TH}>STATUS</th>
              <th className={TH}>SENT</th>
              <th className={TH}>VALID UNTIL</th>
              <th className={TH}>ACTION</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-2.5 py-4 text-center text-tt-muted">
                  No proposals match.
                </td>
              </tr>
            ) : (
              shown.map((r) => (
                <tr
                  key={r.id}
                  tabIndex={0}
                  aria-label={`Open ${r.proposal_no}`}
                  onClick={() => router.push(`/proposals/${r.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && e.target === e.currentTarget)
                      router.push(`/proposals/${r.id}`);
                  }}
                  className="cursor-pointer hover:bg-[#FCFAF4] focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-tt-gold"
                >
                  <td className={`${TD} text-tt-muted`}>{r.proposal_no}</td>
                  <td className={TD}>
                    <b className="text-tt-navy">{r.member_name ?? "No member"}</b>
                    <span className="mt-px block text-[11.5px] font-normal text-tt-muted">
                      {r.enquiry_no ? `Lead ${r.enquiry_no}` : ""}
                      {r.owner_name ? ` · ${r.owner_name}` : ""}
                    </span>
                  </td>
                  <td className={TD}>
                    {r.title}
                    <span className="mt-px block text-[11.5px] text-tt-muted">
                      {[r.pax ? `${r.pax} pax` : null, r.destination]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </span>
                  </td>
                  <td className={`${TD} text-right font-mono text-tt-sm`}>
                    {formatMoney(r.per_pax_price)}
                  </td>
                  <td className={`${TD} text-right font-mono text-tt-sm`}>
                    {formatMoney(r.total_price)}
                  </td>
                  <td className={TD}>{chipFor(r)}</td>
                  <td className={TD}>
                    {r.sent_at ? (
                      formatDate(r.sent_at)
                    ) : (
                      <span className="text-tt-muted">—</span>
                    )}
                  </td>
                  <td className={TD}>
                    {r.valid_until ? (
                      formatDate(r.valid_until)
                    ) : (
                      <span className="text-tt-muted">—</span>
                    )}
                  </td>
                  <td className={TD} onClick={(e) => e.stopPropagation()}>
                    {action(r)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3 text-tt-sm text-tt-muted">
          <span>
            Showing {shown.length} of {rows.length} on this page · {total}{" "}
            proposal{total === 1 ? "" : "s"} total
          </span>
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span>50 / page</span>
            {[
              { label: "‹ Prev", to: page - 1, on: page > 1 },
              { label: "Next ›", to: page + 1, on: page < pageCount },
            ].map(({ label, to, on }, i) => {
              const cls = "rounded-md border px-[9px] py-[3px]";
              return (
                <span key={label} className="contents">
                  {i === 1 && (
                    <span>
                      {page} of {pageCount}
                    </span>
                  )}
                  {on ? (
                    <a
                      href={to > 1 ? `/proposals?page=${to}` : "/proposals"}
                      className={`${cls} border-tt-line bg-white hover:border-tt-navy hover:text-tt-navy`}
                    >
                      {label}
                    </a>
                  ) : (
                    <span className={`${cls} border-tt-line-soft opacity-50`}>
                      {label}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      {modal && (
        <LinkModal
          path={modal.path}
          proposalNo={modal.proposalNo}
          expiresAt={modal.expiresAt}
          memberPhone={modal.memberPhone}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}
