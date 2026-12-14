import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { LeadsBoard, type EnquiryRow, type ReviewRow } from "./LeadsBoard";

export const dynamic = "force-dynamic";

const SELECT =
  "id, enquiry_no, member_id, name, phone, email, source, meta, destination_interest, budget, pax, travel_type, call_slot, status, lost_reason, owner_profile_id, created_at, updated_at, won_at, last_update_on, last_update_note, next_follow_up_on, owner:profiles!enquiries_owner_profile_id_fkey(name)";
const PAGE = 1000; // Supabase's per-request row cap
const BOARD_META = ["platform", "campaign_name", "ad_name", "Enquiry No"];

/** Every lead the caller can see (RLS), newest first, read 1000 at a time.
 *  ponytail: whole list goes to the browser (~7k leads today); move search and
 *  columns server-side if this passes ~30k. */
async function allEnquiries(supabase: Awaited<ReturnType<typeof createClient>>) {
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("enquiries")
      .select(SELECT)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) return { data: null, error };
    // the board reads only these meta keys (card tooltip + search); the lead page shows the rest
    // and the card's footer line holds only the start of a lost reason (full text on the lead page)
    for (const r of data as { meta: Record<string, unknown> | null; lost_reason: string | null }[]) {
      r.meta = Object.fromEntries(Object.entries(r.meta ?? {}).filter(([k]) => BOARD_META.includes(k)));
      if (r.lost_reason && r.lost_reason.length > 80) r.lost_reason = r.lost_reason.slice(0, 80) + "…";
    }
    rows.push(...data);
    if (data.length < PAGE) return { data: rows, error: null };
  }
}

export default async function LeadsPage() {
  const supabase = await createClient();
  const session = await getSessionProfile();

  const [{ data: enquiries, error }, { data: reviews, error: reviewsError }] = await Promise.all([
    allEnquiries(supabase),
    supabase
      .from("enquiry_review_queue")
      .select(
        "id, enquiry_id, candidate_member_id, reason, detail, created_at, candidate:members!enquiry_review_queue_candidate_member_id_fkey(id, member_no, name, phone, email, created_at)",
      )
      .eq("status", "open")
      .order("created_at", { ascending: true }),
  ]);

  const canWrite = ["super_admin", "admin", "sales", "ops"].includes(
    session?.profile.role_key ?? "",
  );

  // A failed query must not look like an empty pipeline (e.g. a missing migration).
  const loadError = error ?? reviewsError;
  if (loadError)
    return (
      <>
        <h1 className="mb-[18px] text-tt-h1 font-semibold">Leads</h1>
        <Card>
          <EmptyState title="Could not load leads">{loadError.message}</EmptyState>
        </Card>
      </>
    );

  return (
    <LeadsBoard
      enquiries={(enquiries ?? []) as unknown as EnquiryRow[]}
      reviews={(reviews ?? []) as unknown as ReviewRow[]}
      meId={session?.profile.id ?? ""}
      canWrite={canWrite}
    />
  );
}
