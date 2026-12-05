import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";
import { toCsv } from "@/lib/csv";

type Party = {
  recipient_name: string;
  recipient_gstin: string | null;
  place_of_supply_state_code: string | null;
};
type Inv = Party & {
  invoice_no: string;
  issue_date: string;
  status: string;
  taxable_total: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tcs_amount: number;
  passthrough_amount: number;
  grand_total: number;
  booking: { booking_no: string } | null;
};
type Cn = {
  credit_note_no: string;
  issue_date: string;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tcs_amount: number;
  passthrough_amount: number;
  total_amount: number;
  invoice: (Party & { invoice_no: string; booking: { booking_no: string } | null }) | null;
};

const HEADER = [
  "Type", "Number", "Date", "Status", "Against invoice", "Customer", "GSTIN",
  "Place of supply", "Booking", "Taxable", "CGST", "SGST", "IGST", "TCS",
  "Non-taxable", "Total",
];

/**
 * GET /api/invoices/export?fy=26-27[&month=2026-07] → CSV for the accountant:
 * every numbered invoice (issued, paid, cancelled — so the series has no
 * gaps) and every issued credit note, one row per document, by date.
 * Credit-note amounts are positive; the Type column marks them.
 */
export async function GET(req: Request) {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: 403 });

  const url = new URL(req.url);
  const fy = url.searchParams.get("fy") ?? "";
  const month = url.searchParams.get("month") || null;
  const fyMatch = /^(\d{2})-(\d{2})$/.exec(fy);
  if (!fyMatch || (Number(fyMatch[1]) + 1) % 100 !== Number(fyMatch[2]))
    return NextResponse.json({ error: "Pick a financial year, e.g. 26-27." }, { status: 400 });
  // FY 26-27 runs Apr 2026 – Mar 2027; a month must fall inside it
  const y = 2000 + Number(fyMatch[1]);
  const fyMonths = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, 3 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  if (month && !fyMonths.includes(month))
    return NextResponse.json({ error: "That month is outside the financial year." }, { status: 400 });

  const supabase = await createClient();
  let invQ = supabase
    .from("invoices")
    .select(
      "invoice_no, issue_date, status, recipient_name, recipient_gstin, place_of_supply_state_code, taxable_total, cgst_amount, sgst_amount, igst_amount, tcs_amount, passthrough_amount, grand_total, booking:bookings!invoices_booking_id_fkey(booking_no)",
    )
    .eq("fy", fy)
    .neq("status", "draft");
  let cnQ = supabase
    .from("credit_notes")
    .select(
      "credit_note_no, issue_date, taxable_amount, cgst_amount, sgst_amount, igst_amount, tcs_amount, passthrough_amount, total_amount, invoice:invoices!credit_notes_invoice_id_fkey(invoice_no, recipient_name, recipient_gstin, place_of_supply_state_code, booking:bookings!invoices_booking_id_fkey(booking_no))",
    )
    .eq("fy", fy)
    .eq("status", "issued");
  if (month) {
    const [my, mm] = month.split("-").map(Number);
    const next = new Date(Date.UTC(my!, mm!, 1)).toISOString().slice(0, 10);
    invQ = invQ.gte("issue_date", `${month}-01`).lt("issue_date", next);
    cnQ = cnQ.gte("issue_date", `${month}-01`).lt("issue_date", next);
  }
  const [inv, cn] = await Promise.all([invQ, cnQ]);
  if (inv.error || cn.error)
    return NextResponse.json({ error: "Could not load invoices." }, { status: 500 });

  const n = (v: unknown) => Number(v);
  const rows = [
    ...(inv.data as unknown as Inv[]).map((r) => [
      "Invoice", r.invoice_no, r.issue_date, r.status, "", r.recipient_name,
      r.recipient_gstin, r.place_of_supply_state_code, r.booking?.booking_no,
      n(r.taxable_total), n(r.cgst_amount), n(r.sgst_amount), n(r.igst_amount),
      n(r.tcs_amount), n(r.passthrough_amount), n(r.grand_total),
    ]),
    ...(cn.data as unknown as Cn[]).map((r) => [
      "Credit note", r.credit_note_no, r.issue_date, "issued", r.invoice?.invoice_no,
      r.invoice?.recipient_name, r.invoice?.recipient_gstin,
      r.invoice?.place_of_supply_state_code, r.invoice?.booking?.booking_no,
      n(r.taxable_amount), n(r.cgst_amount), n(r.sgst_amount), n(r.igst_amount),
      n(r.tcs_amount), n(r.passthrough_amount), n(r.total_amount),
    ]),
  ].sort((a, b) => `${a[2]}${a[1]}`.localeCompare(`${b[2]}${b[1]}`));

  return new NextResponse(toCsv([HEADER, ...rows]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="invoices-FY${fy}${month ? `-${month}` : ""}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
