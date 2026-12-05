"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { formatDate, formatMoney } from "../../bookings/format";
import { FIELD_INPUT } from "../../vendors/VendorForm";
import { addExpense, closeTripPnl, removeExpense, reopenTripPnl, type ActionState } from "../actions";

export type Pnl = {
  bookings: number;
  revenue: number;
  planned_cost: number;
  planned_complete: boolean;
  actual_cost: number;
  planned_margin: number;
  actual_margin: number;
};

export type Expense = {
  id: string;
  category: string;
  amount: number;
  spent_on: string;
  note: string | null;
  vendor_name: string | null;
  from_payment: boolean;
};

const CATEGORIES = ["hotel", "transport", "activity", "flights", "visa", "guide", "other"];
const SMALL = `${FIELD_INPUT} !py-1.5`;

const pct = (margin: number, revenue: number) => (revenue > 0 ? `${((margin / revenue) * 100).toFixed(1)}%` : "—");

/** Admin + ops only (049). Live numbers until the trip is closed, then the frozen snapshot. */
export function ProfitLoss({
  tripId,
  pnl,
  closed,
  expenses,
  vendors,
  payments,
  canReopen,
  writable,
}: {
  tripId: string;
  pnl: Pnl | null;
  closed: { at: string; by: string | null } | null;
  expenses: Expense[];
  vendors: { id: string; name: string }[];
  payments: { id: string; label: string }[];
  canReopen: boolean;
  writable: boolean;
}) {
  const [msg, setMsg] = useState("");
  const [busy, start] = useTransition();
  const [fromPayment, setFromPayment] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await addExpense(prev, f);
    if (next.ok) {
      formRef.current?.reset();
      setFromPayment(false); // the reset puts the picker back on "Type the amount…"
    }
    return next;
  }, {});
  const run = (fn: () => Promise<ActionState>) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? "" : (r.error ?? "Something went wrong."));
    });
  const editable = writable && !closed;

  return (
    <div className="rounded-tt border border-tt-line bg-tt-card p-4">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h3 className="text-tt-h3 font-semibold">Profit &amp; loss</h3>
        <span className="text-tt-caption text-tt-muted">Admin and ops only</span>
      </div>
      {closed && (
        <p className="mb-3 rounded-tt-sm bg-tt-cream px-2.5 py-1.5 text-tt-sm">
          Closed {formatDate(closed.at)}
          {closed.by ? ` by ${closed.by}` : ""}. Figures are frozen and expenses are locked.
        </p>
      )}
      {msg && <div role="alert" className="mb-2 text-tt-caption font-semibold text-tt-red">{msg}</div>}

      {pnl && (
        <table className="mb-3 w-full border-collapse text-tt-md">
          <thead>
            <tr className="text-tt-caption text-tt-muted">
              <th />
              <th className="pb-1 text-right font-semibold">PLANNED</th>
              <th className="pb-1 text-right font-semibold">ACTUAL</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr>
              <td className="py-0.5">
                Revenue <span className="text-tt-caption text-tt-muted">(net of tax, {pnl.bookings} booking{pnl.bookings === 1 ? "" : "s"})</span>
              </td>
              <td className="text-right">{formatMoney(pnl.revenue)}</td>
              <td className="text-right">{formatMoney(pnl.revenue)}</td>
            </tr>
            <tr>
              <td className="py-0.5">Cost</td>
              <td className="text-right">
                {formatMoney(pnl.planned_cost)}
                {!pnl.planned_complete && <span title="Some bookings have no calculator cost" className="text-tt-gold"> *</span>}
              </td>
              <td className="text-right">{formatMoney(pnl.actual_cost)}</td>
            </tr>
            <tr className="border-t border-tt-line font-semibold">
              <td className="pt-1">Margin</td>
              <td className={`pt-1 text-right ${pnl.planned_margin < 0 ? "text-tt-red" : ""}`}>
                {formatMoney(pnl.planned_margin)} <span className="text-tt-caption font-normal text-tt-muted">{pct(pnl.planned_margin, pnl.revenue)}</span>
              </td>
              <td className={`pt-1 text-right ${pnl.actual_margin < 0 ? "text-tt-red" : ""}`}>
                {formatMoney(pnl.actual_margin)} <span className="text-tt-caption font-normal text-tt-muted">{pct(pnl.actual_margin, pnl.revenue)}</span>
              </td>
            </tr>
          </tbody>
        </table>
      )}
      {pnl && !pnl.planned_complete && (
        <p className="mb-3 text-tt-caption text-tt-muted">* Some bookings have no planned cost (no calculator scenario), so planned margin is overstated.</p>
      )}

      <h4 className="mb-1 text-tt-sm font-semibold">Expenses</h4>
      {expenses.length === 0 ? (
        <p className="mb-3 text-tt-md text-tt-muted">No expenses recorded yet.</p>
      ) : (
        <ul className="mb-3">
          {expenses.map((e) => (
            <li key={e.id} className="flex items-baseline gap-2 border-b border-tt-line-soft py-1.5 text-tt-md last:border-0">
              <span className="min-w-0 flex-1">
                <span className="font-semibold capitalize">{e.category}</span>
                {e.vendor_name && <span className="text-tt-muted"> · {e.vendor_name}</span>}
                {e.note && <span className="block truncate text-tt-caption text-tt-muted">{e.note}</span>}
                <span className="block text-tt-caption text-tt-muted">
                  {formatDate(e.spent_on)}
                  {e.from_payment && " · from vendor payment"}
                </span>
              </span>
              <span className="tabular-nums">{formatMoney(e.amount)}</span>
              {editable && (
                <button type="button" disabled={busy} onClick={() => run(() => removeExpense(tripId, e.id))} className="cursor-pointer text-tt-caption font-semibold text-tt-red" aria-label={`Remove ${e.category} expense`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {editable && (
        <form ref={formRef} action={formAction} onSubmit={keepValues(formAction)} className="mb-3 grid grid-cols-2 gap-2 border-t border-tt-line-soft pt-3">
          <input type="hidden" name="trip_id" value={tripId} />
          <select name="category" aria-label="Category" className={SMALL} defaultValue="hotel">
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c[0]!.toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
          {payments.length > 0 ? (
            <select
              name="vendor_payment_id"
              aria-label="From a vendor payment"
              className={SMALL}
              defaultValue=""
              onChange={(e) => setFromPayment(!!e.target.value)}
            >
              <option value="">Type the amount…</option>
              {payments.map((p) => (
                <option key={p.id} value={p.id}>
                  From payment: {p.label}
                </option>
              ))}
            </select>
          ) : (
            <span />
          )}
          {!fromPayment && (
            <>
              <input name="amount" type="number" min="0.01" step="0.01" placeholder="Amount ₹" aria-label="Amount" className={SMALL} />
              <input name="spent_on" type="date" aria-label="Date spent" className={SMALL} />
              <select name="vendor_id" aria-label="Vendor" className={SMALL} defaultValue="">
                <option value="">No vendor</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <input name="note" placeholder="Note (optional)" maxLength={500} aria-label="Note" className={SMALL} />
          <Button type="submit" variant="ghost" size="sm" disabled={pending} className="col-span-2 justify-self-start">
            {pending ? "Adding…" : "Add expense"}
          </Button>
          {state.error && <div role="alert" className="col-span-2 text-tt-caption font-semibold text-tt-red">{state.error}</div>}
        </form>
      )}

      {writable && !closed &&
        (confirming ? (
          <div className="flex flex-wrap items-center gap-2 text-tt-sm">
            <span>Mark the trip completed and lock expenses? Only an admin can reopen it.</span>
            <Button type="button" size="sm" disabled={busy} onClick={() => run(() => closeTripPnl(tripId))}>
              Yes, close trip
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button type="button" size="sm" onClick={() => setConfirming(true)}>
            Close trip &amp; freeze P&amp;L
          </Button>
        ))}
      {closed && canReopen && (
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run(() => reopenTripPnl(tripId))}>
          Reopen trip
        </Button>
      )}
    </div>
  );
}
