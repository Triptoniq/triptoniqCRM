"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { formatDate, waDigits } from "./format";

/**
 * Shown exactly once after tokens are minted — the raw link is never stored,
 * so closing this modal is the last time anyone sees it.
 */
export function LinkModal({
  path,
  proposalNo,
  expiresAt,
  memberPhone,
  onClose,
}: {
  path: string;
  proposalNo: string;
  expiresAt: string;
  memberPhone: string | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const url =
    typeof window === "undefined" ? path : `${window.location.origin}${path}`;
  const digits = waDigits(memberPhone);
  const waHref = digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(
        `Your TripToniq proposal ${proposalNo} is ready — view and respond here: ${url}`,
      )}`
    : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable — user can select the input text */
    }
  };

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-modal-title"
        className="max-h-full w-full overflow-y-auto max-w-[520px] rounded-tt bg-white p-5 shadow-tt-modal"
      >
        <h2 id="link-modal-title" className="mb-1.5 text-[17px] font-semibold">
          Public link for {proposalNo}
        </h2>
        <p className="mb-3.5 text-tt-md text-tt-muted">
          <b className="text-tt-red">This link is shown once.</b> Only a hash is
          stored — copy it now and share it with the customer. Link expires{" "}
          {formatDate(expiresAt)}.
        </p>
        <div className="mb-1 flex gap-1.5">
          <input
            readOnly
            value={url}
            aria-label="Public proposal link"
            onFocus={(e) => e.currentTarget.select()}
            className="flex-1 rounded-tt-sm border border-tt-line bg-white px-3 py-2 font-mono text-[11.5px] text-tt-ink focus:border-tt-gold focus:outline-none"
          />
          <Button variant="ghost" size="sm" onClick={copy}>
            {copied ? "✓ Copied" : "Copy"}
          </Button>
        </div>
        <div className="mb-3.5 text-tt-caption text-tt-muted">
          Reusable view token · accept/decline are single-use nonces
        </div>
        <div className="flex justify-end gap-2">
          {waHref && (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-tt-sm border border-tt-line bg-white px-4 py-[9px] font-ui text-tt-md font-semibold text-tt-navy hover:brightness-108"
            >
              Send on WhatsApp (wa.me)
            </a>
          )}
          <Button variant="gold" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}
