import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { AddMemberModal } from "./AddMemberModal";
import { MembersTable, type MemberRow } from "./MembersTable";
import { memberStats, SORTABLE } from "./format";

export const metadata: Metadata = { title: "Customers — Travis" };

const PAGE_SIZE = 50;

type Search = { q?: string; sort?: string; dir?: string; page?: string };

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const params = await searchParams;
  const q = (params.q ?? "").trim();
  const sort = params.sort && params.sort in SORTABLE ? params.sort : "name";
  const dir = params.dir === "desc" ? "desc" : "asc";
  const page = Math.max(1, Number(params.page) || 1);

  const supabase = await createClient();
  const session = await getSessionProfile();
  const canWrite = ["super_admin", "admin", "sales", "ops"].includes(
    session?.profile.role_key ?? "",
  );
  let query = supabase
    .from("members")
    .select(
      "id, member_no, name, phone, email, state_code, billing_address, created_at, enquiries!member_id(count)",
      { count: "exact" },
    )
    .is("deleted_at", null);
  if (q) {
    // strip PostgREST or() syntax chars, escape LIKE wildcards (% and _)
    const safe = q
      .replace(/[,()]/g, " ")
      .replace(/[\\%_]/g, (m) => `\\${m}`)
      .trim();
    query = query.or(
      `name.ilike.%${safe}%,phone.ilike.%${safe}%,email.ilike.%${safe}%`,
    );
  }
  const { data, count, error } = await query
    .order(SORTABLE[sort as keyof typeof SORTABLE], {
      ascending: dir === "asc",
    })
    .order("id")
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  // TRIPS / LTV / CONSENT for this page only (not sortable: no view yet).
  const ids = (data ?? []).map((m) => m.id);
  const [bookings, consents] = ids.length
    ? await Promise.all([
        supabase
          .from("bookings")
          .select("member_id, total_amount, status")
          .in("member_id", ids),
        supabase
          .from("consent_records")
          .select("member_id, granted, created_at")
          .in("member_id", ids),
      ])
    : [{ data: [] }, { data: [] }];
  const stats = memberStats(bookings.data ?? [], consents.data ?? []);

  const rows: MemberRow[] = (data ?? []).map((m) => ({
    id: m.id,
    member_no: m.member_no,
    name: m.name,
    phone: m.phone,
    email: m.email,
    state_code: m.state_code,
    billing_complete: Boolean(m.billing_address && m.state_code),
    created_at: m.created_at,
    enquiry_count: m.enquiries?.[0]?.count ?? 0,
    trips: stats.get(m.id)?.trips ?? 0,
    ltv: stats.get(m.id)?.ltv ?? 0,
    consent: stats.get(m.id)?.consent ?? null,
  }));
  const total = count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <div className="mb-[18px] flex items-center justify-between">
        <div>
          <h1 className="text-tt-h1 font-semibold">Customers</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {total} record{total === 1 ? "" : "s"}
          </p>
        </div>
        {canWrite && (
          <div className="flex gap-2">
            <button
              className="cursor-not-allowed rounded-tt-sm border border-tt-line bg-white px-4 py-[9px] font-ui text-tt-md font-semibold text-tt-navy opacity-50"
              disabled
              title="Import spreadsheet — coming in this sprint (CSV/XLSX, dedupe by phone)"
            >
              Import spreadsheet
            </button>
            <AddMemberModal />
          </div>
        )}
      </div>

      <div className="mb-3.5 flex items-center gap-2.5">
        <form action="/customers" className="contents">
          <input
            className="w-[260px] rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none"
            name="q"
            defaultValue={q}
            placeholder="Filter by name, phone, email…"
            aria-label="Filter by name, phone, email"
          />
        </form>
        <span className="ml-auto text-[12.5px] text-tt-muted">
          Showing {rows.length} of {total}
        </span>
      </div>

      {error ? (
        <Card>
          <EmptyState title="Could not load customers">
            {error.message}
          </EmptyState>
        </Card>
      ) : total === 0 && !q ? (
        <Card>
          <div className="mb-4 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
            How this flows: 1) Enquiries land in Leads — winning one converts it
            into a customer here. 2) You can also add a customer directly with{" "}
            <b>+ Add customer</b>; billing particulars stay optional until their
            first invoice.
          </div>
          <EmptyState title="No customers yet">
            Customers appear here when a lead converts or you add one directly.
          </EmptyState>
        </Card>
      ) : (
        <div className="rounded-tt border border-tt-line bg-tt-card px-4 pt-1.5 pb-3.5">
          <div className="overflow-x-auto">
            <MembersTable rows={rows} q={q} sort={sort} dir={dir} />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[12.5px] text-tt-muted">
            <span>50 / page</span>
            <div className="flex items-center gap-2 whitespace-nowrap">
              {[
                { label: "‹ Prev", to: page - 1, on: page > 1 },
                { label: "Next ›", to: page + 1, on: page < pageCount },
              ].map(({ label, to, on }, i) => {
                const usp = new URLSearchParams();
                if (q) usp.set("q", q);
                if (sort !== "name") usp.set("sort", sort);
                if (dir !== "asc") usp.set("dir", dir);
                if (to > 1) usp.set("page", String(to));
                const qs = usp.toString();
                const cls = "rounded-md border px-[9px] py-[3px]";
                return (
                  <span key={label} className="contents">
                    {i === 1 && (
                      <span>
                        {page} of {pageCount}
                      </span>
                    )}
                    {on ? (
                      <a
                        href={`/customers${qs ? `?${qs}` : ""}`}
                        className={`${cls} border-tt-line bg-white hover:border-tt-navy hover:text-tt-navy`}
                      >
                        {label}
                      </a>
                    ) : (
                      <span className={`${cls} border-tt-line-soft opacity-50`}>
                        {label}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
        Billing particulars (address · state + code · GSTIN) are optional until
        first invoice — customers marked <b>Billing incomplete</b> will be
        prompted when you issue their first invoice. Invoices snapshot the
        particulars at issue.
      </div>
    </>
  );
}
