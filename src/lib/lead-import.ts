/**
 * Pure helpers for the leads CSV import (team's Google-Sheet exports).
 * No React / Supabase so `lead-import.test.ts` runs them directly.
 */

import type { ImportRowPayload } from "@/app/(app)/leads/actions";

/** "Internal Sheet- Meta Leads - Phuket & Krabi Oct.csv" → "Phuket & Krabi"; no " - " part → "". */
export function destinationFromFilename(filename: string): string {
  const parts = filename.replace(/\.csv$/i, "").split(" - ");
  if (parts.length < 2) return "";
  return parts
    .pop()!
    .replace(/\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(\s+\d{2,4})?$/i, "")
    .trim();
}

export type SheetStatus = "contacted" | "quoted" | "lost";

const SHEET_STATUS: Record<string, SheetStatus> = {
  cancel: "lost",
  cancelled: "lost",
  lost: "lost",
  cna: "contacted",
  ghosted: "contacted",
  "in connect": "contacted",
  postponed: "contacted",
  contacted: "contacted",
  "in process": "contacted",
  pipeline: "quoted",
  quoted: "quoted",
};

/** The sales sheet's Status words → CRM stage; anything else (blank, unknown) → null = stays New. */
export function sheetStatus(v: string): SheetStatus | null {
  return SHEET_STATUS[v.trim().toLowerCase().replace(/\s+/g, " ")] ?? null;
}

const p2 = (n: number) => String(n).padStart(2, "0");
const toIST = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 19) + "+05:30";

/**
 * A sheet date or Meta's created_time → IST timestamp; null when it isn't a real date.
 * Reads "2/6/2026 13:42:53", "10/4/26", "2026-02-26" and "2026-09-24T10:00:00+0000".
 * Google Sheets writes month first; `dayFirst` is for sheets that don't.
 */
export function sheetDate(v: string, dayFirst = false): string | null {
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const ms = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(ms) ? null : toIST(ms);
  }
  const m = s.match(/^(\d{1,4})[-/](\d{1,2})[-/](\d{2,4})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?)?$/i);
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [y, mo, d] = m[1]!.length === 4 ? [a, b, c] : dayFirst ? [c, b, a] : [c, a, b];
  let h = Number(m[4] ?? 0);
  if (m[7]) h = (h % 12) + (m[7].toLowerCase() === "pm" ? 12 : 0);
  const out = `${y < 100 ? 2000 + y : y}-${p2(mo)}-${p2(d)}T${p2(h)}:${m[5] ?? "00"}:${m[6] ?? "00"}+05:30`;
  const ms = Date.parse(out);
  return !Number.isNaN(ms) && toIST(ms) === out ? out : null; // 30 Feb → null
}

/** Sheet name → the one staff member it fits ("Mishra Khushi Shyam" → "Khushi"); none or several → null. */
export function matchStaff(name: string, staff: { id: string; name: string }[]): string | null {
  const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);
  const have = new Set(words(name));
  const hits = staff.filter((s) => words(s.name).length > 0 && words(s.name).every((w) => have.has(w)));
  return hits.length === 1 ? hits[0]!.id : null;
}

/** Meta form answer "me_and_my_partner" → "Me and my partner". */
export function prettyAnswer(v: string): string {
  const s = v.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Shared with the Meta webhook (meta/lead.ts) so both paths read form answers alike.
/** "₹75,000" / "75000" / "1,20,000" → number; ranges and words → null (kept in note). */
export function parseBudget(v: string): number | null {
  const s = v.replace(/[₹,\s]|rs\.?|inr/gi, "");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/** "2" / "2 adults" / "4 people" → int in 1..99; anything else → null. */
export function parsePax(v: string): number | null {
  const m = v.match(/\d+/g);
  if (!m || m.length !== 1) return null; // "2-4", "2 adults 1 child" are ambiguous
  const n = parseInt(m[0]!, 10);
  return n >= 1 && n <= 99 ? n : null;
}

export type MapTarget =
  | "name"
  | "phone"
  | "email"
  | "leadgen_id"
  | "destination"
  | "pax"
  | "budget"
  | "within_budget"
  | "travelling_with"
  | "call_slot"
  | "status"
  | "comment"
  | "lead_date"
  | "contacted_on"
  | "follow_up"
  | "owner"
  | "note"
  | "meta"
  | "skip";

export const TARGET_LABELS: [MapTarget, string][] = [
  ["name", "Lead name"],
  ["phone", "Phone"],
  ["email", "Email"],
  ["leadgen_id", "External ID"],
  ["destination", "Destination interest"],
  ["pax", "Pax"],
  ["budget", "Budget"],
  ["within_budget", "Within budget (yes/no)"],
  ["travelling_with", "Travelling with"],
  ["call_slot", "Call time slot"],
  ["status", "Status (sheet)"],
  ["comment", "Comment → lead update"],
  ["lead_date", "Lead date & time"],
  ["contacted_on", "Last contacted on"],
  ["follow_up", "Next follow-up date"],
  ["owner", "Assigned to"],
  ["note", "Note"],
  ["meta", "Campaign / meta"],
  ["skip", "— skip —"],
];

/** Known headers preselect; any other column with data → meta (shows under Form answers). */
export function defaultTarget(header: string, sample: string): MapTarget {
  // "Full Name" / "Phone Number" → full_name / phone_number
  const h = header.toLowerCase().trim().replace(/\?$/, "").replace(/\s+/g, "_");
  const exact: Record<string, MapTarget> = {
    full_name: "name",
    name: "name",
    phone_number: "phone",
    phone: "phone",
    contact_number: "phone",
    mobile_number: "phone",
    email: "email",
    email_address: "email",
    id: "leadgen_id",
    leadgen_id: "leadgen_id",
    lead_id: "leadgen_id",
    created_time: "lead_date",
    timestamp: "lead_date",
    planned_time: "meta",
    actual_time: "contacted_on",
    assigned_to: "owner",
    ad_id: "meta",
    ad_name: "meta",
    adset_id: "meta",
    adset_name: "meta",
    campaign_id: "meta",
    campaign_name: "meta",
    form_id: "meta",
    form_name: "meta",
    platform: "meta",
    status: "status",
    comment: "comment",
    comments: "comment",
    remarks: "comment",
    internal_remark: "comment",
  };
  if (exact[h]) return exact[h];
  if (h.includes("destination")) return "destination";
  if (/^(next_)?follow[-_ ]?up/.test(h)) return "follow_up";
  if (h.includes("travelling") || h.includes("traveling")) return "travelling_with";
  if (h.includes("call")) return "call_slot";
  if (h.includes("pax") || h.includes("traveller") || h.includes("traveler"))
    return "pax";
  // "…is this within your budget?" is a yes/no answer, not an amount
  if (h.includes("budget")) return h.includes("within") ? "within_budget" : "budget";
  if (!sample) return "skip";
  if (/^\d{1,4}[-/]\d{1,2}[-/]\d{2,4}/.test(sample)) return "lead_date";
  return "meta";
}

export function buildPayload(
  headers: string[],
  rows: string[][],
  mapping: Record<string, MapTarget>,
  destination: string,
): ImportRowPayload[] {
  // one day above 12 in first place means the whole sheet writes day first
  const dateCols = headers.flatMap((h, i) =>
    ["lead_date", "contacted_on", "follow_up"].includes(mapping[h] ?? "") ? [i] : [],
  );
  const dayFirst = rows.some((r) =>
    dateCols.some((i) => Number((r[i] ?? "").trim().match(/^(\d{1,2})[-/]\d{1,2}[-/]/)?.[1] ?? 0) > 12),
  );
  return rows.map((r) => {
    const raw: Record<string, string> = {};
    headers.forEach((h, i) => (raw[h] = r[i] ?? ""));
    const p: ImportRowPayload = {
      raw,
      name: null,
      phone: null,
      email: null,
      leadgenId: null,
      destination: null,
      pax: null,
      budget: null,
      note: null,
      meta: {},
      status: null,
      comment: null,
      leadAt: null,
      contactedOn: null,
      followUpOn: null,
      owner: null,
    };
    headers.forEach((h, i) => {
      const v = (r[i] ?? "").trim();
      if (!v) return;
      switch (mapping[h]) {
        case "name":
          p.name = v;
          break;
        case "phone":
          p.phone = v.replace(/^p:/i, ""); // Meta exports write "p:+91…"
          break;
        case "email":
          p.email = v;
          break;
        case "leadgen_id":
          p.leadgenId = v;
          break;
        case "destination":
          p.destination = v;
          break;
        case "pax":
        case "budget": {
          // ranges / words ("2 adults 1 child", "₹50k - 1L") → null, answer kept in the note
          const n = mapping[h] === "pax" ? parsePax(v) : parseBudget(v);
          if (n === null) {
            const line = `${h.replace(/_/g, " ").trim()}: ${v}`;
            p.note = p.note ? `${p.note} · ${line}` : line;
          }
          p[mapping[h] as "pax" | "budget"] = n;
          break;
        }
        case "within_budget":
        case "travelling_with":
          p.meta[mapping[h]] = prettyAnswer(v);
          break;
        case "call_slot":
          p.meta.call_slot = v;
          break;
        case "status":
          p.status = sheetStatus(v);
          break;
        case "comment":
          p.comment = p.comment ? `${p.comment} · ${v}` : v;
          break;
        case "lead_date":
          p.meta.lead_date ??= v;
          p.leadAt ??= sheetDate(v, dayFirst);
          break;
        case "contacted_on":
          p.contactedOn = sheetDate(v, dayFirst)?.slice(0, 10) ?? null;
          break;
        case "follow_up":
          p.followUpOn = sheetDate(v, dayFirst)?.slice(0, 10) ?? null;
          break;
        case "owner":
          p.owner = v;
          break;
        case "note":
          p.note = p.note ? `${p.note} · ${v}` : v;
          break;
        case "meta":
          p.meta[h.toLowerCase().trim()] = v;
          break;
      }
    });
    if (!p.destination && destination.trim()) p.destination = destination.trim();
    return p;
  });
}
