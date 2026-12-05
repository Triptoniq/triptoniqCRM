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
  pipeline: "quoted",
  quoted: "quoted",
};

/** The sales sheet's Status words → CRM stage; anything else (blank, unknown) → null = stays New. */
export function sheetStatus(v: string): SheetStatus | null {
  return SHEET_STATUS[v.trim().toLowerCase().replace(/\s+/g, " ")] ?? null;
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
  | "status"
  | "comment"
  | "lead_date"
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
  ["status", "Status (sheet)"],
  ["comment", "Comment → lead update"],
  ["lead_date", "Lead date"],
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
    email: "email",
    id: "leadgen_id",
    leadgen_id: "leadgen_id",
    lead_id: "leadgen_id",
    created_time: "meta",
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
  };
  if (exact[h]) return exact[h];
  if (h.includes("destination")) return "destination";
  if (h.includes("travelling") || h.includes("traveling")) return "travelling_with";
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
        case "status":
          p.status = sheetStatus(v);
          break;
        case "comment":
          p.comment = v;
          break;
        case "lead_date":
          p.meta.lead_date = v;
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
