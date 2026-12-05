import { Fragment } from "react";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { fyOf } from "@/lib/tax";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip, type ChipVariant } from "@/components/ui/StatusChip";
import { formatDate, formatPaise } from "../bookings/format";

export const metadata: Metadata = { title: "Invoices — Travis" };
export const dynamic = "force-dynamic";

type InvoiceStatus = "draft" | "issued" | "paid" | "cancelled";
type Shape = "domestic_tour" | "international_tour" | "air_service_fee";

type DbRow = {
  id: string;
  invoice_no: string | null;
  status: InvoiceStatus;
  shape: Shape;
  issue_date: string | null;
  recipient_name: string;
  taxable_total: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tcs_amount: number;
  grand_total: number;
  booking: { id: string; booking_no: string } | null;
  credit_notes: {
    id: string;
    credit_note_no: string | null;
    status: "draft" | "issued";
    issue_date: string | null;
    total_amount: number;
  }[];
};

const SHAPE_LABEL: Record<Shape, string> = {
  domestic_tour: "Domestic tour",
  international_tour: "Intl tour",
  air_service_fee: "Flight fee",
};
const STATUS_CHIP: Record<InvoiceStatus, { label: string; variant: ChipVariant }> = {
  draft: { label: "Draft", variant: "slate" },
  issued: { label: "Issued", variant: "navy" },
  paid: { label: "Paid", variant: "green" },
  cancelled: { label: "Cancelled", variant: "red" },
};

const PAGE_SIZE = 50;
const FIRST_FY_START = 26; // FY 26-27, the first FY in this system

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5";
const CONTROL =
  "rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; fy?: string; status?: string; q?: string }>;
}) {
  const sp = await searchParams;
  const currentFy = fyOf(new Date());
  const fyOptions: string[] = [];
  for (let y = Number(currentFy.slice(0, 2)); y >= FIRST_FY_START; y--)
    fyOptions.push(`${y}-${String((y + 1) % 100).padStart(2, "0")}`);

  const fy = fyOptions.includes(sp.fy ?? "") ? sp.fy! : currentFy;
  const status = sp.status && sp.status in STATUS_CHIP ? (sp.status as InvoiceStatus) : null;
  const q = (sp.q ?? "").trim();
  const page = Math.max(1, Number(sp.page) || 1);
  const session = await getSessionProfile();
  const canExport = ["super_admin", "admin"].includes(session?.profile.role_key ?? "");
  // FY 26-27 → Apr 2026 … Mar 2027, for the export's month picker
  const fyMonths = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(2000 + Number(fy.slice(0, 2)), 3 + i, 1));
    return {
      value: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }),
    };
  });

  // drafts have no fy until issue — show them under the current FY
  let query = (await createClient())
    .from("invoices")
    .select(
      "id, invoice_no, status, shape, issue_date, recipient_name, taxable_total, cgst_amount, sgst_amount, igst_amount, tcs_amount, grand_total, booking:bookings!invoices_booking_id_fkey(id, booking_no), credit_notes(id, credit_note_no, status, issue_date, total_amount)",
      { count: "exact" },
    );
  query = fy === currentFy ? query.or(`fy.eq.${fy},fy.is.null`) : query.eq("fy", fy);
  if (status) query = query.eq("status", status);
  // strip PostgREST pattern/list characters so a typed name can't widen the filter
  if (q) query = query.ilike("recipient_name", `%${q.replace(/[%_,()*]/g, "")}%`);
  const { data, error, count } = await query
    .order("issue_date", { ascending: false, nullsFirst: true })
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  const rows = (data ?? []) as unknown as DbRow[];
  const total = count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageHref = (p: number) => {
    const params = new URLSearchParams();
    if (fy !== currentFy) params.set("fy", fy);
    if (status) params.set("status", status);
    if (q) params.set("q", q);
    if (p > 1) params.set("page", String(p));
    const s = params.toString();
    return s ? `/invoices?${s}` : "/invoices";
  };

  return (
    <>
      <div className="mb-[18px] flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-tt-h1 font-semibold">Invoices</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            FY 20{fy} · {total} invoice{total === 1 ? "" : "s"}
          </p>
        </div>
        {canExport && (
          // plain GET form → route handler returns the CSV as a download
          <form method="get" action="/api/invoices/export" className="flex items-center gap-2">
            <input type="hidden" name="fy" value={fy} />
            <select name="month" defaultValue="" aria-label="Export period" className={CONTROL}>
              <option value="">Whole FY 20{fy}</option>
              {fyMonths.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="cursor-pointer rounded-tt-sm border border-tt-line bg-white px-3.5 py-2 text-tt-md font-semibold text-tt-navy hover:border-tt-navy"
            >
              Export CSV
            </button>
          </form>
        )}
      </div>

      <div className="mb-3.5 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
        Invoice numbers are assigned only at Issue — gapless per financial
        year. Cancelling an issued invoice raises a credit note, never a
        deletion.
      </div>

      <form method="get" className="mb-3.5 flex flex-wrap items-center gap-2">
        <select name="fy" defaultValue={fy} aria-label="Financial year" className={CONTROL}>
          {fyOptions.map((f) => (
            <option key={f} value={f}>
              FY 20{f}
            </option>
          ))}
        </select>
        <select
          name="status"
          defaultValue={status ?? ""}
          aria-label="Filter by status"
          className={`${CONTROL} min-w-[150px]`}
        >
          <option value="">All statuses</option>
          {(Object.keys(STATUS_CHIP) as InvoiceStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_CHIP[s].label}
            </option>
          ))}
        </select>
        <input
          name="q"
          defaultValue={q}
          placeholder="Customer name…"
          aria-label="Filter by customer"
          className={`${CONTROL} w-[240px] placeholder:text-tt-muted`}
        />
        <button
          type="submit"
          className="cursor-pointer rounded-tt-sm border border-tt-navy bg-tt-navy px-3.5 py-2 text-tt-md font-semibold text-white"
        >
          Filter
        </button>
        {(fy !== currentFy || status || q) && (
          <a href="/invoices" className="text-tt-sm text-tt-muted underline hover:text-tt-navy">
            Clear
          </a>
        )}
      </form>

      {error ? (
        <Card>
          <EmptyState title="Could not load invoices">{error.message}</EmptyState>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState title={status || q ? "No invoices match" : "No invoices yet"}>
            Invoices are generated from a booking. They get a number when
            issued.
          </EmptyState>
        </Card>
      ) : (
        <div className="rounded-tt border border-tt-line bg-tt-card px-4 pt-1.5 pb-3.5">
          <div className="overflow-x-auto">
          <table className="w-full border-collapse text-tt-md">
            <thead>
              <tr>
                <th className={TH}>NUMBER</th>
                <th className={TH}>TYPE</th>
                <th className={TH}>CUSTOMER</th>
                <th className={TH}>BOOKING</th>
                <th className={TH}>ISSUE DATE</th>
                <th className={`${TH} text-right`}>TAXABLE ₹</th>
                <th className={`${TH} text-right`}>TAX ₹</th>
                <th className={`${TH} text-right`}>TOTAL ₹</th>
                <th className={TH}>STATUS</th>
                <th className={TH}>
                  <span className="sr-only">PDF</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const gst =
                  Number(r.cgst_amount) + Number(r.sgst_amount) + Number(r.igst_amount);
                // totals are computed by issue_invoice(); a draft's are still 0
                const money = (n: number) => (r.status === "draft" ? "—" : formatPaise(n));
                return (
                  <Fragment key={r.id}>
                  <tr className={r.status === "cancelled" ? "opacity-60" : ""}>
                    <td className={`${TD} font-mono text-tt-sm whitespace-nowrap`}>
                      {r.invoice_no ?? <span className="text-tt-muted">— draft</span>}
                    </td>
                    <td className={TD}>{SHAPE_LABEL[r.shape]}</td>
                    <td className={TD}>
                      <b className="text-tt-navy">{r.recipient_name}</b>
                    </td>
                    <td className={TD}>
                      {r.booking ? (
                        <a
                          href={`/bookings/${r.booking.id}`}
                          className="text-tt-muted underline-offset-2 hover:text-tt-navy hover:underline"
                        >
                          {r.booking.booking_no}
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>{formatDate(r.issue_date)}</td>
                    <td className={`${TD} text-right font-mono text-tt-sm`}>
                      {money(Number(r.taxable_total))}
                    </td>
                    <td className={`${TD} text-right font-mono text-tt-sm whitespace-nowrap`}>
                      {money(gst)}
                      {Number(r.tcs_amount) > 0 && (
                        <span className="block text-[11.5px] text-tt-muted">
                          +TCS {formatPaise(Number(r.tcs_amount))}
                        </span>
                      )}
                    </td>
                    <td className={`${TD} text-right font-mono text-tt-sm font-semibold`}>
                      {money(Number(r.grand_total))}
                    </td>
                    <td className={TD}>
                      <StatusChip variant={STATUS_CHIP[r.status].variant}>
                        {STATUS_CHIP[r.status].label}
                      </StatusChip>
                    </td>
                    <td className={TD}>
                      {r.invoice_no && (
                        <a
                          href={`/api/invoices/${r.id}/pdf`}
                          aria-label={`Download PDF of ${r.invoice_no}`}
                          className="font-semibold text-tt-navy underline-offset-2 hover:underline"
                        >
                          PDF
                        </a>
                      )}
                    </td>
                  </tr>
                  {/* credit notes sit under the invoice they reverse (024) */}
                  {r.credit_notes
                    .filter((c) => c.status === "issued")
                    .map((c) => (
                      <tr key={c.id}>
                        <td className={`${TD} font-mono text-tt-sm whitespace-nowrap text-tt-red`}>
                          {c.credit_note_no}
                        </td>
                        <td className={TD}>Credit note</td>
                        <td className={`${TD} text-tt-muted`} colSpan={2}>
                          against {r.invoice_no}
                        </td>
                        <td className={`${TD} whitespace-nowrap`}>{formatDate(c.issue_date)}</td>
                        <td className={TD} colSpan={2} />
                        <td className={`${TD} text-right font-mono text-tt-sm font-semibold text-tt-red`}>
                          −{formatPaise(Number(c.total_amount))}
                        </td>
                        <td className={TD} />
                        <td className={TD}>
                          <a
                            href={`/api/credit-notes/${c.id}/pdf`}
                            aria-label={`Download PDF of ${c.credit_note_no}`}
                            className="font-semibold text-tt-navy underline-offset-2 hover:underline"
                          >
                            PDF
                          </a>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3 text-tt-sm text-tt-muted">
            <span>
              {rows.length} of {total} · 50 / page
            </span>
            <div className="flex items-center gap-2 whitespace-nowrap">
              {page > 1 ? (
                <a
                  href={pageHref(page - 1)}
                  className="rounded-md border border-tt-line bg-white px-[9px] py-[3px] hover:border-tt-navy hover:text-tt-navy"
                >
                  ‹ Prev
                </a>
              ) : (
                <span className="rounded-md border border-tt-line-soft px-[9px] py-[3px] opacity-50">
                  ‹ Prev
                </span>
              )}
              <span>
                {page} of {pageCount}
              </span>
              {page < pageCount ? (
                <a
                  href={pageHref(page + 1)}
                  className="rounded-md border border-tt-line bg-white px-[9px] py-[3px] hover:border-tt-navy hover:text-tt-navy"
                >
                  Next ›
                </a>
              ) : (
                <span className="rounded-md border border-tt-line-soft px-[9px] py-[3px] opacity-50">
                  Next ›
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
