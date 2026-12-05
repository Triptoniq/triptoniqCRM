"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cancelBooking } from "../actions";

/** Cancellation (026; 053 credits an issued invoice first): reason + typed booking number to confirm. */
export function CancelBookingModal({
  bookingId,
  bookingNo,
  invoiceNo,
  hasPayments,
  onClose,
  onCancelled,
}: {
  bookingId: string;
  bookingNo: string;
  /** issued invoice: the cancel raises a full credit note against it (admins) */
  invoiceNo: string | null;
  hasPayments: boolean;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // same dialog behaviour as IssueInvoiceModal
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  const confirmed = typed.trim() === bookingNo;

  const submit = async () => {
    if (!reason.trim()) return setError("Give a reason for the cancellation.");
    if (!confirmed) return setError(`Type ${bookingNo} to confirm.`);
    setBusy(true);
    setError("");
    const res = await cancelBooking({ bookingId, reason });
    setBusy(false);
    if (res.ok) onCancelled();
    else setError(res.error);
  };

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-modal-title"
        tabIndex={-1}
        className="max-h-full w-full overflow-y-auto max-w-[480px] rounded-tt bg-white p-5 shadow-tt-modal focus:outline-none"
      >
        <h2 id="cancel-modal-title" className="mb-1.5 text-[17px] font-semibold">
          Cancel booking {bookingNo}?
        </h2>
        <p className="mb-3.5 text-tt-md text-tt-muted">
          {invoiceNo &&
            `A credit note with this reason reverses invoice ${invoiceNo} and gets the next number for this financial year. `}
          {hasPayments
            ? "This can't be undone. Payments already received stay on record and the booking is marked Refund due. Make the refund outside the app."
            : "This can't be undone. No payments, milestones or invoices can be added to a cancelled booking."}
        </p>

        <label htmlFor="cancel-reason" className="mb-1 block text-tt-caption font-semibold text-tt-muted">
          Reason
        </label>
        <textarea
          id="cancel-reason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (error) setError("");
          }}
          rows={3}
          maxLength={500}
          placeholder="e.g. Customer changed travel plans"
          className="mb-3 w-full rounded-tt-sm border border-tt-line px-3 py-2 text-tt-md text-tt-ink focus:border-tt-gold focus:outline-none"
        />

        <label htmlFor="cancel-confirm" className="mb-1 block text-tt-caption font-semibold text-tt-muted">
          Type <b className="text-tt-ink">{bookingNo}</b> to confirm
        </label>
        <input
          id="cancel-confirm"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            if (error) setError("");
          }}
          autoComplete="off"
          className="w-full rounded-tt-sm border border-tt-line px-3 py-2 text-tt-md text-tt-ink focus:border-tt-gold focus:outline-none"
        />

        {error && (
          <div role="alert" className="mt-3 text-tt-caption font-semibold text-tt-red">
            {error}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep booking
          </Button>
          <Button variant="danger" onClick={() => void submit()} disabled={busy || !confirmed}>
            {busy ? "Cancelling…" : "Cancel booking"}
          </Button>
        </div>
      </div>
    </div>
  );
}
