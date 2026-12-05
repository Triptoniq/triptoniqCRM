import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole } from "@/lib/api-guard";
import { logRead } from "@/lib/audit";
import { buildPdfModel } from "@/lib/invoices/pdf/model";
import { InvoicePdf } from "@/lib/invoices/pdf/InvoicePdf";
import { loadPdfInvoice, storedPdfUrl } from "@/lib/invoices/pdf/load";

/**
 * GET /api/invoices/:id/pdf → 302 to a short-lived signed URL.
 * An issued invoice never changes (020 guard_invoice), so its PDF is rendered
 * once, stored, and served from storage after that.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: 403 });

  // read with the user's client: RLS decides who may see this invoice
  const supabase = await createClient();
  const inv = await loadPdfInvoice(supabase, id);
  if (!inv) return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
  logRead(supabase, guard.session.profile.id, "invoices", id);
  const row = inv.row;
  if (!row)
    return NextResponse.json({ error: "Drafts have no PDF — issue the invoice first." }, { status: 409 });

  // past the role guard and the RLS read: the service role only touches this invoice's file
  const admin = createAdminClient();
  const fileName = `${row.invoice_no.replaceAll("/", "-")}.pdf`;
  const url = await storedPdfUrl(admin, {
    path: inv.pdf_path,
    newPath: `${inv.fy}/${fileName}`,
    fileName,
    render: () => renderToBuffer(<InvoicePdf m={buildPdfModel(row, inv.items)} />),
    savePath: (path) => admin.from("invoices").update({ pdf_path: path }).eq("id", id),
  });
  if (!url) return NextResponse.json({ error: "Could not open the PDF." }, { status: 500 });
  return NextResponse.redirect(url);
}
