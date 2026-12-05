"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusChip, type Status } from "@/components/ui/StatusChip";
import {
  formatDate,
  formatMoney,
  PAYMENT_STATUS_LABEL,
  TYPE_CHIP,
  type BookingType,
  type PaymentStatus,
} from "./format";

export type BookingRow = {
  id: string;
  booking_no: string;
  type: BookingType;
  status: "active" | "cancelled" | "completed";
  payment_status: PaymentStatus;
  total_amount: number;
  paid_amount: number;
  created_at: string;
  member_name: string | null;
  enquiry_no: string | null;
  owner_name: string | null;
};

const TYPE_FILTERS: ("all" | BookingType)[] = ["all", "tour", "flight", "service"];
const PAY_FILTERS: ("all" | PaymentStatus)[] = [
  "all",
  "unpaid",
  "partial",
  "paid",
  "refund_due",
];

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5";

export function BookingsTable({
  rows,
  page,
  pageCount,
  total,
}: {
  rows: BookingRow[];
  page: number;
  pageCount: number;
  total: number;
}) {
  const router = useRouter();
  const [typeFilter, setTypeFilter] = useState<"all" | BookingType>("all");
  const [payFilter, setPayFilter] = useState<"all" | PaymentStatus>("all");
  const [q, setQ] = useState("");

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length };
    for (const r of rows) c[r.type] = (c[r.type] ?? 0) + 1;
    return c;
  }, [rows]);

  const shown = rows.filter((r) => {
    if (typeFilter !== "all" && r.type !== typeFilter) return false;
    if (payFilter !== "all" && r.payment_status !== payFilter) return false;
    if (!q) return true;
    const hay =
      `${r.booking_no} ${r.member_name ?? ""} ${r.enquiry_no ?? ""} ${r.owner_name ?? ""}`.toLowerCase();
    return hay.includes(q.toLowerCase());
  });

  return (
    <>
      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        {TYPE_FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setTypeFilter(f)}
            className={`cursor-pointer rounded-tt-pill border px-[13px] py-[5px] font-ui text-tt-sm font-semibold ${
              typeFilter === f
                ? "border-tt-navy bg-tt-navy text-white"
                : "border-tt-line bg-white text-tt-muted hover:border-tt-gold hover:text-tt-navy"
            }`}
          >
            {f === "all" ? "All" : TYPE_CHIP[f].label.charAt(0) + TYPE_CHIP[f].label.slice(1).toLowerCase()}
            <span className="ml-1 font-medium opacity-65">{counts[f] ?? 0}</span>
          </button>
        ))}
        <select data-guard-ignore
          value={payFilter}
          onChange={(e) => setPayFilter(e.target.value as "all" | PaymentStatus)}
          aria-label="Filter by payment status"
          className="min-w-[150px] rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none"
        >
          {PAY_FILTERS.map((f) => (
            <option key={f} value={f}>
              {f === "all" ? "All payment states" : PAYMENT_STATUS_LABEL[f]}
            </option>
          ))}
        </select>
        <input data-guard-ignore
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter by customer or booking…"
          aria-label="Filter bookings"
          className="ml-auto w-[240px] rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none"
        />
      </div>

      <div className="rounded-tt border border-tt-line bg-tt-card px-4 pt-1.5 pb-3.5">
        <div className="overflow-x-auto">
        <table className="w-full border-collapse text-tt-md">
          <thead>
            <tr>
              <th className={TH}>#</th>
              <th className={TH}>CUSTOMER</th>
              <th className={TH}>TYPE</th>
              <th className={`${TH} text-right`}>TOTAL</th>
              <th className={`${TH} text-right`}>PAID</th>
              <th className={TH}>STATUS</th>
              <th className={TH}>OWNER</th>
              <th className={TH}>CREATED</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-2.5 py-4 text-center text-tt-muted">
                  No bookings match.
                </td>
              </tr>
            ) : (
              shown.map((r) => (
                <tr
                  key={r.id}
                  tabIndex={0}
                  aria-label={`Open ${r.booking_no}`}
                  onClick={() => router.push(`/bookings/${r.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && e.target === e.currentTarget)
                      router.push(`/bookings/${r.id}`);
                  }}
                  className={`cursor-pointer hover:bg-[#FCFAF4] focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-tt-gold ${
                    r.status === "cancelled" ? "opacity-60" : ""
                  }`}
                >
                  <td className={`${TD} text-tt-muted`}>{r.booking_no}</td>
                  <td className={TD}>
                    <b className="text-tt-navy">{r.member_name ?? "No member"}</b>
                    <span className="mt-px block text-[11.5px] font-normal text-tt-muted">
                      {r.enquiry_no ? `Lead ${r.enquiry_no}` : "—"}
                    </span>
                  </td>
                  <td className={TD}>
                    <StatusChip variant={TYPE_CHIP[r.type].variant}>
                      {TYPE_CHIP[r.type].label}
                    </StatusChip>
                  </td>
                  <td className={`${TD} text-right font-mono text-tt-sm`}>
                    {formatMoney(r.total_amount)}
                  </td>
                  <td className={`${TD} text-right font-mono text-tt-sm`}>
                    {r.paid_amount > 0 ? (
                      <span className="text-[#157347]">{formatMoney(r.paid_amount)}</span>
                    ) : (
                      <span className="text-tt-muted">—</span>
                    )}
                  </td>
                  <td className={TD}>
                    {r.status === "cancelled" ? (
                      <span className="inline-flex gap-1">
                        <StatusChip variant="red">Cancelled</StatusChip>
                        {/* money received before cancelling (026): staff must refund it */}
                        {r.payment_status === "refund_due" && <StatusChip status="Refund due" />}
                      </span>
                    ) : (
                      <StatusChip
                        status={PAYMENT_STATUS_LABEL[r.payment_status] as Status}
                      />
                    )}
                  </td>
                  <td className={TD}>{r.owner_name ?? "—"}</td>
                  <td className={TD}>{formatDate(r.created_at)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3 text-tt-sm text-tt-muted">
          <span>
            Showing {shown.length} of {rows.length} on this page · {total}{" "}
            booking{total === 1 ? "" : "s"} total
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
                      href={to > 1 ? `/bookings?page=${to}` : "/bookings"}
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
    </>
  );
}
