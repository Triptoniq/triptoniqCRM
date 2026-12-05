import { type NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";
import {
  appSecretProof,
  GRAPH_LEAD_FIELDS,
  isTemporaryGraphError,
  mapGraphLead,
  parseLeadgenRefs,
  verifySignature,
  type GraphLead,
  type LeadgenRef,
} from "@/lib/meta/lead";

/**
 * Meta Lead Ads webhook (brief M2).
 *   GET  — subscription verify challenge (hub.verify_token must match).
 *   POST — X-Hub-Signature-256 checked over the raw body, then each leadgen
 *          id is fetched from the Graph API and run through
 *          create_enquiry_pipeline (dedupes on leadgen_id).
 * Every delivery is recorded as an import batch (source meta_webhook) with one
 * import_rows row per lead, so a failed fetch/mapping/RPC is never silent —
 * it sits in import_rows as 'rejected' with the error and the raw payload.
 * Public route: proxy allowlists this path; the signature IS the auth.
 */

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;
const GRAPH_TIMEOUT_MS = 8000;

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const expected = process.env.META_VERIFY_TOKEN;
  if (
    expected &&
    p.get("hub.mode") === "subscribe" &&
    p.get("hub.verify_token") === expected &&
    p.get("hub.challenge")
  ) {
    return new NextResponse(p.get("hub.challenge"), {
      status: 200,
      headers: { "content-type": "text/plain" },
    });
  }
  return new NextResponse("forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  if (!(await hitRateLimit(`meta-webhook:${clientIp(req.headers)}`, 60, 120))) {
    return new NextResponse("rate limited", { status: 429 });
  }

  const appSecret = process.env.META_APP_SECRET;
  if (!appSecret) {
    console.error("[meta-webhook] META_APP_SECRET is not set");
    return new NextResponse("not configured", { status: 503 });
  }

  const raw = await req.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return new NextResponse("payload too large", { status: 413 });
  }
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), appSecret)) {
    return new NextResponse("invalid signature", { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("bad json", { status: 400 });
  }

  const refs = parseLeadgenRefs(body);
  if (refs.length === 0) return NextResponse.json({ ok: true, leads: 0 });

  const supabase = createAdminClient();
  const { data: batch, error: bErr } = await supabase
    .from("import_batches")
    .insert({
      source: "meta_webhook",
      filename: `webhook ${new Date().toISOString()}`,
      row_count: refs.length,
    })
    .select("id")
    .single();
  if (bErr || !batch) {
    // Nothing recorded yet — a non-200 makes Meta retry the delivery.
    console.error("[meta-webhook] batch insert failed:", bErr?.message);
    return new NextResponse("storage unavailable", { status: 500 });
  }

  const counts = { imported: 0, review: 0, duplicate: 0, rejected: 0 };
  let retry = false;
  for (const ref of refs) {
    const { status, temporary } = await processLead(supabase, batch.id, ref, appSecret);
    counts[status]++;
    retry ||= temporary;
  }

  await supabase
    .from("import_batches")
    .update({
      imported_count: counts.imported,
      review_count: counts.review,
      rejected_count: counts.rejected,
      status: "done",
    })
    .eq("id", batch.id);

  // A temporary Graph failure (timeout, 5xx, 429, token problem) → non-200 so
  // Meta re-delivers; leads that did import come back as 'duplicate' (dedupe on
  // leadgen_id). Permanent errors (bad id, mapping) stay 200: a retry won't fix them.
  if (retry) return NextResponse.json({ ok: false, retry: true, ...counts }, { status: 503 });
  return NextResponse.json({ ok: true, leads: refs.length, ...counts });
}

type Admin = ReturnType<typeof createAdminClient>;
type RowStatus = "imported" | "review" | "duplicate" | "rejected";

async function processLead(
  supabase: Admin,
  batchId: string,
  ref: LeadgenRef,
  appSecret: string,
): Promise<{ status: RowStatus; temporary: boolean }> {
  const { data: row, error: rowErr } = await supabase
    .from("import_rows")
    .insert({ batch_id: batchId, raw: { webhook: ref.raw } })
    .select("id")
    .single();
  if (rowErr || !row) {
    console.error("[meta-webhook] import_rows insert failed:", ref.leadgenId, rowErr?.message);
    return { status: "rejected", temporary: true };
  }

  const finish = async (
    status: RowStatus,
    error: string | null = null,
    enquiryId: string | null = null,
    extraRaw?: Record<string, unknown>,
  ) => {
    await supabase
      .from("import_rows")
      .update({
        status,
        error: error?.slice(0, 1000) ?? null,
        enquiry_id: enquiryId,
        ...(extraRaw ? { raw: { webhook: ref.raw, ...extraRaw } } : {}),
      })
      .eq("id", row.id);
    return { status, temporary: false };
  };

  const fetched = await fetchLead(ref.leadgenId, appSecret);
  if (!fetched.ok) {
    const r = await finish("rejected", `graph${fetched.temporary ? " (Meta will retry)" : ""}: ${fetched.error}`);
    return { ...r, temporary: fetched.temporary };
  }

  const lead = mapGraphLead(fetched.lead);
  if (!lead.name) return finish("rejected", "missing lead name", null, { graph: fetched.lead });

  const meta: Record<string, string> = { ...lead.meta };
  if (ref.pageId) meta.page_id = ref.pageId;

  const { data, error } = await supabase.rpc("create_enquiry_pipeline", {
    p_name: lead.name,
    p_phone: lead.phone,
    p_email: lead.email,
    p_source: "meta_lead_ads",
    p_destination: lead.destination,
    p_budget: lead.budget,
    p_pax: lead.pax,
    p_note: lead.note,
    p_leadgen_id: ref.leadgenId,
    p_meta: meta,
    p_import_row_id: row.id,
  });
  if (error) return finish("rejected", `pipeline: ${error.message}`, null, { graph: fetched.lead });

  const result = (data as { enquiry_id: string; outcome: string }[] | null)?.[0];
  if (!result) return finish("rejected", "pipeline returned no row", null, { graph: fetched.lead });
  if (result.outcome === "duplicate") return finish("duplicate", null, result.enquiry_id);
  if (result.outcome === "review") return finish("review", null, result.enquiry_id);
  return finish("imported", null, result.enquiry_id);
}

async function fetchLead(
  leadgenId: string,
  appSecret: string,
): Promise<{ ok: true; lead: GraphLead } | { ok: false; error: string; temporary: boolean }> {
  const token = process.env.META_PAGE_ACCESS_TOKEN;
  // Config gaps count as temporary: once fixed, Meta's re-delivery recovers the lead.
  if (!token) return { ok: false, error: "META_PAGE_ACCESS_TOKEN is not set", temporary: true };
  const version = process.env.META_GRAPH_VERSION || "v23.0";
  const url = new URL(`https://graph.facebook.com/${version}/${leadgenId}`);
  url.searchParams.set("fields", GRAPH_LEAD_FIELDS);
  url.searchParams.set("access_token", token);
  url.searchParams.set("appsecret_proof", appSecretProof(token, appSecret));
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as
      | (GraphLead & { error?: { message?: string; code?: number } })
      | null;
    if (!res.ok || !json || json.error) {
      return {
        ok: false,
        error: `${res.status} ${json?.error?.message ?? "unreadable response"}`,
        temporary: isTemporaryGraphError(res.status, json?.error?.code),
      };
    }
    return { ok: true, lead: json };
  } catch (e) {
    // timeout / network
    return { ok: false, error: e instanceof Error ? e.message : "fetch failed", temporary: true };
  }
}
