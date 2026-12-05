"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { recordPayment } from "../actions";
import { formatMoney, METHOD_LABEL, todayIST, type PaymentMethod } from "../format";

const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

/** "34,000" / "34000.50" → number (NaN when unparseable). */
function parseAmount(s: string): number {
  return Number(s.replace(/[,₹\s]/g, ""));
}

export function RecordPaymentModal({
  bookingId,
  bookingNo,
  balance,
  onClose,
  onRecorded,
}: {
  bookingId: string;
  bookingNo: string;
  balance: number;
  onClose: () => void;
  onRecorded: (amount: number) => void;
}) {
  const [amountStr, setAmountStr] = useState(String(Math.round(balance * 100) / 100));
  const [date, setDate] = useState(todayIST());
  const [method, setMethod] = useState<PaymentMethod>("upi");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const amount = parseAmount(amountStr);
  const amountOk = Number.isFinite(amount) && amount > 0;

  // Dialog semantics (same pattern as the public-proposal Overlay): focus
  // moves into the panel on open, Escape closes regardless of where focus is.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async () => {
    setError("");
    if (!amountOk) {
      setError("Amount must be a positive number.");
      return;
    }
    // client mirror of the DB overpayment guard (trigger is authoritative)
    if (amount > balance) {
      setError(
        `That's more than the remaining balance of ${formatMoney(balance)}.`,
      );
      return;
    }
    if (!date) {
      setError("Pick a payment date.");
      return;
    }
    setBusy(true);
    const res = await recordPayment({
      bookingId,
      amount,
      method,
      reference,
      paidAt: date,
      notes,
    });
    setBusy(false);
    if (res.ok) onRecorded(amount);
    else setError(res.error);
  };

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pay-modal-title"
        tabIndex={-1}
        className="max-h-full w-full overflow-y-auto max-w-[440px] rounded-tt bg-white p-5 shadow-tt-modal focus:outline-none"
      >
        <h2 id="pay-modal-title" className="mb-1.5 text-[17px] font-semibold">
          Record payment — {bookingNo}
        </h2>
        <p className="mb-3.5 text-tt-md text-tt-muted">
          Balance outstanding:{" "}
          <b className="font-semibold tabular-nums text-tt-ink">
            {formatMoney(balance)}
          </b>
          . Payments cannot exceed the booking total.
        </p>

        <div className="mb-3.5">
          <label htmlFor="pay-amount" className={FIELD_LABEL}>
            Amount (₹)
          </label>
          <input
            id="pay-amount"
            className={`${INPUT} font-semibold tabular-nums`}
            value={amountStr}
            onChange={(e) => setAmountStr(e.target.value)}
            inputMode="decimal"
            placeholder={String(balance)}
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="mb-3.5">
            <label htmlFor="pay-date" className={FIELD_LABEL}>
              Date
            </label>
            <input
              id="pay-date"
              type="date"
              className={INPUT}
              value={date}
              max={todayIST()}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="mb-3.5">
            <label htmlFor="pay-method" className={FIELD_LABEL}>
              Mode
            </label>
            <select
              id="pay-method"
              className={INPUT}
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
            >
              {(Object.keys(METHOD_LABEL) as PaymentMethod[]).map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABEL[m]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mb-3.5">
          <label htmlFor="pay-ref" className={FIELD_LABEL}>
            Reference
          </label>
          <input
            id="pay-ref"
            className={INPUT}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. UPI ref · NEFT UTR · cheque no."
          />
        </div>

        <div className="mb-3.5">
          <label htmlFor="pay-notes" className={FIELD_LABEL}>
            Note (optional)
          </label>
          <input
            id="pay-notes"
            className={INPUT}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. balance received before travel"
          />
        </div>

        {error && (
          <div className="mb-2 text-tt-caption font-semibold text-tt-red">
            {error}
          </div>
        )}

        <div className="mt-[18px] flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="gold" onClick={() => void submit()} disabled={busy || !amountOk}>
            {busy
              ? "Recording…"
              : `Record ${amountOk ? formatMoney(amount) : "payment"}`}
          </Button>
        </div>
      </div>
    </div>
  );
}
