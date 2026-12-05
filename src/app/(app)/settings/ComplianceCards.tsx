"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { StatusChip } from "@/components/ui/StatusChip";
import { keepValues } from "@/lib/forms";
import { PRIVACY, TERMS } from "@/lib/policies";
import { addDsrRequest, updateDsrRequest, type ActionResult } from "./actions";

export type ConsentRow = { member_id: string; member_name: string; granted: boolean; created_at: string; policy_version: string | null };
export type DsrRow = {
  id: string;
  requester_name: string;
  contact: string;
  kind: string;
  details: string | null;
  received_on: string;
  due_on: string;
  status: "open" | "in_progress" | "done" | "rejected";
  resolution: string | null;
};
export type AuditRow = { id: string; actor: string; action: string; entity_table: string | null; entity_id: string | null; created_at: string };

const CARD = "rounded-tt border border-tt-line bg-tt-card";
const INPUT = "rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-tt-md focus:border-tt-gold focus:outline-none";
const KIND_LABEL: Record<string, string> = {
  access: "Access (copy of data)",
  correction: "Correction",
  erasure: "Erasure",
  withdraw_consent: "Withdraw consent",
  grievance: "Grievance",
};
const STATUS_LABEL = { open: "Open", in_progress: "In progress", done: "Done", rejected: "Refused" } as const;

const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

function Head({ title, chip }: { title: string; chip?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
      <h3 className="text-tt-h3 font-semibold">{title}</h3>
      {chip}
    </div>
  );
}

export function PoliciesCard() {
  return (
    <div className={CARD}>
      <Head title="Privacy & terms" chip={PRIVACY.draft || TERMS.draft ? <StatusChip variant="amber">Draft — legal review</StatusChip> : undefined} />
      <ul className="px-4 pb-3 text-tt-md">
        {[
          { p: PRIVACY, href: "/privacy" },
          { p: TERMS, href: "/terms" },
        ].map(({ p, href }) => (
          <li key={href} className="border-b border-tt-line-soft py-2 last:border-0">
            <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-tt-navy hover:underline">
              {p.title}
            </a>
            <span className="block text-tt-caption text-tt-muted">
              {p.version} · updated {day(p.updated)}
            </span>
          </li>
        ))}
      </ul>
      <p className="px-4 pb-3 text-tt-caption text-tt-muted">
        Text lives in <code>src/lib/policies.ts</code>. Changing it means a new version; every consent records the version agreed to.
      </p>
    </div>
  );
}

export function ConsentCard({ rows, granted, withdrawn }: { rows: ConsentRow[]; granted: number; withdrawn: number }) {
  return (
    <div className={CARD}>
      <Head
        title="Consent records (DPDP)"
        chip={<span className="text-tt-caption text-tt-muted tabular-nums" title="Customers, by their latest record">{granted} customers consenting · {withdrawn} withdrawn</span>}
      />
      {rows.length === 0 ? (
        <p className="px-4 pb-3 text-tt-md text-tt-muted">None yet. Consent is recorded when a customer accepts a proposal online.</p>
      ) : (
        <ul className="px-4 pb-3">
          {rows.map((r, i) => (
            <li key={i} className="flex items-baseline gap-2 border-b border-tt-line-soft py-1.5 text-tt-md last:border-0">
              <Link href={`/customers/${r.member_id}`} className="min-w-0 flex-1 truncate font-semibold text-tt-navy hover:underline">
                {r.member_name}
              </Link>
              <StatusChip variant={r.granted ? "green" : "red"}>{r.granted ? "Given" : "Withdrawn"}</StatusChip>
              <span className="text-tt-caption text-tt-muted whitespace-nowrap">{day(r.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="px-4 pb-3 text-tt-caption text-tt-muted">Record a withdrawal from the customer&apos;s page.</p>
    </div>
  );
}

function DsrItem({ r, today }: { r: DsrRow; today: string }) {
  const [status, setStatus] = useState<string>(r.status);
  const [resolution, setResolution] = useState(r.resolution ?? "");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const closed = r.status === "done" || r.status === "rejected";
  const overdue = !closed && r.due_on < today;
  return (
    <li className="border-b border-tt-line-soft py-2.5 last:border-0">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <b className="text-tt-md">{r.requester_name}</b>
        <span className="text-tt-caption text-tt-muted">{r.contact}</span>
        <span className="flex-1" />
        <StatusChip variant={closed ? "slate" : overdue ? "red" : "amber"}>{STATUS_LABEL[r.status]}</StatusChip>
      </div>
      <div className="text-tt-sm">
        {KIND_LABEL[r.kind] ?? r.kind} · received {day(r.received_on)} ·{" "}
        <span className={overdue ? "font-semibold text-tt-red" : ""}>
          due {day(r.due_on)}
          {overdue && " — overdue"}
        </span>
      </div>
      {r.details && <p className="mt-0.5 text-tt-sm text-tt-muted">{r.details}</p>}
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className={INPUT}>
          {Object.entries(STATUS_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <input
          value={resolution}
          onChange={(e) => setResolution(e.target.value)}
          placeholder="What was done / why refused"
          aria-label="Resolution"
          maxLength={2000}
          className={`${INPUT} min-w-[200px] flex-1`}
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy || (status === r.status && resolution === (r.resolution ?? ""))}
          onClick={() =>
            start(async () => {
              const res = await updateDsrRequest(r.id, status, resolution);
              setError(res.ok ? "" : res.error);
            })
          }
        >
          Save
        </Button>
      </div>
      {error && <div role="alert" className="mt-1 text-tt-caption font-semibold text-tt-red">{error}</div>}
    </li>
  );
}

export function DsrCard({ rows, today }: { rows: DsrRow[]; today: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(addDsrRequest, null);
  const open = rows.filter((r) => r.status === "open" || r.status === "in_progress");
  return (
    <div className={`${CARD} col-span-2`}>
      <Head title="Data requests (DSR inbox)" chip={<span className="text-tt-caption text-tt-muted">{open.length} open · 30-day target</span>} />
      <p className="px-4 pb-2 text-tt-sm text-tt-muted">
        Log every request a customer makes about their data (email to privacy@triptoniq.com, phone, WhatsApp). Fulfilment is manual in v1:
        do the work, then close the request with a note.
      </p>
      <form
        key={rows.length}
        action={action}
        onSubmit={keepValues(action)}
        className="flex flex-wrap items-center gap-2 border-y border-tt-line-soft px-4 py-3"
      >
        <input name="requester_name" placeholder="Who asked" aria-label="Who asked" maxLength={160} className={`${INPUT} w-[160px]`} />
        <input name="contact" placeholder="Phone or email" aria-label="Phone or email" maxLength={200} className={`${INPUT} w-[180px]`} />
        <select name="kind" aria-label="Type of request" defaultValue="access" className={INPUT}>
          {Object.entries(KIND_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <input name="received_on" type="date" aria-label="Date received" defaultValue={today} className={INPUT} />
        <input name="details" placeholder="Details (optional)" aria-label="Details" maxLength={2000} className={`${INPUT} min-w-[180px] flex-1`} />
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Adding…" : "Log request"}
        </Button>
        {state && !state.ok && <div role="alert" className="w-full text-tt-caption font-semibold text-tt-red">{state.error}</div>}
      </form>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-tt-md text-tt-muted">No requests logged.</p>
      ) : (
        <ul className="px-4 pb-1">
          {rows.map((r) => (
            <DsrItem key={`${r.id}-${r.status}-${r.resolution}`} r={r} today={today} />
          ))}
        </ul>
      )}
    </div>
  );
}

const ACTION_LABEL: Record<string, string> = {
  "read:members": "Opened customer",
  "read:invoices": "Opened invoice PDF",
  "read:credit_notes": "Opened credit-note PDF",
  "read:passports": "Viewed passports on trip",
  "consent.withdrawn": "Recorded consent withdrawal",
};
const ENTITY_HREF: Record<string, (id: string) => string> = {
  members: (id) => `/customers/${id}`,
  trips: (id) => `/trips/${id}`,
};

export function AuditCard({ rows }: { rows: AuditRow[] }) {
  return (
    <div className={`${CARD} col-span-2`}>
      <Head title="Audit log" chip={<span className="text-tt-caption text-tt-muted">latest {rows.length}</span>} />
      {rows.length === 0 ? (
        <p className="px-4 pb-3 text-tt-md text-tt-muted">Nothing logged yet.</p>
      ) : (
        <ul className="max-h-[360px] overflow-y-auto px-4 pb-3">
          {rows.map((r) => {
            const href = r.entity_table && r.entity_id ? ENTITY_HREF[r.entity_table]?.(r.entity_id) : undefined;
            const label = ACTION_LABEL[r.action] ?? r.action;
            return (
              <li key={r.id} className="flex items-baseline gap-2 border-b border-tt-line-soft py-1.5 text-tt-sm last:border-0">
                <span className="w-[110px] shrink-0 text-tt-muted tabular-nums">{when(r.created_at)}</span>
                <b className="shrink-0">{r.actor}</b>
                <span className="min-w-0 flex-1 truncate">
                  {href ? (
                    <Link href={href} className="text-tt-navy hover:underline">
                      {label}
                    </Link>
                  ) : (
                    label
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
