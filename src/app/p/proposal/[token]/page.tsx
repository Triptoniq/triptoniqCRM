import type { Metadata } from "next";
import { createPublicClient } from "@/lib/supabase/public";
import { ProposalActions } from "./proposal-actions";
import {
  ErrorScreen,
  FootBrand,
  Hero,
  Shell,
  StateBody,
  fmtDate,
  inr,
} from "./ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "TripToniq — Your Trip Proposal",
  robots: { index: false, follow: false },
};

type PublicItem = {
  position: number;
  description: string;
  quantity: number | null;
  unit_price: number | null;
  amount: number | null;
};

type PublicProposal = {
  proposal_no: string;
  title: string;
  destination: string | null;
  status: "sent" | "viewed" | "accepted" | "declined" | "expired";
  pricing_snapshot: unknown;
  per_pax_price: number | null;
  pax: number | null;
  total_price: number | null;
  valid_until: string | null;
  items: PublicItem[];
};

export default async function PublicProposalPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ a?: string; d?: string }>;
}) {
  const { token } = await params;
  const { a: acceptNonce, d: declineNonce } = await searchParams;

  const supabase = createPublicClient();
  const { data, error } = await supabase.rpc("public_get_proposal", {
    p_token: token,
  });

  // Every failure mode (bad token, expired, revoked, rate-limited) collapses
  // into one generic friendly screen — never leak which.
  if (error || !data) return <ErrorScreen />;
  const prop = data as unknown as PublicProposal;

  /* ---------- already-decided outcomes ---------- */
  if (prop.status === "accepted") {
    return (
      <Shell>
        <Hero proposalNo={prop.proposal_no} title={prop.title} compact />
        <StateBody
          icon="✓"
          tone="ok"
          heading="Proposal accepted"
          refLine={`REF ${prop.proposal_no} · ACCEPTED`}
        >
          <p>
            Thank you! This proposal has been accepted and your booking is
            confirmed. Our team will be in touch with the payment link and next
            steps.
          </p>
        </StateBody>
        <FootBrand proposalNo={prop.proposal_no} />
      </Shell>
    );
  }
  if (prop.status === "declined") {
    return (
      <Shell>
        <Hero proposalNo={prop.proposal_no} title={prop.title} compact />
        <StateBody
          icon="◦"
          tone="sad"
          heading="Proposal declined"
          refLine={`REF ${prop.proposal_no} · DECLINED`}
        >
          <p>
            Thanks for letting us know. If plans change, we&apos;d love to put
            together a fresh itinerary for you — anytime.
          </p>
        </StateBody>
        <FootBrand proposalNo={prop.proposal_no} />
      </Shell>
    );
  }
  if (prop.status === "expired") {
    return <ErrorScreen />;
  }

  /* ---------- live proposal ---------- */
  const validTill = fmtDate(prop.valid_until);
  const canRespond = Boolean(acceptNonce && declineNonce);

  return (
    <Shell>
      <Hero
        proposalNo={prop.proposal_no}
        title={prop.title}
        sub={prop.destination ?? undefined}
      >
        {prop.pax ? (
          <div className="mt-5 flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-tt-pill border border-white/15 bg-white/10 px-3 py-[5px] font-ui text-[12.5px] font-medium text-[#E8ECF4]">
              <b className="font-semibold text-white">
                {prop.pax} traveller{prop.pax === 1 ? "" : "s"}
              </b>
            </span>
          </div>
        ) : null}
        {validTill ? (
          <div className="mt-3.5 font-ui text-[12px] text-[#AEB9CF]">
            Prices valid till{" "}
            <b className="font-semibold text-tt-gold">{validTill}</b>
          </div>
        ) : null}
      </Hero>

      {/* items */}
      {prop.items.length > 0 ? (
        <section className="border-b border-tt-line-soft px-6 py-6">
          <h5 className="mb-3.5 font-ui text-[11px] font-bold tracking-[.14em] text-tt-muted">
            WHAT&apos;S INCLUDED
          </h5>
          {/* inclusions only: the customer buys the package price below, so
              item amounts (which exclude margin and GST) stay internal */}
          {prop.items.map((it) => (
            <div
              key={it.position}
              className="flex items-start justify-between gap-4 border-b border-dashed border-tt-line-soft py-3 first:pt-0.5 last:border-b-0 last:pb-0"
            >
              <b className="block text-[14.5px] font-semibold">
                {it.description}
              </b>
              {it.quantity !== null && Number(it.quantity) !== 1 ? (
                <span className="font-ui text-[13px] text-tt-muted tabular-nums">
                  × {Number(it.quantity)}
                </span>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {/* pricing */}
      <section className="border-b border-tt-line-soft px-6 py-6">
        <h5 className="mb-3.5 font-ui text-[11px] font-bold tracking-[.14em] text-tt-muted">
          PRICING
        </h5>
        <div className="rounded-tt border border-tt-line bg-tt-cream px-[18px] pt-[18px] pb-4">
          {prop.per_pax_price !== null ? (
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[36px] font-semibold tracking-[-0.01em] text-tt-navy">
                {inr(prop.per_pax_price)}
              </span>
              <span className="font-ui text-[13px] font-medium text-tt-muted">
                per person
              </span>
            </div>
          ) : null}
          <div className="mt-3 border-t border-tt-line pt-1.5 font-ui">
            {prop.per_pax_price !== null && prop.pax ? (
              <div className="flex justify-between py-[7px] text-[14px]">
                <span>
                  {inr(prop.per_pax_price)} × {prop.pax} traveller
                  {prop.pax === 1 ? "" : "s"}
                </span>
                <span className="font-semibold tabular-nums">
                  {inr(prop.total_price)}
                </span>
              </div>
            ) : null}
            <div className="mt-1.5 flex justify-between border-t-2 border-tt-navy pt-[11px] text-[17px] font-bold">
              <span>Group total</span>
              <span className="tabular-nums">{inr(prop.total_price)}</span>
            </div>
          </div>
          {validTill ? (
            <div className="mt-3.5 font-ui text-[12.5px] leading-[1.55] text-tt-muted">
              <b className="text-tt-ink">Validity:</b>{" "}prices &amp; availability
              held till{" "}{validTill}. Pricing locked once accepted.
            </div>
          ) : null}
        </div>
      </section>

      <FootBrand proposalNo={prop.proposal_no} padBottom={canRespond} />

      {canRespond ? (
        <ProposalActions
          token={token}
          acceptNonce={acceptNonce!}
          declineNonce={declineNonce!}
          summary={{
            proposalNo: prop.proposal_no,
            title: prop.title,
            destination: prop.destination,
            pax: prop.pax,
            total: prop.total_price,
          }}
        />
      ) : null}
    </Shell>
  );
}
