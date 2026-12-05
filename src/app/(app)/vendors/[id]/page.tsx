import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { UUID_RE } from "@/lib/bookings/direct";
import { VendorDetail } from "./VendorDetail";

export const metadata: Metadata = { title: "Vendor — Travis" };

export default async function VendorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();

  const session = await getSessionProfile();
  const role = session?.profile.role_key ?? "";
  const canWrite = ["super_admin", "admin", "ops"].includes(role);

  const supabase = await createClient();
  const [{ data: vendor }, { data: contacts }, { data: rates }, { data: payments }] = await Promise.all([
    supabase
      .from("vendors")
      .select("id, name, category, city, phone, email, gstin, notes, deleted_at")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("vendor_contacts")
      .select("id, name, role, phone, email, is_primary")
      .eq("vendor_id", id)
      .order("is_primary", { ascending: false })
      .order("name"),
    supabase
      .from("vendor_rate_cards")
      .select("id, item, unit, rate, valid_from, valid_to, notes")
      .eq("vendor_id", id)
      .order("item")
      .order("valid_from"),
    // RLS (040) returns nothing to sales; skip the query for them anyway
    canWrite
      ? supabase
          .from("vendor_payments")
          .select("id, amount, method, paid_at, reference, notes, recorder:profiles!vendor_payments_recorded_by_fkey(name)")
          .eq("vendor_id", id)
          .order("paid_at", { ascending: false })
      : Promise.resolve({ data: null }),
  ]);
  if (!vendor) notFound();

  return (
    <>
      <div className="mb-1.5 text-tt-sm text-tt-muted">
        <Link href="/vendors" className="font-semibold !text-tt-muted no-underline hover:!text-tt-navy hover:underline">
          ← Vendors
        </Link>
      </div>
      <VendorDetail
        vendor={vendor}
        contacts={contacts ?? []}
        rates={(rates ?? []).map((r) => ({ ...r, rate: Number(r.rate) }))}
        payments={(payments ?? []).map((p) => ({
          id: p.id,
          amount: Number(p.amount),
          method: p.method,
          paid_at: p.paid_at,
          reference: p.reference,
          notes: p.notes,
          recorder: (p.recorder as unknown as { name: string } | null)?.name ?? null,
        }))}
        canWrite={canWrite}
      />
    </>
  );
}
