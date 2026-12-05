import type { createClient } from "@/lib/supabase/server";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { PdfInvoiceRow, PdfItemRow } from "./model";

const BUCKET = "invoices"; // private, created by 023

/** Everything the PDF prints about an invoice, read with the USER's client so
 *  RLS decides who may see it. Null when missing or hidden. */
export async function loadPdfInvoice(
  supabase: Awaited<ReturnType<typeof createClient>>,
  id: string,
): Promise<{ fy: string | null; pdf_path: string | null; row: PdfInvoiceRow | null; items: PdfItemRow[] } | null> {
  const { data: inv } = await supabase
    .from("invoices")
    .select(
      `invoice_no, fy, issue_date, shape, pdf_path,
       supplier_name, supplier_address, supplier_state_code, supplier_gstin,
       recipient_name, recipient_address, recipient_state_code, recipient_gstin,
       place_of_supply_state_code, reverse_charge,
       taxable_total, cgst_amount, sgst_amount, igst_amount,
       tcs_rate_percent, tcs_base, tcs_amount, passthrough_amount, grand_total,
       booking:bookings!invoices_booking_id_fkey(booking_no),
       invoice_items(position, description, hsn_sac, is_passthrough, taxable_value,
                     gst_rate_percent, cgst_amount, sgst_amount, igst_amount)`,
    )
    .eq("id", id)
    .maybeSingle();
  if (!inv) return null;
  const { invoice_items, booking, pdf_path, fy, ...row } = inv;
  const b = Array.isArray(booking) ? booking[0] : booking;
  // numeric columns may arrive as strings; the model does arithmetic on them
  const num = (v: unknown) => (v === null ? null : Number(v));
  return {
    fy,
    pdf_path,
    // drafts have no number and no PDF
    row: row.invoice_no
      ? ({
          ...row,
          booking_no: b?.booking_no ?? "—",
          taxable_total: Number(row.taxable_total),
          cgst_amount: Number(row.cgst_amount),
          sgst_amount: Number(row.sgst_amount),
          igst_amount: Number(row.igst_amount),
          tcs_rate_percent: num(row.tcs_rate_percent),
          tcs_amount: Number(row.tcs_amount),
          passthrough_amount: Number(row.passthrough_amount),
          grand_total: Number(row.grand_total),
        } as PdfInvoiceRow)
      : null,
    items: snapshotLines(invoice_items),
  };
}

/** Invoice lines, or a credit note's line_snapshot (same shape), as numbers. */
export function snapshotLines(lines: unknown): PdfItemRow[] {
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return ((lines ?? []) as Record<string, unknown>[]).map((i) => ({
    ...i,
    taxable_value: Number(i.taxable_value),
    gst_rate_percent: num(i.gst_rate_percent),
    cgst_amount: Number(i.cgst_amount),
    sgst_amount: Number(i.sgst_amount),
    igst_amount: Number(i.igst_amount),
  })) as PdfItemRow[];
}

/**
 * Issued documents never change, so the PDF is rendered once: when `path` is
 * null, render, upload under `newPath` and record it with `savePath`. Returns a
 * 60s signed download URL, or null on failure.
 * Only `newPath` (built from the document's own number) is ever signed: a
 * stored path that differs is ignored and the PDF re-rendered, so a tampered
 * pdf_path can't point at another document's file.
 * Callers must have passed their role guard and an RLS read first: this uses
 * the service role.
 */
export async function storedPdfUrl(
  admin: ReturnType<typeof createAdminClient>,
  opts: {
    path: string | null;
    newPath: string;
    fileName: string;
    render: () => Promise<Buffer>;
    savePath: (path: string) => PromiseLike<unknown>;
  },
): Promise<string | null> {
  let path = opts.path === opts.newPath ? opts.path : null;
  if (!path) {
    path = opts.newPath;
    const up = await admin.storage
      .from(BUCKET)
      .upload(path, await opts.render(), { contentType: "application/pdf", upsert: true });
    // upsert: a file left at this path (e.g. from a reset database) is replaced,
    // never served for a different document; a parallel render writes the same bytes
    if (up.error) return null;
    await opts.savePath(path);
  }
  const { data } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(path, 60, { download: opts.fileName });
  return data?.signedUrl ?? null;
}
