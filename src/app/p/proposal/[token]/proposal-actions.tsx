"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { respondProposal } from "./actions";
import {
  ErrorScreen,
  FootBrand,
  Hero,
  Shell,
  StateBody,
  inr,
} from "./ui";

type Summary = {
  proposalNo: string;
  title: string;
  destination: string | null;
  pax: number | null;
  total: number | null;
};

type Phase =
  | { name: "idle" }
  | { name: "accept-modal" }
  | { name: "decline-modal" }
  | { name: "accepted"; bookingNo: string }
  | { name: "declined" }
  | { name: "failed" };

const DECLINE_REASONS = [
  "Budget doesn't fit",
  "Dates don't work",
  "Chose another operator",
  "Plans changed / trip off",
  "Other",
];

export function ProposalActions({
  token,
  acceptNonce,
  declineNonce,
  summary,
}: {
  token: string;
  acceptNonce: string;
  declineNonce: string;
  summary: Summary;
}) {
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [consent, setConsent] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();

  const doAccept = () =>
    startTransition(async () => {
      const res = await respondProposal(
        token,
        acceptNonce,
        "accept",
        undefined,
        consent,
      );
      if (res.ok && res.result === "accepted") {
        setPhase({ name: "accepted", bookingNo: res.bookingNo });
      } else {
        setPhase({ name: "failed" });
      }
    });

  const doDecline = () =>
    startTransition(async () => {
      const joined = [reason, note.trim()].filter(Boolean).join(" — ");
      const res = await respondProposal(token, declineNonce, "decline", joined);
      if (res.ok && res.result === "declined") {
        setPhase({ name: "declined" });
      } else {
        setPhase({ name: "failed" });
      }
    });

  /* ---------- terminal states replace the whole viewport ---------- */
  if (phase.name === "failed") {
    return (
      <div className="fixed inset-0 z-[70]">
        <ErrorScreen />
      </div>
    );
  }
  if (phase.name === "accepted") {
    return (
      <div className="fixed inset-0 z-[70]">
        <Shell>
          <Hero proposalNo={summary.proposalNo} title={summary.title} compact />
          <StateBody
            icon="✓"
            tone="ok"
            heading="Proposal accepted"
            refLine={`REF ${summary.proposalNo} · BOOKING ${phase.bookingNo} · CONSENT RECORDED`}
          >
            <p>
              Thank you! Your booking{" "}
              <b className="text-tt-ink">{phase.bookingNo}</b> is confirmed. Our
              team will call you shortly with the advance payment link and next
              steps.
            </p>
          </StateBody>
          <FootBrand proposalNo={summary.proposalNo} />
        </Shell>
      </div>
    );
  }
  if (phase.name === "declined") {
    return (
      <div className="fixed inset-0 z-[70]">
        <Shell>
          <Hero proposalNo={summary.proposalNo} title={summary.title} compact />
          <StateBody icon="◦" tone="sad" heading="Proposal declined">
            <p>
              Thanks for letting us know. If plans change, we&apos;d love to put
              together a fresh itinerary for you — anytime.
            </p>
          </StateBody>
          <FootBrand proposalNo={summary.proposalNo} />
        </Shell>
      </div>
    );
  }

  return (
    <>
      {/* sticky action bar */}
      <div className="sticky bottom-0 z-50 flex gap-2.5 border-t border-tt-line bg-white/95 px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-[0_-8px_30px_rgba(18,32,58,0.10)] backdrop-blur-lg md:rounded-t-[14px]">
        <button
          type="button"
          onClick={() => setPhase({ name: "decline-modal" })}
          className="min-h-12 cursor-pointer rounded-[10px] border border-tt-line bg-white px-[18px] font-ui text-[15px] font-semibold text-tt-muted"
        >
          Decline
        </button>
        <button
          type="button"
          onClick={() => setPhase({ name: "accept-modal" })}
          className="min-h-12 flex-1 cursor-pointer rounded-[10px] bg-tt-gold px-[18px] font-ui text-[15px] font-semibold text-tt-navy shadow-[0_4px_14px_rgba(201,162,39,0.35)]"
        >
          Accept proposal
        </button>
      </div>

      {/* ---------- accept modal ---------- */}
      {phase.name === "accept-modal" && (
        <Overlay onClose={() => !pending && setPhase({ name: "idle" })}>
          <h2 className="mb-1 text-[20px] text-tt-navy">
            Accept this proposal?
          </h2>
          <div className="mb-3.5 font-ui text-[13px] text-tt-muted">
            A quick confirmation and our team takes it from here.
          </div>
          <div className="mb-3.5 rounded-[10px] border border-tt-line bg-tt-cream px-3.5 py-3 font-ui text-[13.5px]">
            <div className="flex justify-between py-[3px]">
              <span>
                {summary.title}
                {summary.destination ? ` · ${summary.destination}` : ""}
              </span>
            </div>
            {summary.pax ? (
              <div className="flex justify-between py-[3px] text-tt-muted">
                <span>
                  {summary.pax} traveller{summary.pax === 1 ? "" : "s"}
                </span>
              </div>
            ) : null}
            <div className="flex justify-between py-[3px]">
              <span>Group total</span>
              <b className="font-semibold tabular-nums">
                {inr(summary.total)}
              </b>
            </div>
          </div>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-3 font-ui text-[12.5px] leading-[1.55] text-[#6B5610]">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-[3px] h-4 w-4 shrink-0 cursor-pointer"
            />
            <span>
              I consent to TripToniq Pvt. Ltd. processing my personal data
              (name, contact, travel &amp; ID details) for booking and
              trip-servicing purposes, per the DPDP Act 2023 and the{" "}
              <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                Privacy Policy
              </a>
              . I can withdraw consent anytime.
            </span>
          </label>
          <div className="mt-4 flex justify-end gap-2.5">
            <button
              type="button"
              disabled={pending}
              onClick={() => setPhase({ name: "idle" })}
              className="min-h-11 cursor-pointer rounded-tt-sm border border-tt-line bg-white px-4 font-ui text-[14px] font-semibold text-tt-muted"
            >
              Not yet
            </button>
            <button
              type="button"
              disabled={!consent || pending}
              onClick={doAccept}
              className="min-h-11 cursor-pointer rounded-tt-sm bg-tt-gold px-4 font-ui text-[14px] font-semibold text-tt-navy disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? "Confirming…" : "Accept & confirm"}
            </button>
          </div>
        </Overlay>
      )}

      {/* ---------- decline modal ---------- */}
      {phase.name === "decline-modal" && (
        <Overlay onClose={() => !pending && setPhase({ name: "idle" })}>
          <h2 className="mb-1 text-[20px] text-tt-navy">
            Decline this proposal?
          </h2>
          <div className="mb-3.5 font-ui text-[13px] text-tt-muted">
            No hard feelings — a reason helps us do better (optional).
          </div>
          <div className="mb-3 font-ui">
            <label
              htmlFor="pp-reason"
              className="mb-1 block text-[12px] font-semibold text-tt-muted"
            >
              Reason (optional)
            </label>
            <select
              id="pp-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2.5 text-[14px]"
            >
              <option value="">Choose a reason…</option>
              {DECLINE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div className="font-ui">
            <label
              htmlFor="pp-note"
              className="mb-1 block text-[12px] font-semibold text-tt-muted"
            >
              Anything else?
            </label>
            <textarea
              id="pp-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Tell us more (optional)"
              className="w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2.5 text-[14px]"
            />
          </div>
          <div className="mt-4 flex justify-end gap-2.5">
            <button
              type="button"
              disabled={pending}
              onClick={() => setPhase({ name: "idle" })}
              className="min-h-11 cursor-pointer rounded-tt-sm border border-tt-line bg-white px-4 font-ui text-[14px] font-semibold text-tt-muted"
            >
              Keep proposal
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={doDecline}
              className="min-h-11 cursor-pointer rounded-tt-sm bg-tt-red px-4 font-ui text-[14px] font-semibold text-white disabled:opacity-50"
            >
              {pending ? "Sending…" : "Decline proposal"}
            </button>
          </div>
        </Overlay>
      )}
    </>
  );
}

function Overlay({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        className="w-full max-w-[420px] rounded-tt bg-white p-5 shadow-tt-modal focus:outline-none"
      >
        {children}
      </div>
    </div>
  );
}
