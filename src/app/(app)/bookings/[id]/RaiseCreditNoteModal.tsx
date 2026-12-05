"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import {
  issueCreditNoteDraft,
  previewPartialCreditNote,
  raiseCreditNote,
  type CreditPreview,
} from "../../invoices/actions";
import { formatPaise } from "../format";

/** The live invoice's credit position (053), built by the booking page. */
export type CreditState = {
  creditNotes: { id: string; no: string }[];
  credited_total: number;
  has_tcs: boolean;
  /** GST lines only (Round off is never credited partially); amounts incl. GST */
  creditLines: { position: number; description: string; gross: number; credited: number }[];
};

const INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink tabular-nums placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

/** "34,000" / "34000.50" → number (NaN when unparseable); blank → 0. */
const parseAmount = (s: string) => (s.trim() ? Number(s.replace(/[,₹\s]/g, "")) : 0);

/**
 * Full: credits whatever is left on the invoice and cancels it.
 * Partial: an amount per line → Preview (the DB works out GST/TCS and saves a
 * draft) → Issue. The booking total drops by the credit.
 */
export function RaiseCreditNoteModal({
  invoice,
  bookingId,
  partialAllowed,
  onClose,
  onIssued,
}: {
  invoice: { id: string; invoice_no: string; grand_total: number } & CreditState;
  bookingId: string;
  /** partial credit notes need an active booking */
  partialAllowed: boolean;
  onClose: () => void;
  onIssued: (creditNoteNo: string) => void;
}) {
  const [mode, setMode] = useState<"full" | "partial">("full");
  const [reason, setReason] = useState("");
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<Extract<CreditPreview, { ok: true }> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const left = Math.round((invoice.grand_total - invoice.credited_total) * 100) / 100;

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

  // any edit invalidates the previewed figures
  const edited = () => {
    setPreview(null);
    if (error) setError("");
  };

  const run = async (fn: () => Promise<void>) => {
    if (!reason.trim()) return setError("Give a reason for the credit note.");
    setBusy(true);
    setError("");
    await fn();
    setBusy(false);
  };

  const issueFull = () =>
    run(async () => {
      const res = await raiseCreditNote(invoice.id, reason, bookingId);
      if (res.ok) onIssued(res.creditNoteNo);
      else setError(res.error);
    });

  const previewPartial = () =>
    run(async () => {
      const lines = invoice.creditLines.map((l) => ({
        position: l.position,
        amount: parseAmount(amounts[l.position] ?? ""),
      }));
      if (lines.some((l) => Number.isNaN(l.amount))) return setError("Amounts must be numbers.");
      const res = await previewPartialCreditNote(invoice.id, reason, lines);
      if (res.ok) setPreview(res);
      else setError(res.error);
    });

  const issuePartial = () =>
    run(async () => {
      if (!preview) return;
      const res = await issueCreditNoteDraft(preview.id, bookingId);
      if (res.ok) onIssued(res.creditNoteNo);
      else setError(res.error);
    });

  const tab = (m: "full" | "partial", label: string) => (
    <button
      type="button"
      aria-pressed={mode === m}
      disabled={busy || (m === "partial" && !partialAllowed)}
      onClick={() => {
        setMode(m);
        edited();
      }}
      className={`flex-1 rounded-tt-sm px-3 py-1.5 text-tt-md font-semibold disabled:opacity-50 ${
        mode === m ? "bg-tt-navy text-white" : "text-tt-navy"
      }`}
    >
      {label}
    </button>
  );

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
        aria-labelledby="cn-modal-title"
        tabIndex={-1}
        className="max-h-full w-full max-w-[520px] overflow-y-auto rounded-tt bg-white p-5 shadow-tt-modal focus:outline-none"
      >
        <h2 id="cn-modal-title" className="mb-3 text-[17px] font-semibold">
          Credit note against {invoice.invoice_no}
        </h2>

        <div className="mb-3.5 flex gap-1 rounded-tt-sm border border-tt-line p-1">
          {tab("full", "Full")}
          {tab("partial", "Partial")}
        </div>

        {mode === "full" ? (
          <>
            <p className="mb-3.5 text-tt-md text-tt-muted">
              {`This reverses ${invoice.credited_total > 0 ? "everything still left on" : ""} invoice ${invoice.invoice_no}${invoice.credited_total > 0 ? "" : " in full"} and marks it cancelled. The credit note gets the next number for this financial year and can't be edited or deleted afterwards. The booking can then be invoiced again.`}
            </p>
            <div className="mb-3 flex justify-between border-t-2 border-tt-red pt-2 text-[16px] font-bold">
              <span>Total credit</span>
              <span className="tabular-nums text-tt-red">−{formatPaise(left)}</span>
            </div>
          </>
        ) : (
          <>
            <p className="mb-3 text-tt-md text-tt-muted">
              {`Enter what to credit on each line, including GST${invoice.has_tcs ? " and TCS" : ""}. The booking total drops by the credit; if more has been paid, the booking shows Refund due.`}
            </p>
            <div className="mb-3 flex flex-col gap-2.5">
              {invoice.creditLines.map((l) => {
                const lineLeft = Math.max(0, Math.round((l.gross - l.credited) * 100) / 100);
                return (
                  <div key={l.position} className="flex items-center gap-3">
                    <label htmlFor={`cn-line-${l.position}`} className="min-w-0 flex-1 text-[13px]">
                      <span className="block truncate font-semibold">{l.description}</span>
                      <span className="text-tt-caption text-tt-muted">
                        {l.credited > 0
                          ? `${formatPaise(lineLeft)} left of ${formatPaise(l.gross)}`
                          : formatPaise(l.gross)}{" "}
                        incl. GST
                      </span>
                    </label>
                    <input
                      id={`cn-line-${l.position}`}
                      className={`${INPUT} w-[130px] text-right`}
                      inputMode="decimal"
                      placeholder="0"
                      disabled={busy || lineLeft === 0}
                      value={amounts[l.position] ?? ""}
                      onChange={(e) => {
                        setAmounts({ ...amounts, [l.position]: e.target.value });
                        edited();
                      }}
                    />
                  </div>
                );
              })}
            </div>
            {preview && (
              <div className="mb-3 text-[13px]">
                <div className="flex justify-between">
                  <span className="text-tt-muted">Taxable value</span>
                  <span className="tabular-nums">−{formatPaise(preview.taxable)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-tt-muted">GST</span>
                  <span className="tabular-nums">−{formatPaise(preview.gst)}</span>
                </div>
                {invoice.has_tcs && (
                  <div className="flex justify-between">
                    <span className="text-tt-muted">TCS</span>
                    <span className="tabular-nums">−{formatPaise(preview.tcs)}</span>
                  </div>
                )}
                <div className="mt-1.5 flex justify-between border-t-2 border-tt-red pt-2 text-[16px] font-bold">
                  <span>Total credit</span>
                  <span className="tabular-nums text-tt-red">−{formatPaise(preview.total)}</span>
                </div>
              </div>
            )}
          </>
        )}

        <label htmlFor="cn-reason" className="mb-1 block text-tt-caption font-semibold text-tt-muted">
          Reason (printed on the credit note)
        </label>
        <textarea
          id="cn-reason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            edited();
          }}
          rows={3}
          maxLength={500}
          placeholder={mode === "full" ? "e.g. Booking cancelled by customer" : "e.g. One passenger dropped"}
          className="w-full rounded-tt-sm border border-tt-line px-3 py-2 text-tt-md text-tt-ink focus:border-tt-gold focus:outline-none"
        />

        {error && (
          <div role="alert" className="mt-3 text-tt-caption font-semibold text-tt-red">
            {error}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {mode === "full" ? (
            <Button variant="gold" onClick={() => void issueFull()} disabled={busy}>
              {busy ? "Issuing…" : "Issue credit note"}
            </Button>
          ) : preview ? (
            <Button variant="gold" onClick={() => void issuePartial()} disabled={busy}>
              {busy ? "Issuing…" : `Issue credit note of ${formatPaise(preview.total)}`}
            </Button>
          ) : (
            <Button variant="gold" onClick={() => void previewPartial()} disabled={busy}>
              {busy ? "Working out GST…" : "Preview"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
