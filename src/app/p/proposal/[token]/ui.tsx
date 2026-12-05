/* Shared presentational pieces for the public proposal page.
   Pure markup — safe to import from both server and client components. */

// paise only when there are any: 6562.5 → "₹6,562.50", 26250 → "₹26,250"
export const inr = (n: number | string | null | undefined) =>
  n === null || n === undefined
    ? "—"
    : "₹" +
      Number(n).toLocaleString("en-IN", {
        minimumFractionDigits: Math.round(Number(n) * 100) % 100 === 0 ? 0 : 2,
        maximumFractionDigits: 2,
      });

// Parse as UTC midnight, render in Asia/Kolkata (UTC+5:30) — always the same
// calendar date, regardless of server timezone. The DB's expiry guard uses its
// own current_date; the ±1 day midnight-boundary disagreement is accepted.
export const fmtDate = (d: string | null | undefined) =>
  d
    ? new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      })
    : null;

/** Full-viewport scroll container + centered page column (mockup .page). */
export function Shell({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`customer-facing fixed inset-0 overflow-y-auto text-[16px] ${className}`}
      style={{
        background:
          "radial-gradient(900px 400px at 85% -10%, rgba(201,162,39,.10), transparent 60%)," +
          "radial-gradient(700px 500px at 10% 110%, rgba(27,42,74,.08), transparent 60%)," +
          "#EFEAE0",
      }}
    >
      <div className="mx-auto min-h-full w-full max-w-[520px] bg-white shadow-[0_0_0_1px_var(--color-tt-line),0_24px_60px_rgba(18,32,58,0.14)] md:my-10 md:min-h-0 md:overflow-hidden md:rounded-[22px]">
        {children}
      </div>
    </div>
  );
}

/** Navy gradient hero with gold sun disc + horizon line (mockup .hero). */
export function Hero({
  proposalNo,
  title,
  sub,
  muted = false,
  compact = false,
  label = "PROPOSAL",
  children,
}: {
  proposalNo?: string;
  /** kicker after "TRIPTONIQ ·" — the itinerary page reuses this hero */
  label?: string;
  title: string;
  sub?: React.ReactNode;
  muted?: boolean;
  compact?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <header
      className={`relative overflow-hidden px-6 pt-[26px] text-white ${
        compact ? "pb-[22px]" : "pb-[26px]"
      } ${muted ? "saturate-[.4]" : ""}`}
      style={{
        background:
          "radial-gradient(560px 300px at 88% -8%, rgba(201,162,39,.42), transparent 62%)," +
          "radial-gradient(420px 260px at -12% 108%, rgba(201,162,39,.20), transparent 60%)," +
          "radial-gradient(700px 420px at 50% 120%, #2C4370 0%, transparent 70%)," +
          "linear-gradient(158deg,#12203A 0%, #1B2A4A 46%, #2C4370 100%)",
      }}
    >
      {/* horizon line */}
      <div
        aria-hidden
        className="absolute right-0 bottom-16 left-0 h-px"
        style={{
          background:
            "linear-gradient(90deg,transparent,rgba(201,162,39,.55) 30%,rgba(201,162,39,.55) 70%,transparent)",
        }}
      />
      {/* sun disc */}
      <div
        aria-hidden
        className="absolute top-[30px] right-[30px] h-[52px] w-[52px] rounded-full opacity-90 shadow-[0_0_44px_14px_rgba(201,162,39,0.35)]"
        style={{
          background:
            "radial-gradient(circle at 38% 34%, #E9CD6E, var(--color-tt-gold) 65%)",
        }}
      />
      <div className="relative z-[1]">
        <div className="mb-[26px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/logo-wordmark-dark.svg"
            alt="TripToniq"
            className="block w-[200px]"
          />
        </div>
        <div
          className={`font-ui text-[11px] font-semibold tracking-[.18em] ${
            muted ? "text-[#B9A96E]" : "text-tt-gold"
          }`}
        >
          TRIPTONIQ · {label}{proposalNo ? ` ${proposalNo}` : ""}
        </div>
        <h1
          className={`mt-2.5 mb-1.5 max-w-[20ch] leading-[1.12] font-semibold ${
            compact ? "text-[26px]" : "text-[32px]"
          }`}
        >
          {title}
        </h1>
        {sub ? <div className="text-[14.5px] text-[#C9D2E2]">{sub}</div> : null}
        {children}
      </div>
    </header>
  );
}

/** Centered outcome body (mockup .state-body). */
export function StateBody({
  icon,
  tone,
  heading,
  children,
  refLine,
}: {
  icon: string;
  tone: "ok" | "sad" | "exp";
  heading: string;
  children?: React.ReactNode;
  refLine?: string;
}) {
  const tones = {
    ok: "bg-tt-green-soft text-tt-green",
    sad: "bg-tt-slate-soft text-tt-slate",
    exp: "bg-tt-amber-soft text-tt-amber",
  } as const;
  return (
    <div className="px-7 pt-14 pb-16 text-center">
      <div
        className={`mx-auto mb-[18px] grid h-16 w-16 place-items-center rounded-full text-[28px] ${tones[tone]}`}
      >
        {icon}
      </div>
      <h2 className="mb-2 text-2xl text-tt-navy">{heading}</h2>
      <div className="mx-auto max-w-[34ch] text-[14.5px] leading-[1.6] text-tt-muted">
        {children}
      </div>
      {refLine ? (
        <div className="mt-5 font-ui text-[12px] tracking-[.06em] text-tt-muted">
          {refLine}
        </div>
      ) : null}
    </div>
  );
}

/** Generic friendly failure screen — same for every failure mode. */
export function ErrorScreen() {
  return (
    <Shell>
      <Hero title="This link has expired" muted compact />
      <StateBody icon="⏳" tone="exp" heading="Proposal no longer available">
        <p>
          This proposal link has expired or is invalid. Prices and availability
          may have changed — ask us for a fresh quote and we&apos;ll re-check
          everything.
        </p>
      </StateBody>
      <FootBrand />
    </Shell>
  );
}

/** Branded footer (mockup .foot-brand). */
export function FootBrand({
  proposalNo,
  padBottom = false,
}: {
  proposalNo?: string;
  padBottom?: boolean;
}) {
  return (
    <div
      className={`px-6 pt-[22px] text-center font-ui text-[12px] leading-[1.7] text-tt-muted ${
        padBottom ? "pb-[130px]" : "pb-10"
      }`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo-full.svg"
        alt="TripToniq — Travel. Thrive. Transcend."
        className="mx-auto mb-2.5 block w-[130px]"
      />
      <b className="font-display text-tt-navy">TripToniq Pvt. Ltd.</b> · New
      Delhi
      {proposalNo ? (
        <>
          <br />
          Proposal {proposalNo}{" "}· This link is private to you — please
          don&apos;t forward.
        </>
      ) : null}
    </div>
  );
}
