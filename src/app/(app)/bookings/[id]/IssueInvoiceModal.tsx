"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { previewInvoice, type PreviewLine } from "@/lib/invoices/preview";
import { issueInvoice } from "../../invoices/actions";
import { formatPaise } from "../format";

export type DraftInvoice = {
  id: string;
  intraState: boolean;
  tcs: { rate_percent: number; base: "taxable" | "incl_gst" } | null;
  lines: (PreviewLine & { description: string })[];
};

export function IssueInvoiceModal({
  draft,
  bookingId,
  onClose,
  onIssued,
}: {
  draft: DraftInvoice;
  bookingId: string;
  onClose: () => void;
  onIssued: (invoiceNo: string) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const p = previewInvoice(draft.lines, draft.intraState, draft.tcs);

  // same dialog behaviour as RecordPaymentModal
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

  const issue = async () => {
    setBusy(true);
    setError("");
    const res = await issueInvoice(draft.id, bookingId);
    setBusy(false);
    if (res.ok) onIssued(res.invoiceNo);
    else setError(res.error);
  };

  const rows: [string, number][] = [
    ["Taxable value", p.taxable],
    ...(draft.intraState
      ? ([["CGST", p.cgst], ["SGST", p.sgst]] as [string, number][])
      : ([["IGST", p.igst]] as [string, number][])),
    ...(p.tcs > 0 ? ([[`TCS ${draft.tcs?.rate_percent}%`, p.tcs]] as [string, number][]) : []),
    ...(p.passthrough > 0 ? ([["Pass-through", p.passthrough]] as [string, number][]) : []),
  ];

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
        aria-labelledby="issue-modal-title"
        tabIndex={-1}
        className="max-h-full w-full overflow-y-auto max-w-[480px] rounded-tt bg-white p-5 shadow-tt-modal focus:outline-none"
      >
        <h2 id="issue-modal-title" className="mb-1.5 text-[17px] font-semibold">
          Issue invoice?
        </h2>
        <p className="mb-3.5 text-tt-md text-tt-muted">
          Issuing assigns the next invoice number for this financial year and
          freezes the invoice. It can&apos;t be edited or deleted afterwards —
          corrections go through a credit note.
        </p>

        <table className="mb-3 w-full border-collapse text-tt-md">
          <tbody>
            {draft.lines.map((l, i) => (
              <tr key={i} className="border-b border-tt-line-soft">
                <td className="py-1.5">
                  {l.description}
                  <span className="ml-1.5 text-tt-caption text-tt-muted">
                    {l.is_passthrough ? "pass-through" : `GST ${l.gst_rate_percent ?? 0}%`}
                  </span>
                </td>
                <td className="py-1.5 text-right tabular-nums">{formatPaise(l.taxable_value)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {rows.map(([label, v]) => (
          <div key={label} className="flex justify-between py-[3px] text-tt-md text-tt-muted">
            <span>{label}</span>
            <span className="tabular-nums">{formatPaise(v)}</span>
          </div>
        ))}
        <div className="mt-1.5 flex justify-between border-t-2 border-tt-navy pt-2 text-[16px] font-bold">
          <span>Invoice total</span>
          <span className="tabular-nums">{formatPaise(p.total)}</span>
        </div>

        {error && (
          <div role="alert" className="mt-3 text-tt-caption font-semibold text-tt-red">
            {error}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="gold" onClick={() => void issue()} disabled={busy}>
            {busy ? "Issuing…" : "Issue invoice"}
          </Button>
        </div>
      </div>
    </div>
  );
}
