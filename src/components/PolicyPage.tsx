import Link from "next/link";
import { FootBrand, Hero, Shell, fmtDate } from "@/app/p/proposal/[token]/ui";
import type { Policy } from "@/lib/policies";

/** Public policy page (/privacy, /terms): same customer-facing shell as proposals. */
export function PolicyPage({ policy, other }: { policy: Policy; other: { href: string; label: string } }) {
  return (
    <Shell>
      <Hero label="POLICY" title={policy.title} sub={`Last updated ${fmtDate(policy.updated)} · version ${policy.version}`} compact />
      <main className="px-6 py-6 font-ui text-[14.5px] leading-[1.65] text-tt-ink">
        {policy.draft && (
          <p className="mb-5 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[13px] text-[#6B5610]">
            <b>Draft</b> — this text is awaiting legal review and may change.
          </p>
        )}
        <p className="mb-5">{policy.intro}</p>
        {policy.sections.map((s) => (
          <section key={s.heading} className="mb-5">
            <h2 className="mb-1.5 font-display text-[17px] font-semibold text-tt-navy">{s.heading}</h2>
            {s.body.length === 1 ? (
              <p>{s.body[0]}</p>
            ) : (
              <ul className="list-disc space-y-1 pl-5">
                {s.body.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
        <p className="text-[13px] text-tt-muted">
          See also our{" "}
          <Link href={other.href} className="font-semibold text-tt-navy underline">
            {other.label}
          </Link>
          .
        </p>
      </main>
      <FootBrand />
    </Shell>
  );
}
