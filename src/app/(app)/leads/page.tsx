import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { LeadsBoard, type EnquiryRow, type ReviewRow } from "./LeadsBoard";

export const dynamic = "force-dynamic";

// Won/Lost columns keep the last 90 days; open stages show everything.
const CLOSED_DAYS = 90;
const daysAgoIso = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

export default async function LeadsPage() {
  const supabase = await createClient();
  const closedSince = daysAgoIso(CLOSED_DAYS);
  const session = await getSessionProfile();

  const [{ data: enquiries, error }, { data: reviews, error: reviewsError }] = await Promise.all([
    supabase
      .from("enquiries")
      .select(
        "id, enquiry_no, member_id, name, phone, email, source, meta, destination_interest, budget, pax, travel_type, status, lost_reason, owner_profile_id, created_at, updated_at, won_at, last_update_on, last_update_note, next_follow_up_on, owner:profiles!enquiries_owner_profile_id_fkey(name)",
      )
      .or(`status.in.(new,contacted,quoted),updated_at.gte.${closedSince}`)
      .order("created_at", { ascending: false }),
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
