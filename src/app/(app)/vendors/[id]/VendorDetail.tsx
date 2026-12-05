"use client";

import { useActionState, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { StatusChip } from "@/components/ui/StatusChip";
import {
  formatDate,
  formatMoney,
  METHOD_LABEL,
  todayIST,
  type PaymentMethod,
} from "../../bookings/format";
import { RATE_UNITS, UNIT_LABEL, type RateUnit } from "@/lib/rate-cards";
import {
  addContact,
  addRateCard,
  deleteRateCard,
  archiveVendor,
  deleteContact,
  recordVendorPayment,
  updateVendor,
  type ActionState,
} from "../actions";
import { CATEGORY_LABEL, type VendorCategory } from "../format";
import { FIELD_INPUT, FIELD_LABEL, VendorFields, type VendorValues } from "../VendorForm";

type Contact = {
  id: string;
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
  is_primary: boolean;
};
type Rate = {
  id: string;
  item: string;
  unit: RateUnit;
  rate: number;
  valid_from: string | null;
  valid_to: string | null;
  notes: string | null;
};
type Payment = {
  id: string;
  amount: number;
  method: string;
  paid_at: string;
  reference: string | null;
  notes: string | null;
  recorder: string | null;
};

const CARD = "rounded-tt border border-tt-line bg-tt-card p-4";
const TH = "border-b border-tt-line px-2 py-1.5 text-left text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const TD = "border-b border-tt-line-soft px-2 py-2 text-tt-md";

/** useActionState that resets its form on success (contacts / payments). */
function useResettingAction(action: (p: ActionState, f: FormData) => Promise<ActionState>) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await action(prev, f);
    if (next.ok) formRef.current?.reset();
    return next;
  }, {});
  return { formRef, state, formAction, pending };
}

export function VendorDetail({
  vendor: v,
  contacts,
  rates,
  payments,
  canWrite,
}: {
  vendor: VendorValues & { id: string; deleted_at: string | null };
  contacts: Contact[];
  rates: Rate[];
  payments: Payment[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [edit, editAction, editPending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await updateVendor(prev, f);
    if (next.ok) setEditing(false);
    return next;
  }, {});
  const {
    formRef: contactRef,
    state: contactState,
    formAction: contactAction,
    pending: contactPending,
  } = useResettingAction(addContact);
  const {
    formRef: payRef,
    state: payState,
    formAction: payAction,
    pending: payPending,
  } = useResettingAction(recordVendorPayment);
  const {
    formRef: rateRef,
    state: rateState,
    formAction: rateAction,
    pending: ratePending,
  } = useResettingAction(addRateCard);
  const archived = Boolean(v.deleted_at);
  const writable = canWrite && !archived;
  const paidTotal = payments.reduce((s, p) => s + p.amount, 0);

  const removeContact = async (id: string) => {
    const r = await deleteContact(v.id, id);
    if (!r.ok) setError(r.error ?? "");
  };
  const removeRate = async (id: string) => {
    const r = await deleteRateCard(v.id, id);
    if (!r.ok) setError(r.error ?? "");
  };
  const archive = async () => {
    if (!window.confirm(`Archive ${v.name}? It disappears from the vendor list; payments stay on record.`)) return;
    const r = await archiveVendor(v.id);
    if (r.ok) router.push("/vendors");
    else setError(r.error ?? "");
  };

  return (
    <>
      <div className="mb-[18px] flex items-start justify-between">
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <StatusChip variant="navy">{CATEGORY_LABEL[v.category as VendorCategory] ?? v.category}</StatusChip>
            {archived && <StatusChip variant="slate">Archived</StatusChip>}
          </div>
          <h1 className="text-tt-h1 font-semibold">{v.name}</h1>
          <div className="mt-1 text-tt-md text-tt-muted">
            {[v.city, v.phone, v.email].filter(Boolean).join(" · ") || "No contact details yet"}
          </div>
        </div>
        {writable && !editing && (
          <Button variant="ghost" onClick={() => setEditing(true)}>Edit details</Button>
        )}
      </div>

      {error && <div role="alert" className="mb-3 text-tt-caption font-semibold text-tt-red">{error}</div>}

      <div className="grid grid-cols-[1.4fr_1fr] items-start gap-3.5 max-[900px]:grid-cols-1">
        <div className="flex flex-col gap-3.5">
          {editing ? (
            <form action={editAction} onSubmit={keepValues(editAction)} className={CARD}>
              <h3 className="mb-3 text-tt-h3 font-semibold">Edit details</h3>
              <input type="hidden" name="id" value={v.id} />
              <VendorFields v={v} />
              {edit.error && <div role="alert" className="mt-3 text-tt-caption font-semibold text-tt-red">{edit.error}</div>}
              <div className="mt-4 flex justify-end gap-2">
                <Button variant="ghost" type="button" onClick={() => setEditing(false)} disabled={editPending}>Cancel</Button>
                <Button type="submit" disabled={editPending}>{editPending ? "Saving…" : "Save"}</Button>
              </div>
            </form>
          ) : (
            <div className={CARD}>
              <h3 className="mb-3 text-tt-h3 font-semibold">Details</h3>
              <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-tt-md">
                <dt className="text-tt-muted">GSTIN</dt>
                <dd>{v.gstin ?? "—"}</dd>
                <dt className="text-tt-muted">Notes</dt>
                <dd className="whitespace-pre-wrap">{v.notes ?? "—"}</dd>
              </dl>
            </div>
          )}

          <div className={CARD}>
            <h3 className="mb-3 text-tt-h3 font-semibold">Rate cards</h3>
            {rates.length === 0 ? (
              <p className="mb-3 text-tt-md text-tt-muted">
                No rates yet. Rates added here can be picked in the calculator.
              </p>
            ) : (
              <div className="overflow-x-auto">
              <table className="mb-3 w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH}>Item</th>
                    <th className={`${TH} text-right`}>Rate</th>
                    <th className={TH}>Season</th>
                    {writable && <th className={TH} />}
                  </tr>
                </thead>
                <tbody>
                  {rates.map((r) => (
                    <tr key={r.id}>
                      <td className={TD}>
                        {r.item}
                        {r.notes && <div className="text-tt-caption text-tt-muted">{r.notes}</div>}
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>
                        <b>{formatMoney(r.rate)}</b>{" "}
                        <span className="text-tt-muted">{UNIT_LABEL[r.unit]}</span>
                      </td>
                      <td className={TD}>
                        {r.valid_from || r.valid_to
                          ? `${r.valid_from ? formatDate(r.valid_from) : "…"} – ${r.valid_to ? formatDate(r.valid_to) : "…"}`
                          : "All year"}
                      </td>
                      {writable && (
                        <td className={`${TD} text-right`}>
                          <button
                            type="button"
                            onClick={() => void removeRate(r.id)}
                            className="cursor-pointer text-tt-caption font-semibold text-tt-red"
                            aria-label={`Remove rate ${r.item}`}
                          >
                            Remove
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            {writable && (
              <form
                ref={rateRef}
                action={rateAction}
                onSubmit={keepValues(rateAction)}
                className="grid grid-cols-[2fr_1fr_1fr] gap-2 max-[700px]:grid-cols-2 border-t border-tt-line-soft pt-3"
              >
                <input type="hidden" name="vendor_id" value={v.id} />
                <div>
                  <label className={FIELD_LABEL} htmlFor="rc-item">Item</label>
                  <input id="rc-item" name="item" required maxLength={160} className={FIELD_INPUT} placeholder="e.g. Deluxe room, breakfast" />
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="rc-rate">Rate (₹)</label>
                  <input id="rc-rate" name="rate" inputMode="decimal" required className={FIELD_INPUT} />
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="rc-unit">Unit</label>
                  <select id="rc-unit" name="unit" defaultValue="per_night" className={FIELD_INPUT}>
                    {RATE_UNITS.map((u) => (
                      <option key={u} value={u}>{UNIT_LABEL[u]}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="rc-from">Season from (optional)</label>
                  <input id="rc-from" name="valid_from" type="date" className={FIELD_INPUT} />
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="rc-to">to</label>
                  <input id="rc-to" name="valid_to" type="date" className={FIELD_INPUT} />
                </div>
                <div className="flex items-end">
                  <Button type="submit" variant="ghost" disabled={ratePending} className="w-full">
                    {ratePending ? "Saving…" : "+ Add rate"}
                  </Button>
                </div>
                {rateState.error && (
                  <div role="alert" className="col-span-full text-tt-caption font-semibold text-tt-red">{rateState.error}</div>
                )}
              </form>
            )}
          </div>

          {canWrite && (
            <div className={CARD}>
              <div className="mb-3 flex items-baseline justify-between">
                <h3 className="text-tt-h3 font-semibold">Payments to this vendor</h3>
                <span className="text-tt-md text-tt-muted">
                  Paid so far <b className="text-tt-ink tabular-nums">{formatMoney(paidTotal)}</b>
                </span>
              </div>
              {payments.length === 0 ? (
                <p className="mb-3 text-tt-md text-tt-muted">No payments recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                <table className="mb-3 w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH}>Date</th>
                      <th className={TH}>Mode</th>
                      <th className={TH}>Reference</th>
                      <th className={`${TH} text-right`}>Amount</th>
                      <th className={TH}>Recorded by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className={TD}>{formatDate(p.paid_at)}</td>
                        <td className={TD}>{METHOD_LABEL[p.method as PaymentMethod] ?? p.method}</td>
                        <td className={TD}>{p.reference ?? "—"}</td>
                        <td className={`${TD} text-right font-semibold tabular-nums`}>{formatMoney(p.amount)}</td>
                        <td className={TD}>{p.recorder ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
              {writable && (
                <form ref={payRef} action={payAction} onSubmit={keepValues(payAction)} className="grid grid-cols-[1fr_1fr_1fr] gap-2 max-[700px]:grid-cols-2 border-t border-tt-line-soft pt-3">
                  <input type="hidden" name="vendor_id" value={v.id} />
                  <div>
                    <label className={FIELD_LABEL} htmlFor="vp-amount">Amount (₹)</label>
                    <input id="vp-amount" name="amount" inputMode="decimal" required className={FIELD_INPUT} />
                  </div>
                  <div>
                    <label className={FIELD_LABEL} htmlFor="vp-date">Paid on</label>
                    <input id="vp-date" name="paid_on" type="date" required defaultValue={todayIST()} className={FIELD_INPUT} />
                  </div>
                  <div>
                    <label className={FIELD_LABEL} htmlFor="vp-method">Mode</label>
                    <select id="vp-method" name="method" defaultValue="bank" className={FIELD_INPUT}>
                      {Object.entries(METHOD_LABEL).map(([k, label]) => (
                        <option key={k} value={k}>{label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className={FIELD_LABEL} htmlFor="vp-ref">Reference</label>
                    <input id="vp-ref" name="reference" className={FIELD_INPUT} placeholder="UTR · UPI ref · cheque no." />
                  </div>
                  <div className="flex items-end">
                    <Button type="submit" disabled={payPending} className="w-full">
                      {payPending ? "Saving…" : "Record payment"}
                    </Button>
                  </div>
                  {payState.error && (
                    <div role="alert" className="col-span-full text-tt-caption font-semibold text-tt-red">{payState.error}</div>
                  )}
                </form>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3.5">
          <div className={CARD}>
            <h3 className="mb-3 text-tt-h3 font-semibold">Contacts</h3>
            {contacts.length === 0 ? (
              <p className="mb-2 text-tt-md text-tt-muted">No contacts yet.</p>
            ) : (
              <ul className="mb-2">
                {contacts.map((c) => (
                  <li key={c.id} className="flex items-start justify-between gap-2 border-b border-tt-line-soft py-2 last:border-b-0">
                    <div className="text-tt-md">
                      <b>{c.name}</b>
                      {c.is_primary && <span className="ml-1.5 text-tt-caption font-semibold text-tt-gold-ink">Primary</span>}
                      <div className="text-tt-muted">
                        {[c.role, c.phone, c.email].filter(Boolean).join(" · ") || "—"}
                      </div>
                    </div>
                    {writable && (
                      <button
                        type="button"
                        onClick={() => void removeContact(c.id)}
                        className="cursor-pointer text-tt-caption font-semibold text-tt-red"
                        aria-label={`Remove ${c.name}`}
                      >
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {writable && (
              <form ref={contactRef} action={contactAction} onSubmit={keepValues(contactAction)} className="flex flex-col gap-2 border-t border-tt-line-soft pt-3">
                <input type="hidden" name="vendor_id" value={v.id} />
                <input name="name" required placeholder="Name" aria-label="Contact name" className={FIELD_INPUT} />
                <input name="role" placeholder="Role, e.g. Reservations" aria-label="Contact role" className={FIELD_INPUT} />
                <div className="grid grid-cols-2 gap-2">
                  <input name="phone" inputMode="tel" placeholder="Phone" aria-label="Contact phone" className={FIELD_INPUT} />
                  <input name="email" type="email" placeholder="Email" aria-label="Contact email" className={FIELD_INPUT} />
                </div>
                <label className="flex items-center gap-2 text-tt-md">
                  <input type="checkbox" name="is_primary" /> Primary contact
                </label>
                {contactState.error && (
                  <div role="alert" className="text-tt-caption font-semibold text-tt-red">{contactState.error}</div>
                )}
                <Button type="submit" variant="ghost" disabled={contactPending}>
                  {contactPending ? "Saving…" : "+ Add contact"}
                </Button>
              </form>
            )}
          </div>

          {writable && (
            <div className={CARD}>
              <h3 className="mb-2 text-tt-h3 font-semibold">Danger zone</h3>
              <p className="mb-3 text-[12.5px] text-tt-muted">
                Archiving hides the vendor from the list. Contacts and payments stay on record.
              </p>
              <Button variant="ghost-danger" onClick={() => void archive()}>Archive vendor</Button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
