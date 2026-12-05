"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";
import { NUMERIC_12_2_MAX } from "@/lib/forms";

export type InvoiceShape = "domestic_tour" | "international_tour" | "air_service_fee";
export type GenerateResult = { ok: true } | { ok: false; error: string };

const SHAPES: InvoiceShape[] = ["domestic_tour", "international_tour", "air_service_fee"];

/** Create a DRAFT invoice from a booking. create_invoice_draft() (022) owns
 *  every rule: permission, one live invoice per booking, lines and rates. */
export async function generateInvoice(
  bookingId: string,
  shape: InvoiceShape,
): Promise<GenerateResult> {
  const guard = await requireRole(["super_admin", "admin", "sales"]);
  if (!guard.ok) return guard;
  if (!SHAPES.includes(shape)) return { ok: false, error: "Pick an invoice type." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_invoice_draft", {
    p_booking_id: bookingId,
    p_shape: shape,
  });
  if (error) {
    const m = error.message;
    return {
      ok: false,
      error: m.includes("already has an invoice")
        ? "This booking already has an invoice — refresh the page."
        : m.includes("not permitted")
          ? "You can only invoice your own bookings."
          : m.includes("cancelled")
            ? "This booking is cancelled."
            : m.includes("legacy")
              ? "Legacy bookings were invoiced before the CRM — no invoice here."
              : m.includes("no fare breakdown")
                ? "This flight has no fare, markup or service fee recorded, so there is nothing to invoice."
                : "Something went wrong — the invoice was not created.",
    };
  }
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/invoices");
  return { ok: true };
}

export type IssueResult = { ok: true; invoiceNo: string } | { ok: false; error: string };

/** Draft → issued. issue_invoice() (020) re-checks permission, recomputes
 *  every total from the lines, snapshots billing and assigns the number. */
export async function issueInvoice(invoiceId: string, bookingId: string): Promise<IssueResult> {
  const guard = await requireRole(["super_admin", "admin", "sales"]);
  if (!guard.ok) return guard;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("issue_invoice", { p_invoice_id: invoiceId });
  if (error) {
    const m = error.message;
    return {
      ok: false,
      error: m.includes("NOT SEEDED")
        ? "Invoice numbering for this FY isn't set yet — a super admin must set it in Settings → Compliance."
        : m.includes("billing particulars")
          ? "Add the customer's billing address and state first."
          : m.includes("already issued")
            ? "This invoice was already issued — refresh the page."
            : m.includes("not permitted")
              ? "You can only issue invoices on your own bookings."
              : "Something went wrong — the invoice was not issued.",
    };
  }
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/invoices");
  return { ok: true, invoiceNo: (data as { invoice_no: string }).invoice_no };
}

export type CreditResult = { ok: true; creditNoteNo: string } | { ok: false; error: string };

function creditError(m: string): string {
  const over = /line (\d+) can be credited up to ([\d.-]+) more/.exec(m);
  return over
    ? `Line ${over[1]} has only ₹${Number(over[2]).toLocaleString("en-IN")} left to credit before GST — lower the amount.`
    : m.includes("NOT SEEDED")
      ? "Credit-note numbering for this FY isn't set yet — a super admin must set it in Settings → Compliance."
      : m.includes("only admins")
        ? "Only admins can raise credit notes."
        : m.includes("need an issued invoice")
          ? "This invoice isn't issued — refresh the page."
          : m.includes("already issued")
            ? "This credit note was already issued — refresh the page."
            : m.includes("need an active booking")
              ? "This booking isn't active, so only a full credit note is possible."
              : m.includes("whole invoice")
                ? "That credits everything left on the invoice — use Full, or cancel the booking."
              : m.includes("above zero")
                ? "Each amount must be at least a few paise."
                : m.includes("cannot be credited") || m.includes("appears twice")
                  ? "Pick lines from this invoice (Round off can't be credited partially)."
                  : m.includes("would total")
                    ? "That's more than is left on the invoice — refresh the page."
                    : "Something went wrong — the credit note was not issued.";
}

/** Full credit note in one step: create_full_credit_note() (053) drafts
 *  whatever earlier credit notes haven't credited — overwriting an open draft,
 *  so a retry is safe — then issue_credit_note() numbers it and cancels the
 *  invoice. Admins only. */
export async function raiseCreditNote(
  invoiceId: string,
  reason: string,
  bookingId: string,
): Promise<CreditResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  if (!reason.trim()) return { ok: false, error: "Give a reason for the credit note." };

  const supabase = await createClient();
  const draft = await supabase.rpc("create_full_credit_note", {
    p_invoice_id: invoiceId,
    p_reason: reason.trim(),
  });
  if (draft.error) return { ok: false, error: creditError(draft.error.message) };
  return issueCreditNoteDraft(draft.data as string, bookingId);
}

export type CreditPreview =
  | { ok: true; id: string; taxable: number; gst: number; tcs: number; total: number }
  | { ok: false; error: string };

/** Partial credit note, step 1: create_partial_credit_note() (053) works the
 *  tax back from each line's amount (incl. GST and TCS) and saves an
 *  unnumbered draft, overwriting any open one. Returns its exact figures. */
export async function previewPartialCreditNote(
  invoiceId: string,
  reason: string,
  lines: { position: number; amount: number }[],
): Promise<CreditPreview> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;
  if (!reason.trim()) return { ok: false, error: "Give a reason for the credit note." };
  const picked = lines.filter((l) => l.amount !== 0);
  if (!picked.length) return { ok: false, error: "Enter an amount on at least one line." };
  if (picked.some((l) => !Number.isInteger(l.position) || !Number.isFinite(l.amount) || l.amount <= 0 || l.amount > NUMERIC_12_2_MAX))
    return { ok: false, error: "Amounts must be positive numbers." };

  const supabase = await createClient();
  const draft = await supabase.rpc("create_partial_credit_note", {
    p_invoice_id: invoiceId,
    p_reason: reason.trim(),
    p_lines: picked.map((l) => ({ position: l.position, amount: Math.round(l.amount * 100) / 100 })),
  });
  if (draft.error) return { ok: false, error: creditError(draft.error.message) };
  const { data: cn } = await supabase
    .from("credit_notes")
    .select("id, taxable_amount, cgst_amount, sgst_amount, igst_amount, tcs_amount, total_amount")
    .eq("id", draft.data as string)
    .single();
  if (!cn) return { ok: false, error: "Something went wrong — refresh the page." };
  return {
    ok: true,
    id: cn.id,
    taxable: Number(cn.taxable_amount),
    gst: Number(cn.cgst_amount) + Number(cn.sgst_amount) + Number(cn.igst_amount),
    tcs: Number(cn.tcs_amount),
    total: Number(cn.total_amount),
  };
}

/** Number a credit-note draft. issue_credit_note() (053) re-checks the cap;
 *  a partial one lowers the booking total, a full one cancels the invoice. */
export async function issueCreditNoteDraft(creditNoteId: string, bookingId: string): Promise<CreditResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("issue_credit_note", { p_credit_note_id: creditNoteId });
  if (error) return { ok: false, error: creditError(error.message) };
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/invoices");
  return { ok: true, creditNoteNo: (data as { credit_note_no: string }).credit_note_no };
}
