// Issue-confirmation preview. Mirrors the arithmetic in issue_invoice() (020)
// so staff see the final totals before a number is assigned. The DB stays
// authoritative: it recomputes everything at issue.

export type PreviewLine = {
  taxable_value: number;
  gst_rate_percent: number | null;
  is_passthrough: boolean;
};

export type InvoicePreview = {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tcs: number;
  passthrough: number;
  total: number;
};

/**
 * Round to paise, half away from zero, like Postgres round(numeric, 2).
 * toPrecision(12) drops float noise first: 256.025 * 100 is 25602.4999…
 * as a double, but numeric gives 256.025 → 256.03.
 */
export function round2(n: number): number {
  const cents = Math.round(Number(Math.abs(n * 100).toPrecision(12)));
  return (Math.sign(n) * cents) / 100;
}
const r2 = round2;

export function previewInvoice(
  lines: PreviewLine[],
  intraState: boolean,
  tcs: { rate_percent: number; base: "taxable" | "incl_gst" } | null,
): InvoicePreview {
  let taxable = 0, cgst = 0, sgst = 0, igst = 0, passthrough = 0;
  for (const l of lines) {
    if (l.is_passthrough) {
      passthrough += l.taxable_value;
      continue;
    }
    taxable += l.taxable_value;
    const tax = r2((l.taxable_value * (l.gst_rate_percent ?? 0)) / 100);
    if (intraState) {
      const half = r2(tax / 2);
      cgst += half;
      sgst += r2(tax - half);
    } else igst += tax;
  }
  [taxable, cgst, sgst, igst, passthrough] = [taxable, cgst, sgst, igst, passthrough].map(r2);
  const gst = r2(cgst + sgst + igst);
  const tcsAmt = tcs
    ? r2(((taxable + (tcs.base === "incl_gst" ? gst : 0)) * tcs.rate_percent) / 100)
    : 0;
  return {
    taxable, cgst, sgst, igst, passthrough,
    tcs: tcsAmt,
    total: r2(taxable + gst + tcsAmt + passthrough),
  };
}
