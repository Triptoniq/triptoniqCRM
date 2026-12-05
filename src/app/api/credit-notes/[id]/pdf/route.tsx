import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole } from "@/lib/api-guard";
import { logRead } from "@/lib/audit";
import { buildCreditNotePdfModel } from "@/lib/invoices/pdf/model";
import { InvoicePdf } from "@/lib/invoices/pdf/InvoicePdf";
import { loadPdfInvoice, snapshotLines, storedPdfUrl } from "@/lib/invoices/pdf/load";

/** GET /api/credit-notes/:id/pdf → 302 to a short-lived signed URL. Same
 *  render-once-and-store rule as invoices: an issued credit note is immutable. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: 403 });

  // user's client: credit_notes RLS follows the invoice's
  const supabase = await createClient();
  const { data: cn } = await supabase
    .from("credit_notes")
    .select(
      "invoice_id, credit_note_no, fy, issue_date, reason, taxable_amount, cgst_amount, sgst_amount, igst_amount, tcs_amount, passthrough_amount, total_amount, line_snapshot, pdf_path",
    )
    .eq("id", id)
    .maybeSingle();
  if (!cn) return NextResponse.json({ error: "Credit note not found." }, { status: 404 });
  logRead(supabase, guard.session.profile.id, "credit_notes", id);
  const { credit_note_no, issue_date } = cn;
  if (!credit_note_no || !issue_date)
    return NextResponse.json({ error: "Drafts have no PDF — issue the credit note first." }, { status: 409 });
  const inv = await loadPdfInvoice(supabase, cn.invoice_id);
  const row = inv?.row;
  if (!inv || !row) return NextResponse.json({ error: "Invoice not found." }, { status: 404 });

  const admin = createAdminClient();
  const fileName = `${credit_note_no.replaceAll("/", "-")}.pdf`;
  const url = await storedPdfUrl(admin, {
    path: cn.pdf_path,
    newPath: `${cn.fy}/${fileName}`,
    fileName,
    render: () =>
      renderToBuffer(
        <InvoicePdf
          m={buildCreditNotePdfModel(
            {
              credit_note_no,
              issue_date,
              reason: cn.reason,
              taxable_amount: Number(cn.taxable_amount),
              cgst_amount: Number(cn.cgst_amount),
              sgst_amount: Number(cn.sgst_amount),
              igst_amount: Number(cn.igst_amount),
              tcs_amount: Number(cn.tcs_amount),
              passthrough_amount: Number(cn.passthrough_amount),
              total_amount: Number(cn.total_amount),
              lines: snapshotLines(cn.line_snapshot),
            },
            row,
          )}
        />,
      ),
    savePath: (path) => admin.from("credit_notes").update({ pdf_path: path }).eq("id", id),
  });
  if (!url) return NextResponse.json({ error: "Could not open the PDF." }, { status: 500 });
  return NextResponse.redirect(url);
}
