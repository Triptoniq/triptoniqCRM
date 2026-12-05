"use client";

import { useState } from "react";
import Link from "next/link";
import { StatusChip, type Status } from "@/components/ui/StatusChip";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { LinkModal } from "../LinkModal";
import { issueLinks, type IssueLinksResult } from "../actions";
import {
  displayStatus,
  formatDate,
  formatMoney,
  STATUS_LABEL,
  type ProposalStatus,
} from "../format";
import type { BuilderItem } from "./Builder";

export type SentProposal = {
  id: string;
  proposal_no: string;
  title: string;
  destination: string | null;
  status: ProposalStatus;
  per_pax_price: number | null;
  pax: number | null;
  total_price: number | null;
  valid_until: string | null;
  sent_at: string | null;
  decided_at: string | null;
  decline_reason: string | null;
  member_name: string | null;
  enquiry_no: string | null;
  scenario_no: string | null;
  booking_no: string | null;
  view_count: number;
};

const FREEZE_REASON: Partial<Record<ProposalStatus, string>> = {
  sent: "This proposal was sent to the customer — content and pricing are frozen. To change anything, create a new draft.",
  viewed:
    "The customer has opened this proposal — content and pricing are frozen. To change anything, create a new draft.",
  accepted:
    "This proposal was accepted — it is permanently locked and its booking has been created.",
  declined: "This proposal was declined — it is permanently locked.",
  expired:
    "This proposal passed its validity date — content and pricing stay frozen. Duplicate as a new draft to revise.",
};

export function SentView({
  proposal: p,
  items,
  canWrite,
}: {
  proposal: SentProposal;
  items: BuilderItem[];
  canWrite: boolean;
}) {
  const [modal, setModal] = useState<Extract<IssueLinksResult, { ok: true }> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const st = displayStatus(p.status, p.valid_until);
  const canResend = canWrite && (p.status === "sent" || p.status === "viewed");

  const resend = async () => {
    setBusy(true);
    setError("");
    const res = await issueLinks(p.id);
    setBusy(false);
    if (res.ok) setModal(res);
    else setError(res.error);
  };

  const chip =
    st === "viewed" && p.view_count >= 2 ? (
      <StatusChip variant="gold">Viewed {p.view_count}×</StatusChip>
    ) : (
      <StatusChip status={STATUS_LABEL[st] as Status} />
    );

  return (
    <>
      <div className="mb-1.5 text-tt-sm text-tt-muted">
        <Link
          href="/proposals"
          className="font-semibold !text-tt-muted no-underline hover:!text-tt-navy hover:underline"
        >
          ← Proposals
        </Link>{" "}
        / {p.proposal_no}
      </div>
      <div className="mb-[18px]">
        <h1 className="text-tt-h1 font-semibold">
          {p.title} <span className="ml-1.5 align-[3px]">{chip}</span>
        </h1>
        <p className="mt-[2px] text-tt-md text-tt-muted">
          {p.proposal_no}
          {p.member_name ? ` · ${p.member_name}` : ""}
          {p.enquiry_no ? ` · from lead ${p.enquiry_no}` : ""}
          {p.scenario_no ? ` · calculator scenario ${p.scenario_no}` : ""}
        </p>
      </div>

      {/* freeze banner (mockup sentbar) */}
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-tt bg-tt-navy px-4 py-3 text-tt-md text-white">
        <span>
          ✉ {p.sent_at ? `Sent ${formatDate(p.sent_at)}` : "Not sent"}
          {p.decided_at ? ` · decided ${formatDate(p.decided_at)}` : ""}
        </span>
        <span className="ml-auto text-tt-sm text-[#C4CDDD]">
          {p.view_count > 0
            ? `Viewed ${p.view_count}×`
            : "Not yet opened"}
          {p.valid_until ? ` · valid until ${formatDate(p.valid_until)}` : ""}
        </span>
        <span className="basis-full text-tt-sm text-[#C4CDDD]">
          {FREEZE_REASON[st] ?? FREEZE_REASON[p.status]}
        </span>
      </div>

      {p.status === "accepted" && (
        <div className="mb-4 rounded-tt border border-tt-line bg-tt-green-soft px-4 py-3 text-tt-md text-[#157347]">
          ✓ Accepted{p.decided_at ? ` on ${formatDate(p.decided_at)}` : ""} —
          booking{" "}
          <b>{p.booking_no ?? "created"}</b> was created automatically.
        </div>
      )}
      {p.status === "declined" && (
        <div className="mb-4 rounded-tt border border-tt-line bg-tt-red-soft px-4 py-3 text-tt-md text-tt-red">
          Declined{p.decided_at ? ` on ${formatDate(p.decided_at)}` : ""}
          {p.decline_reason ? (
            <>
              {" "}
              — reason: <b>“{p.decline_reason}”</b>
            </>
          ) : (
            " — no reason given."
          )}
        </div>
      )}

      <div className="grid max-w-[1140px] grid-cols-[1fr_340px] items-start gap-4">
        <div>
          <Card title="Cover" className="mb-3.5">
            <div className="grid grid-cols-2 gap-3.5 text-tt-md">
              {[
                ["Customer", p.member_name ?? "—"],
                ["Destination", p.destination ?? "—"],
                ["Trip title", p.title],
                ["Valid until", formatDate(p.valid_until)],
              ].map(([k, v]) => (
                <div key={k}>
                  <div className="mb-[3px] text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase">
                    {k}
                  </div>
                  <div>{v}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card title="Line items" className="mb-3.5">
            {items.length === 0 ? (
              <p className="text-tt-md text-tt-muted">No line items.</p>
            ) : (
              <>
                {items.map((it, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between border-b border-tt-line-soft py-1.5 text-tt-md last:border-b-0"
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="grid h-[22px] w-[22px] place-items-center rounded-full bg-tt-gold-soft text-tt-xs font-bold text-tt-gold-ink">
                        {i + 1}
                      </span>
                      {it.description}
                      <span className="text-tt-sm text-tt-muted">
                        {it.quantity} × {formatMoney(it.unitPrice)}
                      </span>
                    </span>
                    <span className="font-mono text-tt-sm">
                      {formatMoney(
                        it.unitPrice === null ? null : it.quantity * it.unitPrice,
                      )}
                    </span>
                  </div>
                ))}
              </>
            )}
          </Card>

          <Card title="Pricing" className="mb-3.5">
            {p.scenario_no && (
              <div className="mb-2.5 text-tt-sm text-tt-muted">
                ∑ Pulled from calculator scenario <b>{p.scenario_no}</b> ·
                snapshot immutable since{" "}
                {p.sent_at ? formatDate(p.sent_at) : "send"}
              </div>
            )}
            <div className="flex justify-between border-t border-tt-line pt-2.5 text-tt-md">
              <span>Per person</span>
              <span className="font-mono">{formatMoney(p.per_pax_price)}</span>
            </div>
            <div className="mt-1.5 flex justify-between text-tt-md font-semibold">
              <span>Group total ({p.pax ?? "—"} pax)</span>
              <span className="font-mono text-[15px]">
                {formatMoney(p.total_price)}
              </span>
            </div>
            <div className="mt-2.5 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
              Pricing locked when the proposal was sent. To change the price,
              create a new draft.
            </div>
          </Card>
        </div>

        <div className="sticky top-0">
          <Card>
            <h3 className="mb-2 flex items-center justify-between font-display text-tt-h3 font-semibold">
              Summary {chip}
            </h3>
            {[
              ["CUSTOMER", p.member_name ?? "—"],
              ["PER PAX", formatMoney(p.per_pax_price)],
              ["GROUP TOTAL", formatMoney(p.total_price)],
              ["SENT", p.sent_at ? formatDate(p.sent_at) : "—"],
              ["VALID UNTIL", formatDate(p.valid_until)],
              [
                "VIEWS",
                p.view_count > 0 ? `${p.view_count}` : "Not yet opened",
              ],
              ...(p.booking_no ? [["BOOKING", p.booking_no]] : []),
            ].map(([k, v]) => (
              <div
                key={k}
                className="flex items-center justify-between border-b border-tt-line-soft py-2 text-[12.5px] last:border-b-0"
              >
                <span className="text-tt-caption font-semibold tracking-[0.05em] text-tt-muted">
                  {k}
                </span>
                <span className="font-semibold">{v}</span>
              </div>
            ))}
            {error && (
              <div className="mt-2.5 text-tt-caption font-semibold text-tt-red">
                {error}
              </div>
            )}
            {canResend && (
              <div className="mt-3.5 flex flex-col gap-2">
                <Button variant="gold" onClick={() => void resend()} disabled={busy}>
                  {busy ? "Minting…" : "Resend link"}
                </Button>
                <div className="text-tt-caption text-tt-muted">
                  Mints a fresh public link (old view links keep working until
                  they expire). The link is shown once.
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>

      {modal && (
        <LinkModal
          path={modal.path}
          proposalNo={modal.proposalNo}
          expiresAt={modal.expiresAt}
          memberPhone={modal.memberPhone}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}
