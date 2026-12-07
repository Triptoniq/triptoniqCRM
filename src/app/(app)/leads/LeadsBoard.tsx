"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { StatusChip } from "@/components/ui/StatusChip";
import { CsvParseError, parseCsv } from "@/lib/csv";
import { matchesSearch } from "@/lib/lead-search";
import {
  buildPayload,
  defaultTarget,
  destinationFromFilename,
  TARGET_LABELS,
  type MapTarget,
} from "@/lib/lead-import";
import { formatPaise, todayIST } from "../bookings/format";
import { initials } from "../customers/format";
import {
  assignEnquiry,
  importEnquiries,
  quickAddEnquiry,
  resolveReview,
  updateEnquiryStatus,
  type ActionResult,
  type EnquiryStatus,
  type ImportRowPayload,
} from "./actions";

// ---------------------------------------------------------------- types

export type EnquiryRow = {
  id: string;
  enquiry_no: string;
  member_id: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  source: string;
  meta: Record<string, string>;
  destination_interest: string | null;
  budget: number | null;
  pax: number | null;
  travel_type: "FIT" | "GIT" | null;
  status: EnquiryStatus;
  lost_reason: string | null;
  owner_profile_id: string | null;
  created_at: string;
  updated_at: string;
  won_at: string | null;
  last_update_on: string | null;
  last_update_note: string | null;
  next_follow_up_on: string | null;
  owner: { name: string } | null;
};

export type ReviewRow = {
  id: string;
  enquiry_id: string;
  candidate_member_id: string | null;
  reason: string;
  detail: string | null;
  created_at: string;
  candidate: {
    id: string;
    member_no: string;
    name: string;
    phone: string;
    email: string | null;
    created_at: string;
  } | null;
};

type Toast = { id: number; message: string; tone: "ok" | "warn" | "err" };

// ---------------------------------------------------------------- helpers

/** Cards drawn per column before "Show more": thousands of cards freeze the page. */
const PER_COL = 50;

const COLUMNS: { status: EnquiryStatus; title: string }[] = [
  { status: "new", title: "NEW" },
  { status: "contacted", title: "CONTACTED" },
  { status: "quoted", title: "QUOTED" },
  { status: "won", title: "WON · 90 DAYS" },
  { status: "lost", title: "LOST · 90 DAYS" },
];

const SOURCE_LABEL: Record<string, string> = {
  meta_lead_ads: "Meta Lead Ad",
  whatsapp: "WhatsApp",
  referral: "Referral",
  walk_in: "Walk-in",
  website: "Website",
  other: "Other",
};
const SOURCE_VARIANT: Record<string, "navy" | "green" | "gold" | "slate"> = {
  meta_lead_ads: "navy",
  whatsapp: "green",
  referral: "gold",
  walk_in: "slate",
  website: "slate",
  other: "slate",
};

function formatLakh(n: number) {
  return `₹${(n / 100000).toFixed(1)}L`;
}
function daysBetween(iso: string) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}
function stageAge(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return "in stage just now";
  if (hours < 24) return `in stage ${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  return `in stage ${days} day${days === 1 ? "" : "s"}`;
}
function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
  });
}
function metaTip(meta: Record<string, string>) {
  const parts: string[] = [];
  const platform = meta.platform ? `Meta/${meta.platform}` : "Meta";
  parts.push(platform);
  if (meta.campaign_name) parts.push(meta.campaign_name);
  if (meta.ad_name) parts.push(meta.ad_name);
  return parts.length > 1 ? parts.join(" · ") : null;
}

// shared input styling (design-system §6.5)
const inputCls =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 font-ui text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";
const selectChevron = {
  backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8'%3E%3Cpath d='M1 1l5 5 5-5' stroke='%236B7280' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E")`,
  backgroundRepeat: "no-repeat",
  backgroundPosition: "right 12px center",
} as const;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-3.5">
      <label className="mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase">
        {label}
      </label>
      {children}
    </div>
  );
}

function TipChip({
  variant,
  tip,
  flip,
  children,
}: {
  variant: "navy" | "green" | "gold" | "slate";
  tip: string;
  flip: boolean;
  children: React.ReactNode;
}) {
  const [show, setShow] = useState(false);
  const bg = {
    navy: "bg-tt-navy-soft text-tt-navy",
    green: "bg-tt-green-soft text-tt-green",
    gold: "bg-tt-gold-soft text-tt-gold-ink",
    slate: "bg-tt-slate-soft text-tt-slate",
  }[variant];
  return (
    <span
      role="button"
      tabIndex={0}
      data-tip={tip}
      onClick={(e) => {
        e.stopPropagation();
        setShow((s) => !s);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setShow((s) => !s);
        }
      }}
      onMouseLeave={() => setShow(false)}
      className={`relative inline-block cursor-help rounded-tt-pill px-[9px] py-[2px] text-tt-xs font-semibold ${bg} after:pointer-events-none after:absolute after:bottom-[calc(100%+6px)] after:z-30 after:w-max after:max-w-[210px] after:rounded-[6px] after:bg-tt-navy after:px-[9px] after:py-[5px] after:text-[10.5px] after:font-medium after:whitespace-normal after:text-white after:opacity-0 after:shadow-tt-pop after:transition-opacity after:content-[attr(data-tip)] hover:after:opacity-100 ${
        flip ? "after:right-0 after:left-auto" : "after:left-0"
      } ${show ? "after:opacity-100" : ""}`}
    >
      {children}
    </span>
  );
}


// ---------------------------------------------------------------- component

const CC_OPTIONS = [
  "+91 🇮🇳", "+971 🇦🇪", "+1 🇺🇸", "+44 🇬🇧", "+65 🇸🇬", "+966 🇸🇦", "+974 🇶🇦",
  "+965 🇰🇼", "+973 🇧🇭", "+968 🇴🇲", "+61 🇦🇺", "+64 🇳🇿", "+49 🇩🇪", "+33 🇫🇷",
  "+39 🇮🇹", "+34 🇪🇸", "+81 🇯🇵", "+66 🇹🇭", "+60 🇲🇾", "+94 🇱🇰", "+977 🇳🇵",
  "+880 🇧🇩",
];

const SOURCE_OPTIONS = [
  ["whatsapp", "WhatsApp"],
  ["meta_lead_ads", "Meta Lead Ad"],
  ["referral", "Referral"],
  ["walk_in", "Walk-in"],
] as const;

export function LeadsBoard({
  enquiries,
  reviews,
  meId,
  canWrite,
}: {
  enquiries: EnquiryRow[];
  reviews: ReviewRow[];
  meId: string;
  /** false for read-only roles (hr) — their writes would 0-row under RLS */
  canWrite: boolean;
}) {
  const todayIst = todayIST();
  // `items` is optimistic (drag/status writes roll back on failure), so it
  // must re-sync when the server sends a fresh list. Adjusting state during
  // render is the supported pattern; an effect here cascades a render.
  const [items, setItems] = useState(enquiries);
  const [syncedFrom, setSyncedFrom] = useState(enquiries);
  if (syncedFrom !== enquiries) {
    setSyncedFrom(enquiries);
    setItems(enquiries);
  }

  const [search, setSearch] = useState("");
  const [shown, setShown] = useState<Partial<Record<EnquiryStatus, number>>>({});
  const [sourceFilter, setSourceFilter] = useState<"all" | "meta_lead_ads" | "whatsapp" | "referral">("all");
  const [staleOnly, setStaleOnly] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);

  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const [notSeeded, setNotSeeded] = useState(false);
  const [pending, startTransition] = useTransition();

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [reviewFor, setReviewFor] = useState<string | null>(null);
  const [lostPromptFor, setLostPromptFor] = useState<string | null>(null);

  function toast(message: string, tone: Toast["tone"] = "ok") {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }
  function handleResult(r: ActionResult) {
    if (r.ok) toast(r.message, r.tone);
    else {
      if (r.notSeeded) setNotSeeded(true);
      toast(r.error, "err");
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setQuickAddOpen(false);
        setImportOpen(false);
        setReviewFor(null);
        setLostPromptFor(null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const reviewsByEnquiry = useMemo(() => {
    const map = new Map<string, ReviewRow[]>();
    for (const r of reviews) {
      const list = map.get(r.enquiry_id) ?? [];
      list.push(r);
      map.set(r.enquiry_id, list);
    }
    return map;
  }, [reviews]);

  const filtered = items.filter((e) => {
    if (sourceFilter !== "all" && e.source !== sourceFilter) return false;
    if (mineOnly && e.owner_profile_id !== meId) return false;
    if (
      staleOnly &&
      !(["new", "contacted", "quoted"].includes(e.status) && daysBetween(e.updated_at) >= 5)
    )
      return false;
    return matchesSearch(e, search);
  });

  const openItems = items.filter((e) => !["won", "lost"].includes(e.status));
  const pipeline = openItems.reduce((s, e) => s + (e.budget ?? 0), 0);
  const dupCount = reviewsByEnquiry.size;

  function colSum(status: EnquiryStatus, cards: EnquiryRow[]) {
    if (status === "lost") return "all time";
    if (status === "won") {
      const now = new Date();
      const sum = cards
        .filter((c) => {
          if (!c.won_at) return false;
          const d = new Date(c.won_at);
          return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
        })
        .reduce((s, c) => s + (c.budget ?? 0), 0);
      return `${formatLakh(sum)} this month`;
    }
    const sum = cards.reduce((s, c) => s + (c.budget ?? 0), 0);
    return `${formatLakh(sum)} ${status === "quoted" ? "quoted" : "potential"}`;
  }

  // ---- drag & drop (mockup implies drag: cursor-grab kanban cards)
  const dragId = useRef<string | null>(null);
  function moveCard(id: string, status: EnquiryStatus, lostReason?: string) {
    const prev = items;
    setItems((list) =>
      list.map((i) =>
        i.id === id
          ? {
              ...i,
              status,
              lost_reason: status === "lost" ? (lostReason?.trim() || null) : i.lost_reason,
              updated_at: new Date().toISOString(),
            }
          : i,
      ),
    );
    startTransition(async () => {
      const r = await updateEnquiryStatus(id, status, lostReason);
      if (!r.ok) {
        setItems(prev);
        handleResult(r);
      }
    });
  }
  function dropTo(status: EnquiryStatus) {
    const id = dragId.current;
    dragId.current = null;
    if (!id || !canWrite) return;
    const card = items.find((i) => i.id === id);
    if (!card || card.status === status) return;
    if (status === "lost") {
      // mockup's lost · "reason" pattern — prompt for an optional reason first
      setLostPromptFor(id);
      return;
    }
    moveCard(id, status);
  }

  const fchip = (on: boolean) =>
    `cursor-pointer rounded-tt-pill border px-3 py-[5px] font-ui text-tt-sm font-semibold ${
      on
        ? "border-tt-navy bg-tt-navy text-white"
        : "border-tt-line bg-white text-tt-muted hover:border-tt-navy hover:text-tt-navy"
    }`;

  return (
    <>
      {/* page header */}
      <div className="mb-[18px] flex items-center justify-between gap-3">
        <div>
          <h1 className="text-tt-h1 font-semibold">Leads</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {openItems.length} open · {formatLakh(pipeline)} pipeline
            {dupCount > 0 &&
              ` · ${dupCount} possible duplicate${dupCount === 1 ? "" : "s"} to review`}
          </p>
        </div>
        {canWrite && (
          <Button variant="gold" onClick={() => setQuickAddOpen(true)}>
            + New lead
          </Button>
        )}
      </div>

      {notSeeded && (
        <div className="mb-3.5 rounded-[10px] border border-[#EDD9B4] bg-tt-amber-soft px-3.5 py-2.5 text-[12.5px] font-semibold text-tt-amber">
          ID sequences not seeded yet — Super Admin must seed in Settings before
          leads can be created.
        </div>
      )}

      {/* toolbar */}
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <div className="relative w-full sm:w-[260px]">
          <span className="absolute top-1/2 left-2.5 -translate-y-1/2 text-tt-md text-tt-muted">
            ⌕
          </span>
          <input data-guard-ignore
            className={`${inputCls} pl-[30px]`}
            aria-label="Filter leads"
            placeholder="Filter leads…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button className={fchip(sourceFilter === "all")} onClick={() => setSourceFilter("all")}>
            All sources
          </button>
          <button className={fchip(sourceFilter === "meta_lead_ads")} onClick={() => setSourceFilter("meta_lead_ads")}>
            Meta ads
          </button>
          <button className={fchip(sourceFilter === "whatsapp")} onClick={() => setSourceFilter("whatsapp")}>
            WhatsApp
          </button>
          <button className={fchip(sourceFilter === "referral")} onClick={() => setSourceFilter("referral")}>
            Referral
          </button>
          <button className={fchip(staleOnly)} onClick={() => setStaleOnly((s) => !s)}>
            ⚑ Stale
          </button>
          <button className={fchip(mineOnly)} onClick={() => setMineOnly((m) => !m)}>
            Mine only
          </button>
        </div>
        <div className="flex-1" />
        {canWrite && (
          <Button variant="ghost" onClick={() => setImportOpen(true)}>
            ⇪ Import CSV
          </Button>
        )}
      </div>

      {items.length === 0 && (
        <div className="mb-4 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
          How this flows: 1) Capture enquiries — “+ New lead” for WhatsApp
          walk-ins, “Import CSV” for Meta Lead Ads exports. 2) Drag cards across
          the pipeline as you contact, quote and win them.
        </div>
      )}

      {/* kanban */}
      {/* phones: one stage per ~screen, swiped sideways; md+: all 5 side by side */}
      <div className="-mx-4 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-5 md:overflow-visible md:px-0 md:pb-0">
        {COLUMNS.map(({ status, title }, colIdx) => {
          const cards = filtered.filter((e) => e.status === status);
          const flip = colIdx >= COLUMNS.length - 2;
          return (
            <div
              key={status}
              className="w-[85%] shrink-0 snap-start rounded-[10px] bg-[#F4F0E6] p-2.5 md:w-auto"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                dropTo(status);
              }}
            >
              <h4 className="mb-2.5 flex items-center justify-between text-tt-caption font-semibold tracking-[0.06em] text-tt-muted">
                {title}
                <span className="rounded-[10px] border border-tt-line bg-white px-[7px] text-[10.5px] font-normal text-tt-muted">
                  {cards.length}
                </span>
              </h4>
              <div className="-mt-1.5 mb-2.5 px-px text-[10.5px] text-tt-ink">
                {colSum(status, cards)}
              </div>
              {cards.slice(0, shown[status] ?? PER_COL).map((e) => {
                const idle = daysBetween(e.updated_at);
                const showStale =
                  ["new", "contacted", "quoted"].includes(e.status) && idle >= 5;
                const enquiryReviews = reviewsByEnquiry.get(e.id);
                const approx = ["new", "contacted", "lost"].includes(e.status) ? "~" : "";
                const metaParts = [
                  [e.destination_interest, e.travel_type].filter(Boolean).join(" "),
                  e.pax ? `${e.pax} pax` : null,
                  e.budget ? `${approx}${formatPaise(e.budget)}` : null,
                ].filter(Boolean);
                const tip = e.source === "meta_lead_ads" ? metaTip(e.meta ?? {}) : null;
                return (
                  <div
                    key={e.id}
                    draggable={canWrite}
                    onDragStart={() => (dragId.current = e.id)}
                    className={`relative mb-[9px] ${canWrite ? "cursor-grab" : ""} rounded-[9px] border border-tt-line bg-white p-[11px] transition-[box-shadow,transform] duration-[120ms] hover:-translate-y-px hover:border-[#D8D2C2] hover:shadow-tt-pop ${
                      e.status === "lost" ? "opacity-60" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Link
                          href={`/leads/${e.id}`}
                          draggable={false}
                          className="text-tt-md font-semibold text-tt-ink hover:text-tt-navy hover:underline"
                        >
                          {e.name}
                        </Link>
                        {/* any source: created in the last 24 h and not worked yet */}
                        {e.status === "new" && Date.now() - new Date(e.created_at).getTime() < 86400000 && (
                          <span
                            title={`Added ${new Date(e.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`}
                            className="shrink-0 rounded-tt-pill bg-tt-green px-[6px] py-px text-[9px] font-bold uppercase tracking-[0.04em] text-white"
                            suppressHydrationWarning
                          >
                            New
                          </span>
                        )}
                      </span>
                      {e.owner?.name && (
                        <div
                          title={e.owner.name}
                          className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full text-[9.5px] font-bold tracking-[0.02em] text-white ${
                            e.owner.name.length % 2 === 0 ? "bg-[#2C4370]" : "bg-tt-navy"
                          }`}
                        >
                          {initials(e.owner.name)}
                        </div>
                      )}
                    </div>
                    {metaParts.length > 0 && (
                      <div className="mt-[3px] text-tt-sm text-tt-muted">
                        {metaParts.join(" · ")}
                      </div>
                    )}
                    <div className="mt-[7px] flex flex-wrap items-center gap-[5px]">
                      {tip ? (
                        <TipChip variant={SOURCE_VARIANT[e.source] ?? "slate"} tip={tip} flip={flip}>
                          {SOURCE_LABEL[e.source] ?? e.source}
                        </TipChip>
                      ) : (
                        <StatusChip variant={SOURCE_VARIANT[e.source] ?? "slate"}>
                          {SOURCE_LABEL[e.source] ?? e.source}
                        </StatusChip>
                      )}
                    </div>
                    {e.last_update_note && (
                      <div className="mt-[7px] line-clamp-2 text-tt-sm text-tt-ink" title={e.last_update_note}>
                        <span className="font-semibold text-tt-muted">{shortDate(e.last_update_on!)}:</span>{" "}
                        {e.last_update_note}
                      </div>
                    )}
                    {e.next_follow_up_on && (e.status === "new" || e.status === "contacted" || e.status === "quoted") && (
                      <div
                        className={`mt-[5px] text-[10.5px] font-semibold ${
                          e.next_follow_up_on <= todayIst ? "text-tt-red" : "text-tt-muted"
                        }`}
                        suppressHydrationWarning
                      >
                        ☎ Follow up {e.next_follow_up_on <= todayIst ? "due" : ""} {shortDate(e.next_follow_up_on)}
                      </div>
                    )}
                    {enquiryReviews && (
                      <button
                        onClick={() => setReviewFor(e.id)}
                        className="mt-[7px] inline-flex cursor-pointer items-center gap-1 rounded-tt-pill border border-[#EBD3A8] bg-tt-amber-soft px-[9px] py-[2px] font-ui text-[10.5px] font-bold text-tt-amber hover:brightness-[.96]"
                      >
                        ⚠ Possible member match — review
                      </button>
                    )}
                    {showStale && (
                      <div className="mt-[5px] text-[10.5px] font-semibold text-tt-red" suppressHydrationWarning>
                        ⚑ {idle} days idle
                      </div>
                    )}
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-[10.5px] text-tt-muted" suppressHydrationWarning>
                        {e.status === "won"
                          ? `won ${shortDate(e.updated_at)}`
                          : e.status === "lost"
                            ? `lost ${shortDate(e.updated_at)}${e.lost_reason ? ` · "${e.lost_reason}"` : ""}`
                            : stageAge(e.updated_at)}
                      </span>
                      {/* 056: take an unassigned open lead; the page refresh shows the new owner */}
                      {canWrite && !e.owner_profile_id && e.status !== "won" && e.status !== "lost" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => startTransition(async () => handleResult(await assignEnquiry(e.id, meId)))}
                        >
                          Assign to me
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
              {cards.length > (shown[status] ?? PER_COL) && (
                <button
                  type="button"
                  onClick={() => setShown((m) => ({ ...m, [status]: (m[status] ?? PER_COL) + 200 }))}
                  className="w-full cursor-pointer rounded-[9px] border border-dashed border-tt-line bg-white/60 py-2 text-tt-sm font-semibold text-tt-muted hover:border-tt-navy hover:text-tt-navy"
                >
                  Show more ({cards.length - (shown[status] ?? PER_COL)} left)
                </button>
              )}
            </div>
          );
        })}
      </div>

      {quickAddOpen && (
        <QuickAddModal
          close={() => setQuickAddOpen(false)}
          pending={pending}
          submit={(input) =>
            startTransition(async () => {
              const r = await quickAddEnquiry(input);
              handleResult(r);
              if (r.ok) setQuickAddOpen(false);
            })
          }
        />
      )}

      {importOpen && (
        <ImportModal
          close={() => setImportOpen(false)}
          pending={pending}
          submit={(filename, rows) =>
            startTransition(async () => {
              try {
                const r = await importEnquiries(filename, rows);
                if (r.ok) {
                  setImportOpen(false);
                  toast(
                    `✓ Imported ${r.imported} · ${r.review} to review · ${r.duplicates} skipped (duplicate) · ${r.rejected} errors` +
                      (r.unsaved ? ` · status/comment not saved on ${r.unsaved}` : ""),
                    r.rejected > 0 || r.unsaved > 0 ? "warn" : "ok",
                  );
                } else {
                  if (r.notSeeded) setNotSeeded(true);
                  toast(r.error, "err");
                }
              } catch {
                // e.g. Next.js server-action body-size limit rejection
                toast(
                  "Import failed — the file may be too large to upload. Split it and retry.",
                  "err",
                );
              }
            })
          }
        />
      )}

      {reviewFor && (
        <ReviewModal
          enquiry={items.find((i) => i.id === reviewFor) ?? null}
          reviews={reviewsByEnquiry.get(reviewFor) ?? []}
          close={() => setReviewFor(null)}
          pending={pending}
          canWrite={canWrite}
          resolve={(action, queueId, memberId) =>
            startTransition(async () => {
              const r = await resolveReview({ action, queueId, memberId });
              handleResult(r);
              if (r.ok) setReviewFor(null);
            })
          }
        />
      )}

      {lostPromptFor && (
        <LostReasonModal
          close={() => setLostPromptFor(null)}
          pending={pending}
          submit={(reason) => {
            const id = lostPromptFor;
            setLostPromptFor(null);
            moveCard(id, "lost", reason);
          }}
        />
      )}

      {/* toasts */}
      <div className="fixed right-5 bottom-5 z-[200] flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex min-w-[240px] gap-[9px] rounded-[10px] px-4 py-[11px] text-tt-md font-medium text-white shadow-tt-pop ${
              t.tone === "err" ? "bg-tt-red" : t.tone === "warn" ? "bg-tt-amber" : "bg-tt-green"
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- modals

function Overlay({
  close,
  wide,
  children,
}: {
  close: () => void;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        className={`max-h-full w-full overflow-y-auto rounded-tt bg-white p-5 shadow-tt-modal ${
          wide ? "max-w-[640px]" : "max-w-[440px]"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

function QuickAddModal({
  close,
  submit,
  pending,
}: {
  close: () => void;
  submit: (input: Parameters<typeof quickAddEnquiry>[0]) => void;
  pending: boolean;
}) {
  const [cc, setCc] = useState("+91");
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    destination: "",
    pax: "",
    budget: "",
    source: "whatsapp",
    note: "",
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const doSubmit = () => submit({ ...form, phone: form.phone.trim() ? cc + form.phone : "" });

  return (
    <Overlay close={close}>
      <h2 className="mb-1.5 text-[17px]">Quick add lead</h2>
      <div className="mb-3.5 text-tt-md text-tt-muted">
        For WhatsApp walk-ins — capture in 30 seconds, enrich later.
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          doSubmit();
        }}
      >
        <Field label="Name">
          <input className={inputCls} autoFocus placeholder="e.g. Vikram Iyer" value={form.name} onChange={set("name")} />
        </Field>
        <Field label="Phone">
          <div className="flex">
            <select
              aria-label="Country code"
              className="max-w-[110px] cursor-pointer rounded-l-tt-sm border border-r-0 border-tt-line bg-tt-cream py-2 pr-[6px] pl-2.5 font-ui text-tt-md font-semibold text-tt-navy"
              value={cc}
              onChange={(e) => setCc(e.target.value)}
            >
              {CC_OPTIONS.map((o) => (
                <option key={o} value={o.split(" ")[0]}>
                  {o}
                </option>
              ))}
            </select>
            <input
              className={`${inputCls} rounded-l-none`}
              placeholder="98860 33471"
              inputMode="numeric"
              value={form.phone}
              onChange={set("phone")}
            />
          </div>
          <div className="mt-1 text-tt-caption text-tt-muted">
            Defaults to +91 — zero clicks for Indian numbers. E.164 — stored
            normalized. Phone match against existing members flags a review — it
            never blocks.
          </div>
        </Field>
        <Field label="Email">
          <input className={inputCls} type="email" placeholder="optional — helps member matching" value={form.email} onChange={set("email")} />
        </Field>
        <Field label="Destination">
          <input className={inputCls} placeholder="e.g. Dubai 5N, Dec" value={form.destination} onChange={set("destination")} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Pax">
            <input className={inputCls} type="number" min={1} placeholder="2" inputMode="numeric" value={form.pax} onChange={set("pax")} />
          </Field>
          <Field label="Budget (₹, approx)">
            <input className={inputCls} placeholder="e.g. 1,80,000" inputMode="numeric" value={form.budget} onChange={set("budget")} />
          </Field>
        </div>
        <Field label="Source">
          <select className={`${inputCls} cursor-pointer appearance-none pr-8`} style={selectChevron} value={form.source} onChange={set("source")}>
            {SOURCE_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note (optional)">
          <input className={inputCls} placeholder="e.g. family of 4, wants Dec school break" value={form.note} onChange={set("note")} />
        </Field>
        <div className="-mt-1 mb-3 flex items-center gap-1.5 text-tt-caption text-tt-muted">
          ↵ Enter saves · only name + phone required · owner: auto-assigned
        </div>
        <div className="mt-[18px] flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="gold" disabled={pending || !form.name.trim() || !form.phone.trim()}>
            {pending ? "Adding…" : "Add lead"}
          </Button>
        </div>
      </form>
    </Overlay>
  );
}

function ImportModal({
  close,
  submit,
  pending,
}: {
  close: () => void;
  submit: (filename: string, rows: ImportRowPayload[]) => void;
  pending: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, MapTarget>>({});
  const [destination, setDestination] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);

  async function loadFile(f: File) {
    const text = await f.text();
    let parsed: string[][];
    try {
      parsed = parseCsv(text);
    } catch (err) {
      setParseError(
        err instanceof CsvParseError
          ? err.message
          : "Could not parse the CSV file.",
      );
      setFile(null);
      setHeaders([]);
      setRows([]);
      return;
    }
    if (parsed.length < 2) {
      setParseError("Could not parse the CSV — needs a header row plus at least one data row.");
      setFile(null);
      return;
    }
    const hdrs = parsed[0]!.map((h) => h.trim());
    setParseError(null);
    setFile({ name: f.name, size: f.size });
    const body = parsed.slice(1);
    setHeaders(hdrs);
    setRows(body);
    setMapping(
      Object.fromEntries(
        hdrs.map((h, i) => [
          h,
          defaultTarget(h, body.find((r) => r[i]?.trim())?.[i]?.trim() ?? ""),
        ]),
      ),
    );
    setDestination(destinationFromFilename(f.name));
  }

  const mappedCount = Object.values(mapping).filter((t) => t !== "skip").length;
  const canImport = file && rows.length > 0 && Object.values(mapping).includes("name");

  return (
    <Overlay close={close} wide>
      <h2 className="mb-1.5 text-[17px]">Import CSV — Meta Lead Ads</h2>
      <div className="mb-3.5 text-tt-md text-tt-muted">
        Export from Meta Ads Manager → Leads → Download (.csv), then drop it
        here. Google-Sheets exports work too — map the columns below.
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void loadFile(f);
        }}
      />
      <div
        role="button"
        tabIndex={0}
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") fileRef.current?.click();
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) void loadFile(f);
        }}
        className="mb-3.5 cursor-pointer rounded-[10px] border-2 border-dashed border-tt-line bg-tt-cream px-4 py-[26px] text-center text-tt-md text-tt-muted hover:border-tt-gold hover:text-tt-navy"
      >
        <b className="mb-[3px] block text-[13.5px] text-tt-navy">
          Drop CSV here or click to browse
        </b>
        {file
          ? `${file.name} · ${(file.size / 1024).toFixed(1)} KB · ${rows.length} rows detected`
          : "Meta Lead Ads export or any spreadsheet CSV"}
      </div>
      {parseError && (
        <div className="mb-3 text-tt-caption font-semibold text-tt-red">{parseError}</div>
      )}

      {headers.length > 0 && (
        <>
          <Field label="Destination (rows without one)">
            <input
              className={inputCls}
              placeholder="e.g. Phuket & Krabi"
              maxLength={300}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            />
          </Field>
          <div className="mt-3.5 mb-1.5 text-tt-xs font-semibold tracking-[0.06em] text-tt-muted uppercase">
            Column mapping preview
          </div>
          <div className="max-h-[260px] overflow-y-auto">
            <table className="w-full border-collapse text-tt-sm">
              <thead>
                <tr>
                  {["CSV COLUMN", "SAMPLE VALUE", "MAPS TO"].map((h) => (
                    <th key={h} className="border-b border-tt-line px-2 py-1.5 text-left text-[10.5px] font-semibold tracking-[0.04em] text-tt-muted">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {headers.map((h, i) => (
                  <tr key={h + i}>
                    <td className="border-b border-tt-line-soft px-2 py-[7px]">
                      <b>{h}</b>
                    </td>
                    <td className="max-w-[200px] truncate border-b border-tt-line-soft px-2 py-[7px] text-tt-muted">
                      {rows[0]?.[i] ?? ""}
                    </td>
                    <td className="border-b border-tt-line-soft px-2 py-[7px]">
                      <select
                        className="w-auto cursor-pointer appearance-none rounded-tt-sm border border-tt-line bg-white py-1 pr-[26px] pl-2 font-ui text-tt-sm text-tt-ink focus:border-tt-gold focus:outline-none"
                        style={selectChevron}
                        value={mapping[h]}
                        onChange={(e) =>
                          setMapping((m) => ({ ...m, [h]: e.target.value as MapTarget }))
                        }
                      >
                        {TARGET_LABELS.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!canImport && (
            <div className="mt-2 text-tt-caption font-semibold text-tt-red">
              Map at least one column to “Lead name” to import.
            </div>
          )}
        </>
      )}

      <div className="mt-3 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
        Leads already in the CRM are <b>skipped</b>: same Meta lead ID, or a
        phone number that already has an open or newer lead. If a customer
        match is unclear, the lead goes to the review queue.
      </div>
      <div className="mt-2 text-[10.5px] text-tt-muted">
        Leads go to the person in “Assigned to” if they have a login here;
        the rest are shared out by the rules in Settings. Big files take a few minutes.
      </div>
      <div className="mt-[18px] flex justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={!canImport || pending || mappedCount === 0}
          onClick={() => {
            if (!file) return;
            submit(file.name, buildPayload(headers, rows, mapping, destination));
          }}
        >
          {pending ? "Importing…" : `Import ${rows.length} lead${rows.length === 1 ? "" : "s"}`}
        </Button>
      </div>
    </Overlay>
  );
}

function LostReasonModal({
  close,
  submit,
  pending,
}: {
  close: () => void;
  submit: (reason: string) => void;
  pending: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <Overlay close={close}>
      <h2 className="mb-1.5 text-[17px]">Mark as lost</h2>
      <div className="mb-3.5 text-tt-md text-tt-muted">
        Optional — a short reason shows on the card as lost · &quot;reason&quot;.
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(reason);
        }}
      >
        <Field label="Lost reason (optional)">
          <input
            className={inputCls}
            autoFocus
            maxLength={200}
            placeholder="e.g. went with competitor, budget too low"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <div className="mt-[18px] flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="gold" disabled={pending}>
            Mark lost
          </Button>
        </div>
      </form>
    </Overlay>
  );
}

const REASON_LABEL: Record<string, string> = {
  phone_conflict_name: "Phone and email point at different members",
  shared_phone: "Phone shared with an existing member",
  unparseable_phone: "Phone could not be parsed to E.164",
  email_only_match: "Email matches an existing member (phone does not)",
  manual_flag: "Manually flagged for review",
};

function ReviewModal({
  enquiry,
  reviews,
  close,
  resolve,
  pending,
  canWrite,
}: {
  enquiry: EnquiryRow | null;
  reviews: ReviewRow[];
  close: () => void;
  resolve: (action: "link" | "new_member" | "dismiss", queueId: string, memberId?: string) => void;
  pending: boolean;
  canWrite: boolean;
}) {
  if (!enquiry) return null;
  const withCandidate = reviews.filter((r) => r.candidate);
  const single = withCandidate.length === 1 ? withCandidate[0]! : null;
  const primaryQueueId = reviews[0]?.id ?? "";
  const reason = reviews[0]?.reason ?? "manual_flag";
  const phoneUnparseable = reason === "unparseable_phone";
  // phone already belongs to a live member — forking it is never right
  const phoneTaken = reason === "shared_phone" || reason === "phone_conflict_name";
  const noNewMember = phoneUnparseable || phoneTaken || !canWrite;
  const newMemberTitle = !canWrite
    ? "Your role can't resolve reviews"
    : phoneUnparseable
      ? "Phone is unparseable — fix the phone first"
      : phoneTaken
        ? "This phone already belongs to an existing member — link the enquiry instead"
        : undefined;

  const dt = "mt-2 text-[10.5px] font-semibold tracking-[0.04em] text-tt-muted";
  const dd = "mt-px";

  return (
    <Overlay close={close} wide>
      <h2 className="mb-1.5 text-[17px]">Review queue — possible member match</h2>
      <div className="mb-3.5 text-tt-md text-tt-muted">
        {REASON_LABEL[reason] ?? reason}. Every submission is a new enquiry —
        nothing is merged; you only decide which member it belongs to. Matching
        is phone-primary (E.164), email secondary.
      </div>
      <div className="mt-1.5 grid gap-3 sm:grid-cols-2">
        {withCandidate.map((r) => (
          <div key={r.id} className="rounded-[10px] border border-tt-gold bg-[#FFFDF6] p-3">
            <h6 className="mb-2 font-ui text-[10.5px] font-semibold tracking-[0.08em] text-tt-muted">
              EXISTING MEMBER — {r.candidate!.member_no}
            </h6>
            <dl className="text-[12.5px]">
              <dt className={dt}>NAME</dt>
              <dd className={dd}>
                <b>{r.candidate!.name}</b>
              </dd>
              <dt className={dt}>PHONE</dt>
              <dd className={`${dd} ${r.candidate!.phone === (enquiry.phone ?? "") || reason !== "email_only_match" ? "font-bold text-tt-red" : ""}`}>
                {r.candidate!.phone}
              </dd>
              <dt className={dt}>EMAIL</dt>
              <dd className={dd}>{r.candidate!.email ?? "—"}</dd>
              <dt className={dt}>MEMBER SINCE</dt>
              <dd className={dd}>{new Date(r.candidate!.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</dd>
            </dl>
            {withCandidate.length > 1 && (
              <div className="mt-2.5">
                <Button size="sm" variant="gold" disabled={pending || !canWrite} onClick={() => resolve("link", r.id, r.candidate!.id)}>
                  Link to {r.candidate!.member_no}
                </Button>
              </div>
            )}
          </div>
        ))}
        <div className="rounded-[10px] border border-tt-line p-3">
          <h6 className="mb-2 flex items-center gap-1.5 font-ui text-[10.5px] font-semibold tracking-[0.08em] text-tt-muted">
            NEW ENQUIRY — {enquiry.enquiry_no}{" "}
            <StatusChip variant={SOURCE_VARIANT[enquiry.source] ?? "slate"}>
              {SOURCE_LABEL[enquiry.source] ?? enquiry.source}
            </StatusChip>
          </h6>
          <dl className="text-[12.5px]">
            <dt className={dt}>NAME</dt>
            <dd className={dd}>
              <b>{enquiry.name}</b>
            </dd>
            <dt className={dt}>PHONE</dt>
            <dd className={`${dd} ${withCandidate.length > 0 && reason !== "email_only_match" ? "font-bold text-tt-red" : ""}`}>
              {enquiry.phone ?? "—"}
            </dd>
            <dt className={dt}>EMAIL</dt>
            <dd className={dd}>{enquiry.email ?? "—"}</dd>
            <dt className={dt}>DESTINATION · BUDGET</dt>
            <dd className={dd}>
              {[
                enquiry.destination_interest,
                enquiry.budget ? `~${formatPaise(enquiry.budget)}` : null,
                enquiry.pax ? `${enquiry.pax} pax` : null,
              ]
                .filter(Boolean)
                .join(" · ") || "—"}
            </dd>
            <dt className={dt}>STAGE · OWNER</dt>
            <dd className={dd}>
              {enquiry.status.charAt(0).toUpperCase() + enquiry.status.slice(1)} ·{" "}
              {enquiry.owner?.name ?? "Unassigned"}
            </dd>
            <dt className={dt}>CREATED</dt>
            <dd className={dd}>
              {new Date(enquiry.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
            </dd>
          </dl>
        </div>
      </div>
      <div className="mt-2 text-[10.5px] text-tt-muted">
        ID scheme: enquiries are ENQ-25… · members are MEM-25… — the &quot;25&quot; is
        fixed branding, sequences are endless and never reset.
      </div>
      <div className="mt-[18px] flex justify-end gap-2">
        <Button
          variant="ghost-danger"
          disabled={pending || !canWrite}
          title={!canWrite ? "Your role can't resolve reviews" : undefined}
          onClick={() => resolve("dismiss", primaryQueueId)}
        >
          Dismiss
        </Button>
        <Button
          variant="ghost"
          disabled={pending || noNewMember}
          title={newMemberTitle}
          onClick={() => resolve("new_member", primaryQueueId)}
        >
          Create as new member
        </Button>
        {single && (
          <Button
            variant="gold"
            disabled={pending || !canWrite}
            title={!canWrite ? "Your role can't resolve reviews" : undefined}
            onClick={() => resolve("link", single.id, single.candidate!.id)}
          >
            Link to member {single.candidate!.member_no} (new enquiry)
          </Button>
        )}
      </div>
    </Overlay>
  );
}
