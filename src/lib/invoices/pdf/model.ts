// Issued invoice row → everything the PDF prints, as strings. All decisions
// (tax columns, totals rows, notes) live here so the golden tests cover them;
// InvoicePdf.tsx only lays the strings out. Amounts come from the issued row
// as issue_invoice() (020) froze them — nothing is recomputed.

import { amountInWords } from "./words.ts";
import { STATES, formatDate } from "../../../app/(app)/customers/format.ts";

export type PdfInvoiceRow = {
  invoice_no: string;
  issue_date: string;
  shape: "domestic_tour" | "international_tour" | "air_service_fee";
  supplier_name: string;
  supplier_address: string;
  supplier_state_code: string;
  supplier_gstin: string;
  recipient_name: string;
  recipient_address: string | null;
  recipient_state_code: string | null;
  recipient_gstin: string | null;
  place_of_supply_state_code: string;
  reverse_charge: boolean;
  taxable_total: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tcs_rate_percent: number | null;
  tcs_base: "taxable" | "incl_gst" | null;
  tcs_amount: number;
  passthrough_amount: number;
  grand_total: number;
  booking_no: string;
};

export type PdfItemRow = {
  position: number;
  description: string;
  hsn_sac: string | null;
  is_passthrough: boolean;
  taxable_value: number;
  gst_rate_percent: number | null;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
};

export type PdfModel = {
  invoiceNo: string;
  meta: { label: string; value: string }[];
  supplier: string[]; // first line is the name
  recipient: string[];
  /** column headers after #, Description, HSN/SAC */
  taxHeads: string[];
  lines: { n: string; description: string; sac: string; cells: string[] }[];
  totals: { label: string; value: string; muted?: boolean }[];
  grandTotal: string;
  hsn: { heads: string[]; rows: string[][] };
  words: string;
  notes: string[];
  /** set on a credit note: the "issued against" box and the reason */
  credit?: { against: string; reason: string };
};

/** 1500 → "1,500", 462.5 → "462.50" (paise only when present, as in the app). */
export function money(n: number): string {
  const whole = Math.round(n * 100) % 100 === 0;
  return n.toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}

const pct = (n: number) => `${Number(n)}%`;

// ponytail: the bundled Inter subsets have no arrows; swap the one our data
// uses (flight routes "DEL → BOM"). Add a symbols font if more glyphs show up.
const pdfText = (t: string) => t.replace(/\s*→\s*/g, " – ");
const state = (code: string | null) =>
  code ? `${STATES[code] ?? "Unknown"}, Code ${code}` : "—";

export function buildPdfModel(inv: PdfInvoiceRow, items: PdfItemRow[]): PdfModel {
  const intra = inv.place_of_supply_state_code === inv.supplier_state_code;
  const sorted = [...items].sort((a, b) => a.position - b.position);
  const taxable = sorted.filter((i) => !i.is_passthrough);

  // "IGST @ 5%" when every taxed line shares a rate; plain "IGST" when mixed
  const rates = [...new Set(taxable.map((i) => Number(i.gst_rate_percent ?? 0)).filter((r) => r > 0))];
  const at = (split: boolean) =>
    rates.length === 1 ? ` @ ${pct(split ? rates[0] / 2 : rates[0])}` : "";

  const lines = sorted.map((i) => {
    const rate = i.is_passthrough ? "—" : pct(i.gst_rate_percent ?? 0);
    const tax = i.is_passthrough
      ? intra ? ["—", "—"] : ["—"]
      : intra ? [money(i.cgst_amount), money(i.sgst_amount)] : [money(i.igst_amount)];
    return {
      n: String(i.position),
      description: pdfText(i.description),
      sac: i.is_passthrough ? "—" : (i.hsn_sac ?? "—"),
      cells: [money(i.taxable_value), rate, ...tax],
    };
  });

  const gst = inv.cgst_amount + inv.sgst_amount + inv.igst_amount;
  const totals: PdfModel["totals"] = [];
  if (inv.passthrough_amount > 0)
    totals.push({ label: "Pass-through (no GST)", value: "₹" + money(inv.passthrough_amount) });
  totals.push({ label: "Taxable value", value: "₹" + money(inv.taxable_total) });
  if (intra) {
    totals.push({ label: `CGST${at(true)}`, value: "₹" + money(inv.cgst_amount) });
    totals.push({ label: `SGST${at(true)}`, value: "₹" + money(inv.sgst_amount) });
  } else {
    totals.push({ label: `IGST${at(false)}`, value: "₹" + money(inv.igst_amount) });
  }
  if (inv.tcs_rate_percent !== null) {
    if (inv.tcs_base === "incl_gst")
      totals.push({ label: "Sub-total (incl. GST)", value: "₹" + money(inv.taxable_total + gst) });
    totals.push({
      label: `TCS @ ${pct(inv.tcs_rate_percent)} u/s 206C(1G)`,
      value: "₹" + money(inv.tcs_amount),
    });
  } else {
    totals.push({ label: "TCS", value: "Nil", muted: true });
  }

  // HSN/SAC summary: taxable lines grouped by SAC + rate
  const groups = new Map<string, { sac: string; rate: number; tv: number; c: number; s: number; i: number }>();
  for (const i of taxable) {
    const rate = Number(i.gst_rate_percent ?? 0);
    const key = `${i.hsn_sac}|${rate}`;
    const g = groups.get(key) ?? { sac: i.hsn_sac ?? "—", rate, tv: 0, c: 0, s: 0, i: 0 };
    g.tv += i.taxable_value; g.c += i.cgst_amount; g.s += i.sgst_amount; g.i += i.igst_amount;
    groups.set(key, g);
  }
  const hsnRow = (label: string, tv: number, c: number, s: number, ig: number, rate: string) =>
    intra
      ? [label, rate, money(tv), money(c), money(s), money(c + s)]
      : [label, rate, money(tv), money(ig), money(ig)];
  const hsn = {
    heads: intra
      ? ["HSN/SAC", "RATE", "TAXABLE ₹", "CGST ₹", "SGST ₹", "TOTAL TAX ₹"]
      : ["HSN/SAC", "RATE", "TAXABLE ₹", "IGST ₹", "TOTAL TAX ₹"],
    rows: [
      ...[...groups.values()].map((g) => hsnRow(g.sac, g.tv, g.c, g.s, g.i, pct(g.rate))),
      hsnRow("Total", inv.taxable_total, inv.cgst_amount, inv.sgst_amount, inv.igst_amount, ""),
    ],
  };

  const pos = inv.place_of_supply_state_code;
  const notes = [
    intra
      ? `Intra-state supply (place of supply ${pos}, supplier state ${inv.supplier_state_code}): CGST + SGST.`
      : `Inter-state supply (place of supply ${pos}, supplier state ${inv.supplier_state_code}): IGST.`,
  ];
  if (inv.tcs_rate_percent !== null)
    notes.push(
      `TCS on overseas tour package u/s 206C(1G) at ${pct(inv.tcs_rate_percent)} on ` +
        (inv.tcs_base === "incl_gst" ? "the invoice value incl. GST" : "the taxable value") +
        ". Creditable against the recipient's income-tax liability (Form 26AS).",
    );
  if (inv.passthrough_amount > 0)
    notes.push("Pass-through amounts are collected on behalf of the supplier and carry no GST.");
  notes.push("Computer-generated invoice; number assigned from a gapless FY sequence. E. & O. E.");

  return {
    invoiceNo: inv.invoice_no,
    meta: [
      { label: "Invoice number", value: inv.invoice_no },
      { label: "Invoice date", value: formatDate(inv.issue_date) },
      { label: "Place of supply", value: `${STATES[pos] ?? "Unknown"} (${pos})` },
      { label: "Reverse charge", value: inv.reverse_charge ? "Yes" : "No" },
    ],
    supplier: [
      inv.supplier_name,
      inv.supplier_address,
      `State: ${state(inv.supplier_state_code)}`,
      `GSTIN: ${inv.supplier_gstin}`,
    ],
    recipient: [
      inv.recipient_name,
      inv.recipient_address ?? "—",
      `State: ${state(inv.recipient_state_code)}`,
      `GSTIN: ${inv.recipient_gstin ?? "Not registered"}`,
      `Booking ref: ${inv.booking_no}`,
    ],
    taxHeads: intra ? ["TAXABLE ₹", "RATE", "CGST ₹", "SGST ₹"] : ["TAXABLE ₹", "RATE", "IGST ₹"],
    lines,
    totals,
    grandTotal: "₹" + money(inv.grand_total),
    hsn,
    words: amountInWords(inv.grand_total),
    notes,
  };
}

export type PdfCreditNoteRow = {
  credit_note_no: string;
  issue_date: string;
  reason: string;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tcs_amount: number;
  passthrough_amount: number;
  total_amount: number;
  /** line_snapshot: the credited lines, in invoice-line shape */
  lines: PdfItemRow[];
};

// "1,500" → "-1,500", "₹462.50" → "-₹462.50"; zeros, rates and dashes stay.
// ASCII hyphen: the bundled Inter subset has no U+2212.
const neg = (v: string) => (/^₹?0$|%$|^—$|^$|^Nil$/.test(v) ? v : "-" + v);

/**
 * Credit note (024 full, 053 partial): its own lines and totals, laid out like
 * the invoice and printed as negatives under its own number and date.
 */
export function buildCreditNotePdfModel(cn: PdfCreditNoteRow, inv: PdfInvoiceRow): PdfModel {
  const full = cn.total_amount === inv.grand_total;
  const m = buildPdfModel(
    {
      ...inv,
      taxable_total: cn.taxable_amount,
      cgst_amount: cn.cgst_amount,
      sgst_amount: cn.sgst_amount,
      igst_amount: cn.igst_amount,
      tcs_amount: cn.tcs_amount,
      passthrough_amount: cn.passthrough_amount,
      grand_total: cn.total_amount,
    },
    cn.lines,
  );
  return {
    ...m,
    invoiceNo: cn.credit_note_no,
    meta: [
      { label: "Credit note number", value: cn.credit_note_no },
      { label: "Credit note date", value: formatDate(cn.issue_date) },
      ...m.meta.slice(2),
    ],
    lines: m.lines.map((l) => ({ ...l, cells: l.cells.map(neg) })),
    totals: m.totals.map((t) => (t.muted ? t : { ...t, label: `${t.label} reversed`, value: neg(t.value) })),
    grandTotal: neg(m.grandTotal),
    hsn: { ...m.hsn, rows: m.hsn.rows.map((r) => r.map((c, i) => (i === 0 ? c : neg(c)))) },
    notes: [
      ...m.notes.slice(0, -1),
      "Credit note under Sec 34, CGST Act; number assigned from a gapless FY sequence. E. & O. E.",
    ],
    credit: {
      against: `Issued against Tax Invoice ${inv.invoice_no} dated ${formatDate(inv.issue_date)} (${full ? "full" : "partial"} reversal).`,
      reason: cn.reason,
    },
  };
}
