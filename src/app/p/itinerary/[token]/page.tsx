import type { Metadata } from "next";
import { createPublicClient } from "@/lib/supabase/public";
import { dayDate, itineraryDayCount, tripDays } from "@/app/(app)/trips/format";
import { FootBrand, Hero, Shell, StateBody, fmtDate } from "../../proposal/[token]/ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "TripToniq — Your Itinerary",
  robots: { index: false, follow: false },
};

type PublicItem = {
  day_no: number;
  kind: string;
  time_text: string | null;
  title: string;
  details: string | null;
  vendor_name: string | null;
};
type PublicItinerary = {
  name: string;
  destination: string | null;
  start_date: string | null;
  end_date: string | null;
  items: PublicItem[];
};

const KIND_ICON: Record<string, string> = { stay: "🏨", transport: "🚐", activity: "⭐", meal: "🍽", other: "•" };

export default async function PublicItineraryPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { data, error } = await createPublicClient().rpc("public_get_itinerary", { p_token: token });

  // bad / expired / revoked / rate-limited / cancelled all look the same
  if (error || !data)
    return (
      <Shell>
        <Hero label="ITINERARY" title="This link has expired" muted compact />
        <StateBody icon="⏳" tone="exp" heading="Itinerary no longer available">
          <p>This itinerary link has expired or was replaced. Ask us for the latest version.</p>
        </StateBody>
        <FootBrand />
      </Shell>
    );

  const it = data as unknown as PublicItinerary;
  const days = tripDays(it.start_date, it.end_date);
  const count = itineraryDayCount(days, it.items);
  const dates = it.start_date
    ? `${fmtDate(it.start_date)}${it.end_date ? ` – ${fmtDate(it.end_date)}` : ""}`
    : null;

  return (
    <Shell>
      <Hero
        label="ITINERARY"
        title={it.name}
        sub={[it.destination, dates, days ? `${days} day${days === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}
      />
      <main className="px-6 py-6">
        {it.items.length === 0 ? (
          <p className="text-[14.5px] text-tt-muted">Your day-by-day plan is being prepared. Check back soon.</p>
        ) : (
          Array.from({ length: count }, (_, i) => {
            const items = it.items.filter((x) => x.day_no === i + 1);
            return (
              <section key={i} className="mb-6 last:mb-0">
                <h2 className="mb-2 font-ui text-[11px] font-bold tracking-[.14em] text-tt-muted">
                  DAY {i + 1}
                  {it.start_date ? ` · ${dayDate(it.start_date, i + 1).toUpperCase()}` : ""}
                </h2>
                {items.length === 0 ? (
                  <p className="text-[14px] text-tt-muted">Free day — at leisure.</p>
                ) : (
                  <ol className="border-l-2 border-tt-gold-soft">
                    {items.map((x, j) => (
                      <li key={j} className="relative mb-3 pl-4 last:mb-0">
                        <div className="text-[14.5px] leading-[1.45]">
                          <span aria-hidden className="mr-1.5">{KIND_ICON[x.kind] ?? "•"}</span>
                          {x.time_text && <span className="mr-1.5 font-ui text-[13px] text-tt-muted tabular-nums">{x.time_text}</span>}
                          <b className="font-semibold">{x.title}</b>
                        </div>
                        {x.vendor_name && <div className="font-ui text-[13px] text-tt-muted">{x.vendor_name}</div>}
                        {x.details && <div className="font-ui text-[13px] leading-[1.5] whitespace-pre-wrap text-tt-muted">{x.details}</div>}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            );
          })
        )}
      </main>
      <FootBrand />
    </Shell>
  );
}
