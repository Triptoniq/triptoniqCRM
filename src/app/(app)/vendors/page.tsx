import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { AddVendorModal } from "./VendorForm";
import { CATEGORY_LABEL, VENDOR_CATEGORIES, type VendorCategory } from "./format";

export const metadata: Metadata = { title: "Vendors — Travis" };

const TH = "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const TD = "border-b border-tt-line-soft px-2.5 py-2.5 text-tt-md";

type Row = {
  id: string;
  name: string;
  category: VendorCategory;
  city: string | null;
  phone: string | null;
  vendor_contacts: { name: string; is_primary: boolean }[];
};

// ponytail: no pagination — a few hundred vendors at most; add range() like /customers when it grows
export default async function VendorsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; cat?: string }>;
}) {
  const params = await searchParams;
  const q = (params.q ?? "").trim();
  const cat = VENDOR_CATEGORIES.includes(params.cat as VendorCategory) ? (params.cat as VendorCategory) : null;

  const supabase = await createClient();
  const session = await getSessionProfile();
  const canWrite = ["super_admin", "admin", "ops"].includes(session?.profile.role_key ?? "");

  let query = supabase
    .from("vendors")
    .select("id, name, category, city, phone, vendor_contacts(name, is_primary)")
    .is("deleted_at", null)
    .order("name");
  if (cat) query = query.eq("category", cat);
  if (q) {
    // strip PostgREST or() syntax chars, escape LIKE wildcards (as /customers)
    const safe = q.replace(/[,()]/g, " ").replace(/[\\%_]/g, (m) => `\\${m}`).trim();
    query = query.or(`name.ilike.%${safe}%,city.ilike.%${safe}%`);
  }
  const { data, error } = await query;
  const rows = (data ?? []) as unknown as Row[];

  const chip = (label: string, value: VendorCategory | null) => {
    const usp = new URLSearchParams();
    if (q) usp.set("q", q);
    if (value) usp.set("cat", value);
    const on = cat === value;
    return (
      <a
        key={label}
        href={`/vendors${usp.size ? `?${usp}` : ""}`}
        className={`rounded-tt-pill border px-3 py-[5px] text-tt-sm font-semibold no-underline ${
          on ? "border-tt-navy bg-tt-navy !text-white" : "border-tt-line bg-white !text-tt-navy hover:border-tt-navy"
        }`}
      >
        {label}
      </a>
    );
  };

  return (
    <>
      <div className="mb-[18px] flex items-center justify-between">
        <div>
          <h1 className="text-tt-h1 font-semibold">Vendors</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {rows.length} vendor{rows.length === 1 ? "" : "s"}
            {cat ? ` · ${CATEGORY_LABEL[cat]}` : ""}
          </p>
        </div>
        {canWrite && <AddVendorModal />}
      </div>

      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        <form action="/vendors" className="contents">
          {cat && <input type="hidden" name="cat" value={cat} />}
          <input
            name="q"
            defaultValue={q}
            placeholder="Filter by name or city…"
            aria-label="Filter by name or city"
            className="w-[240px] rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:outline-none"
          />
        </form>
        {chip("All", null)}
        {VENDOR_CATEGORIES.map((c) => chip(CATEGORY_LABEL[c], c))}
      </div>

      {error ? (
        <Card>
          <EmptyState title="Could not load vendors">{error.message}</EmptyState>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState title={q || cat ? "No vendors match" : "No vendors yet"}>
            {canWrite
              ? "Add hotels, transporters, airlines, visa agents and guides you book with."
              : "Ops and admins add vendors here."}
          </EmptyState>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-tt border border-tt-line bg-tt-card px-4 pt-1.5 pb-3.5">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>Name</th>
                <th className={TH}>Category</th>
                <th className={TH}>City</th>
                <th className={TH}>Primary contact</th>
                <th className={TH}>Phone</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-tt-cream">
                  <td className={TD}>
                    <Link href={`/vendors/${r.id}`} className="font-semibold !text-tt-navy">{r.name}</Link>
                  </td>
                  <td className={TD}>{CATEGORY_LABEL[r.category]}</td>
                  <td className={TD}>{r.city ?? "—"}</td>
                  <td className={TD}>{r.vendor_contacts.find((c) => c.is_primary)?.name ?? "—"}</td>
                  <td className={`${TD} tabular-nums`}>{r.phone ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
