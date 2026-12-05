"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { StatusChip } from "@/components/ui/StatusChip";
import { formatLakh } from "../bookings/format";
import { formatDate, formatPhone, formatState, SORTABLE, type Consent } from "./format";

export type MemberRow = {
  id: string;
  member_no: string;
  name: string;
  phone: string;
  email: string | null;
  state_code: string | null;
  billing_complete: boolean;
  created_at: string;
  enquiry_count: number;
  trips: number;
  ltv: number;
  consent: Consent | null;
};

function SortTh({
  label,
  col,
  q,
  sort,
  dir,
  right,
}: {
  label: string;
  col: keyof typeof SORTABLE;
  q: string;
  sort: string;
  dir: "asc" | "desc";
  right?: boolean;
}) {
  const active = sort === col;
  const nextDir = active && dir === "asc" ? "desc" : "asc";
  const usp = new URLSearchParams();
  if (q) usp.set("q", q);
  usp.set("sort", col);
  usp.set("dir", nextDir);
  return (
    <th
      className={`border-b border-tt-line px-2.5 py-2 text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted ${
        right ? "text-right" : "text-left"
      }`}
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <Link
        href={`/customers?${usp.toString()}`}
        className="cursor-pointer !text-tt-muted no-underline hover:!text-tt-navy"
      >
        {label}
        <span
          aria-hidden
          className={`ml-[5px] ${
            active ? "text-[9px] text-tt-gold" : "text-tt-xxs opacity-40"
          }`}
        >
          {active ? (dir === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </Link>
    </th>
  );
}

export function MembersTable({
  rows,
  q,
  sort,
  dir,
}: {
  rows: MemberRow[];
  q: string;
  sort: string;
  dir: "asc" | "desc";
}) {
  const router = useRouter();
  const thProps = { q, sort, dir };

  return (
    <table className="w-full border-collapse text-tt-md">
      <thead>
        <tr>
          <SortTh label="NAME" col="name" {...thProps} />
          <SortTh label="PHONE" col="phone" {...thProps} />
          <SortTh label="EMAIL" col="email" {...thProps} />
          <SortTh label="STATE" col="state" {...thProps} />
          <th className="border-b border-tt-line px-2.5 py-2 text-right text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted">
            ENQUIRIES
          </th>
          <th className="border-b border-tt-line px-2.5 py-2 text-right text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted">
            TRIPS
          </th>
          <th className="border-b border-tt-line px-2.5 py-2 text-right text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted">
            LTV
          </th>
          <th className="border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted">
            CONSENT
          </th>
          <SortTh label="JOINED" col="joined" {...thProps} />
          <th className="border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] text-tt-muted">
            BILLING
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={10} className="px-2.5 py-4 text-center text-tt-muted">
              No customers match “{q}”.
            </td>
          </tr>
        ) : (
          rows.map((m) => (
            <tr
              key={m.id}
              tabIndex={0}
              aria-label={`Open ${m.name}`}
              onClick={() => router.push(`/customers/${m.id}`)}
              onKeyDown={(e) => {
                if (e.key === "Enter") router.push(`/customers/${m.id}`);
              }}
              className="cursor-pointer hover:bg-[#FCFAF4] focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-tt-navy"
            >
              <td className="border-b border-tt-line-soft p-2.5">
                <b>{m.name}</b>
                <div className="mt-px text-tt-caption text-tt-muted">
                  {m.member_no}
                </div>
              </td>
              <td className="border-b border-tt-line-soft p-2.5">
                {formatPhone(m.phone)}
              </td>
              <td className="border-b border-tt-line-soft p-2.5 text-tt-muted">
                {m.email ?? "—"}
              </td>
              <td className="border-b border-tt-line-soft p-2.5">
                {formatState(m.state_code)}
              </td>
              <td className="border-b border-tt-line-soft p-2.5 text-right">
                {m.enquiry_count}
              </td>
              <td className="border-b border-tt-line-soft p-2.5 text-right">
                {m.trips}
              </td>
              <td className="border-b border-tt-line-soft p-2.5 text-right font-mono text-tt-sm">
                {m.ltv ? formatLakh(m.ltv) : "—"}
              </td>
              <td className="border-b border-tt-line-soft p-2.5 whitespace-nowrap">
                {m.consent?.granted ? (
                  <span title="Consent given when accepting a proposal online">
                    ✓ {formatDate(m.consent.at)}
                  </span>
                ) : m.consent ? (
                  <span className="font-semibold text-tt-red" title="The customer withdrew consent">
                    Withdrawn {formatDate(m.consent.at)}
                  </span>
                ) : (
                  <span className="text-tt-muted">—</span>
                )}
              </td>
              <td className="border-b border-tt-line-soft p-2.5">
                {formatDate(m.created_at)}
              </td>
              <td className="border-b border-tt-line-soft p-2.5">
                <StatusChip
                  status={
                    m.billing_complete ? "Complete" : "Billing incomplete"
                  }
                />
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
}
