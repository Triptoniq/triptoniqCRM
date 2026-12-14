import { createHmac, timingSafeEqual } from "node:crypto";
import { parseBudget, parsePax } from "../lead-import.ts";

/**
 * Pure Meta Lead Ads helpers — signature check, webhook parsing, Graph lead →
 * pipeline input mapping. No network, no Supabase, so it is unit tested
 * directly (`lead.test.ts`). The route handler owns all I/O.
 */

/** Verify `X-Hub-Signature-256: sha256=<hex>` over the RAW request body. */
export function verifySignature(
  rawBody: string,
  header: string | null,
  appSecret: string,
): boolean {
  if (!header || !appSecret || !header.startsWith("sha256=")) return false;
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  // length check first: timingSafeEqual throws on unequal lengths
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Graph `appsecret_proof` — binds the page token to our app secret. */
export function appSecretProof(accessToken: string, appSecret: string): string {
  return createHmac("sha256", appSecret).update(accessToken).digest("hex");
}

export type LeadgenRef = {
  leadgenId: string;
  pageId: string | null;
  formId: string | null;
  adId: string | null;
  createdTime: number | null;
  /** the untouched change value, kept for import_rows.raw */
  raw: Record<string, unknown>;
};

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== ""
    ? v.trim()
    : typeof v === "number"
      ? String(v)
      : null;

/** Pull every `leadgen` change out of a page webhook body. Unknown shapes → []. */
export function parseLeadgenRefs(body: unknown): LeadgenRef[] {
  if (!body || typeof body !== "object") return [];
  const b = body as { object?: unknown; entry?: unknown };
  if (b.object !== "page" || !Array.isArray(b.entry)) return [];
  const out: LeadgenRef[] = [];
  const seen = new Set<string>();
  for (const entry of b.entry) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const ch of changes) {
      const c = ch as { field?: unknown; value?: unknown };
      if (c?.field !== "leadgen" || !c.value || typeof c.value !== "object") continue;
      const v = c.value as Record<string, unknown>;
      const leadgenId = str(v.leadgen_id);
      if (!leadgenId || !/^\d{1,32}$/.test(leadgenId) || seen.has(leadgenId)) continue;
      seen.add(leadgenId);
      out.push({
        leadgenId,
        pageId: str(v.page_id),
        formId: str(v.form_id),
        adId: str(v.ad_id),
        createdTime: typeof v.created_time === "number" ? v.created_time : null,
        raw: v,
      });
    }
  }
  return out;
}

/** Subset of GET /{leadgen_id} we request. */
export type GraphLead = {
  id: string;
  created_time?: string;
  field_data?: { name?: string; values?: unknown[] }[];
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  form_id?: string;
  platform?: string;
  is_organic?: boolean;
};

export const GRAPH_LEAD_FIELDS =
  "id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,platform,is_organic";

export type MappedLead = {
  name: string | null;
  phone: string | null;
  email: string | null;
  destination: string | null;
  pax: number | null;
  budget: number | null;
  note: string | null;
  meta: Record<string, string>;
};

const LIMITS = { name: 120, phone: 40, email: 254, destination: 200, note: 1000, meta: 300 };
const clip = (v: string | null, n: number) => (v ? v.slice(0, n) : null);

/**
 * Map a Graph lead to pipeline input. Standard fields (full_name, phone_number,
 * email) map exactly; custom questions are matched by keyword like the CSV
 * importer's header mapping. Values that don't parse cleanly go into the note
 * so nothing the customer typed is lost. Phone stays raw — the DB normalizes.
 */
export function mapGraphLead(lead: GraphLead): MappedLead {
  const fields = new Map<string, string>();
  for (const f of lead.field_data ?? []) {
    const key = (f.name ?? "").toLowerCase().trim();
    const val = (f.values ?? []).map((x) => str(x)).filter(Boolean).join(", ");
    if (key && val) fields.set(key, val);
  }

  let name = fields.get("full_name") ?? null;
  if (!name) {
    const parts = [fields.get("first_name"), fields.get("last_name")].filter(Boolean);
    name = parts.length ? parts.join(" ") : null;
  }
  const phone = fields.get("phone_number") ?? fields.get("phone") ?? null;
  const email = fields.get("email") ?? null;

  const consumed = new Set(["full_name", "first_name", "last_name", "phone_number", "phone", "email"]);
  let destination: string | null = null;
  let pax: number | null = null;
  let budget: number | null = null;
  let callSlot: string | null = null;
  const notes: string[] = [];

  for (const [key, val] of fields) {
    if (consumed.has(key)) continue;
    const label = key.replace(/_/g, " ").replace(/\?$/, "");
    if (key.includes("destination") && !destination) {
      destination = val;
    } else if (/pax|traveller|traveler|people|persons|members|adults/.test(key) && pax === null) {
      pax = parsePax(val);
      if (pax === null) notes.push(`${label}: ${val}`);
    } else if (key.includes("call") && !callSlot) {
      callSlot = val; // DB trigger (068) normalizes to morning/afternoon/evening
    } else if (key.includes("budget") && budget === null) {
      budget = parseBudget(val);
      if (budget === null) notes.push(`${label}: ${val}`);
    } else {
      notes.push(`${label}: ${val}`);
    }
  }

  const meta: Record<string, string> = { leadgen_source: "webhook" };
  const metaKeys = [
    "created_time", "ad_id", "ad_name", "adset_id", "adset_name",
    "campaign_id", "campaign_name", "form_id", "platform",
  ] as const;
  for (const k of metaKeys) {
    const v = str(lead[k]);
    if (v) meta[k] = v.slice(0, LIMITS.meta);
  }
  if (lead.is_organic) meta.is_organic = "true";
  if (callSlot) meta.call_slot = callSlot.slice(0, LIMITS.meta);

  return {
    name: clip(name, LIMITS.name),
    phone: clip(phone, LIMITS.phone),
    email: clip(email, LIMITS.email),
    destination: clip(destination, LIMITS.destination),
    pax,
    budget,
    note: clip(notes.length ? notes.join(" · ") : null, LIMITS.note),
    meta,
  };
}

/** Worth a Meta re-delivery? 5xx / 429 / auth (expired or revoked page token,
 *  Graph code 190) can heal; anything else (bad id, missing permission on a
 *  form) won't. */
export function isTemporaryGraphError(status: number, code?: number): boolean {
  return status >= 500 || status === 429 || status === 401 || code === 190 || !status;
}
