"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { keepValues } from "@/lib/forms";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip } from "@/components/ui/StatusChip";
import { saveBilling, saveNotes, type ActionState } from "../actions";
import {
  ENQUIRY_STATUS_LABEL,
  formatDate,
  SOURCE_CHIP,
  STATE_OPTIONS,
  STATES,
} from "../format";

export type Member = {
  id: string;
  member_no: string;
  name: string;
  phone: string;
  email: string | null;
  billing_address: string | null;
  state_code: string | null;
  gstin: string | null;
  notes: string | null;
  created_at: string;
};

export type Enquiry = {
  id: string;
  enquiry_no: string;
  destination_interest: string | null;
  source: string;
  pax: number | null;
  budget: number | null;
  status: keyof typeof ENQUIRY_STATUS_LABEL;
  created_at: string;
};

const TABS = ["Overview", "Enquiries", "Bookings", "Documents", "Notes"] as const;

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5";
const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const FIELD_INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";
const KEY = "w-[120px] shrink-0 pt-px text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const ROW = "flex border-b border-tt-line-soft py-[7px] last:border-b-0";

function TeachNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
      {children}
    </div>
  );
}

function EnquiriesTable({ enquiries }: { enquiries: Enquiry[] }) {
  return (
    <div className="overflow-x-auto">
    <table className="w-full border-collapse text-tt-md">
      <thead>
        <tr>
          <th className={TH}>#</th>
          <th className={TH}>DESTINATION</th>
          <th className={TH}>SOURCE</th>
          <th className={`${TH} text-right`}>PAX</th>
          <th className={`${TH} text-right`}>BUDGET</th>
          <th className={TH}>RECEIVED</th>
          <th className={TH}>STATUS</th>
        </tr>
      </thead>
      <tbody>
        {enquiries.map((e) => {
          const src = SOURCE_CHIP[e.source] ?? SOURCE_CHIP.other;
          return (
            <tr key={e.id}>
              <td className={TD}>
                <b>{e.enquiry_no}</b>
              </td>
              <td className={TD}>{e.destination_interest ?? "—"}</td>
              <td className={TD}>
                <StatusChip variant={src.variant}>{src.label}</StatusChip>
              </td>
              <td className={`${TD} text-right`}>{e.pax ?? "—"}</td>
              <td className={`${TD} text-right font-semibold tabular-nums`}>
                {e.budget != null
                  ? `₹${Number(e.budget).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
                  : "—"}
              </td>
              <td className={`${TD} text-tt-muted`}>{formatDate(e.created_at)}</td>
              <td className={TD}>
                <StatusChip status={ENQUIRY_STATUS_LABEL[e.status]} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
}

/** Also rendered on the booking page as the "billing before first invoice" prompt. */
export function BillingCard({
  member,
}: {
  member: Pick<Member, "id" | "billing_address" | "state_code" | "gstin">;
}) {
  const complete = Boolean(member.billing_address && member.state_code);
  const [editing, setEditing] = useState(false);
  // Leave edit mode inside the action, not in an effect: setState in an
  // effect body cascades a render (react-hooks/set-state-in-effect).
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    async (prev: ActionState, formData: FormData) => {
      const next = await saveBilling(prev, formData);
      if (next.ok) setEditing(false);
      return next;
    },
    {},
  );
  const showForm = editing || !complete;

  return (
    <Card>
      <h3 className="mb-3 font-display text-tt-h3 font-semibold">
        Billing particulars
        <Button
          variant="ghost"
          size="sm"
          className="float-right"
          onClick={() => setEditing((v) => !v)}
        >
          {showForm && editing ? "Close" : "Edit"}
        </Button>
      </h3>
      {!complete && (
        <div className="mb-3.5 rounded-[10px] border border-[#EDD9B4] bg-tt-amber-soft px-3.5 py-2.5 text-[12.5px] font-semibold text-tt-amber">
          ⚠ Billing particulars needed before invoicing — collect address, state
          &amp; GSTIN (if any) to issue this customer&apos;s first invoice.
        </div>
      )}
      {!showForm ? (
        <div className="text-tt-md">
          <div className={ROW}>
            <span className={KEY}>Address</span>
            <span>{member.billing_address}</span>
          </div>
          <div className={ROW}>
            <span className={KEY}>State</span>
            <span>
              {STATES[member.state_code ?? ""] ?? member.state_code} · code{" "}
              <b>{member.state_code}</b>
            </span>
          </div>
          <div className={ROW}>
            <span className={KEY}>GSTIN</span>
            <span className={member.gstin ? "" : "text-tt-muted"}>
              {member.gstin ?? "None — individual (B2C)"}
            </span>
          </div>
        </div>
      ) : (
        <form action={formAction} onSubmit={keepValues(formAction)}>
          <input type="hidden" name="id" value={member.id} />
          <div className="mb-3.5">
            <label className={FIELD_LABEL} htmlFor="bf-addr">
              Billing address
            </label>
            <textarea
              id="bf-addr"
              name="billing_address"
              rows={2}
              className={FIELD_INPUT}
              defaultValue={member.billing_address ?? ""}
            />
          </div>
          <div className="mb-3.5">
            <label className={FIELD_LABEL} htmlFor="bf-state">
              State + state code
            </label>
            <select
              id="bf-state"
              name="state_code"
              className={FIELD_INPUT}
              defaultValue={member.state_code ?? ""}
            >
              <option value="">Select state…</option>
              {STATE_OPTIONS.map(([code, name]) => (
                <option key={code} value={code}>
                  {name} — {code}
                </option>
              ))}
            </select>
            <div className="mt-1 text-tt-caption text-tt-muted">
              Drives place of supply → CGST+SGST (intra-state) vs IGST
              (inter-state).
            </div>
          </div>
          <div className="mb-3.5">
            <label className={FIELD_LABEL} htmlFor="bf-gstin">
              GSTIN <span className="font-medium normal-case">(optional)</span>
            </label>
            <input
              id="bf-gstin"
              name="gstin"
              className={FIELD_INPUT}
              placeholder="22AAAAA0000A1Z5"
              defaultValue={member.gstin ?? ""}
            />
            <div className="mt-1 text-tt-caption text-tt-muted">
              15 characters: 2-digit state code + PAN + entity + Z + checksum.
              Leave blank for individuals.
            </div>
          </div>
          {state.error && (
            <div className="mb-2 text-tt-caption font-semibold text-tt-red">
              {state.error}
            </div>
          )}
          <div className="flex justify-end gap-2">
            {editing && (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            )}
            <Button size="sm" type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save particulars"}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

function NotesCard({ member }: { member: Member }) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    saveNotes,
    {},
  );
  const savedRef = useRef(false);
  useEffect(() => {
    if (state.ok) savedRef.current = true;
  }, [state]);

  return (
    <Card title="Notes">
      <form action={formAction} onSubmit={keepValues(formAction)}>
        <input type="hidden" name="id" value={member.id} />
        <div className="mb-3.5">
          <label className={FIELD_LABEL} htmlFor="nf-notes">
            Team note
          </label>
          <textarea
            id="nf-notes"
            name="notes"
            rows={4}
            className={FIELD_INPUT}
            defaultValue={member.notes ?? ""}
            placeholder="Visible to the whole team…"
          />
        </div>
        {state.error && (
          <div className="mb-2 text-tt-caption font-semibold text-tt-red">
            {state.error}
          </div>
        )}
        <div className="flex items-center justify-end gap-2.5">
          {state.ok && (
            <span className="text-tt-caption font-semibold text-tt-green">
              Saved
            </span>
          )}
          <Button size="sm" type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save note"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function DetailTabs({
  member,
  enquiries,
}: {
  member: Member;
  enquiries: Enquiry[];
}) {
  const [active, setActive] = useState<(typeof TABS)[number]>("Overview");
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  return (
    <>
      <div
        className="mb-3.5 flex gap-1 border-b border-tt-line"
        role="tablist"
        aria-label="Customer sections"
      >
        {TABS.map((tab, i) => {
          const on = tab === active;
          return (
            <button
              key={tab}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              role="tab"
              id={`tab-${tab}`}
              aria-selected={on}
              aria-controls={`panel-${tab}`}
              tabIndex={on ? 0 : -1}
              onClick={() => setActive(tab)}
              onKeyDown={(e) => {
                let j: number | null = null;
                if (e.key === "ArrowRight") j = (i + 1) % TABS.length;
                else if (e.key === "ArrowLeft")
                  j = (i - 1 + TABS.length) % TABS.length;
                else if (e.key === "Home") j = 0;
                else if (e.key === "End") j = TABS.length - 1;
                if (j !== null) {
                  e.preventDefault();
                  tabRefs.current[j]?.focus();
                  setActive(TABS[j]!);
                }
              }}
              className={`cursor-pointer border-b-2 px-3.5 py-2 text-tt-md font-semibold focus-visible:rounded-t-md focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-tt-navy ${
                on
                  ? "border-tt-gold text-tt-navy"
                  : "border-transparent text-tt-muted hover:text-tt-navy"
              }`}
            >
              {tab}
              {tab === "Enquiries" ? ` · ${enquiries.length}` : ""}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id="panel-Overview"
        aria-labelledby="tab-Overview"
        hidden={active !== "Overview"}
      >
        <div className="grid grid-cols-[1.5fr_1fr] items-start gap-3.5 max-[900px]:grid-cols-1">
          <div className="grid gap-3.5">
            <Card title={`Enquiries · ${enquiries.length}`}>
              {enquiries.length ? (
                <EnquiriesTable enquiries={enquiries} />
              ) : (
                <EmptyState title="No enquiries yet">
                  Every form submission, WhatsApp message or walk-in becomes a
                  new enquiry linked to this customer.
                </EmptyState>
              )}
            </Card>
            <Card title="Recent proposals">
              <EmptyState title="Proposals arrive later this sprint">
                1) An enquiry gets quoted with the calculator. 2) The proposal
                sent to this customer shows up here.
              </EmptyState>
            </Card>
            <Card title="Bookings">
              <EmptyState title="Bookings arrive later this sprint">
                1) This customer accepts a proposal. 2) The booking and its
                payment status show up here.
              </EmptyState>
            </Card>
            <Card title="Invoices & credit notes">
              <EmptyState title="Invoicing arrives later this sprint">
                1) A booking gets invoiced (billing particulars snapshotted at
                issue). 2) Invoices and credit notes show up here.
              </EmptyState>
            </Card>
          </div>
          <div className="grid gap-3.5">
            <BillingCard member={member} />
            <Card title="Consent & compliance">
              <EmptyState title="No consent recorded yet">
                DPDP consent is captured on the public proposal accept form —
                arriving later this sprint.
              </EmptyState>
            </Card>
            <Card title="At a glance">
              <div className="text-tt-md">
                <div className={ROW}>
                  <span className={KEY}>Enquiries</span>
                  <span>{enquiries.length}</span>
                </div>
                <div className={ROW}>
                  <span className={KEY}>Trips</span>
                  <span>0 booked · 0 completed</span>
                </div>
                <div className={ROW}>
                  <span className={KEY}>Lifetime value</span>
                  <span className="text-tt-muted">— (invoicing coming)</span>
                </div>
                <div className={ROW}>
                  <span className={KEY}>Joined</span>
                  <span>{formatDate(member.created_at)}</span>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </div>

      <div
        role="tabpanel"
        id="panel-Enquiries"
        aria-labelledby="tab-Enquiries"
        hidden={active !== "Enquiries"}
      >
        <Card title={`Enquiries · ${enquiries.length}`}>
          {enquiries.length ? (
            <EnquiriesTable enquiries={enquiries} />
          ) : (
            <EmptyState title="No enquiries yet">
              Every form submission, WhatsApp message or walk-in becomes a new
              enquiry linked to this customer.
            </EmptyState>
          )}
        </Card>
      </div>

      <div
        role="tabpanel"
        id="panel-Bookings"
        aria-labelledby="tab-Bookings"
        hidden={active !== "Bookings"}
      >
        <Card title="Bookings">
          <div className="mb-3.5">
            <TeachNote>
              How this flows: 1) This customer accepts a proposal — a booking is
              created automatically. 2) Record payments against its milestones
              here.
            </TeachNote>
          </div>
          <EmptyState title="Bookings arrive later this sprint">
            No bookings exist for this customer yet.
          </EmptyState>
        </Card>
      </div>

      <div
        role="tabpanel"
        id="panel-Documents"
        aria-labelledby="tab-Documents"
        hidden={active !== "Documents"}
      >
        <Card title="Documents">
          <div className="mb-3.5">
            <TeachNote>
              How this flows: 1) Proposals, invoices and credit notes generate
              documents automatically. 2) Their snapshots collect here.
            </TeachNote>
          </div>
          <EmptyState title="Documents arrive later this sprint">
            No documents exist for this customer yet.
          </EmptyState>
        </Card>
      </div>

      <div
        role="tabpanel"
        id="panel-Notes"
        aria-labelledby="tab-Notes"
        hidden={active !== "Notes"}
      >
        <NotesCard member={member} />
      </div>
    </>
  );
}
