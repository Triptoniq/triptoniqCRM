/** Display helpers shared by the customers pages. */

/** List-page sortable columns → members column names. */
export const SORTABLE = {
  name: "name",
  phone: "phone",
  email: "email",
  state: "state_code",
  joined: "created_at",
} as const;

/** "+919831022908" → "+91 98310 22908"; anything else passes through. */
export function formatPhone(phone: string | null): string {
  if (!phone) return "—";
  const m = /^\+91([6-9]\d{4})(\d{5})$/.exec(phone);
  return m ? `+91 ${m[1]} ${m[2]}` : phone;
}

export { formatDate } from "../bookings/format.ts";

/** GST state / UT codes (place of supply). 25 merged into 26; 28 is retired (old AP). */
export const STATES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
};

/** Dropdown order: by name. (Object.entries would put "19" before "07".) */
export const STATE_OPTIONS = Object.entries(STATES).sort((a, b) =>
  a[1].localeCompare(b[1]),
);

export function formatState(code: string | null): string {
  if (!code) return "—";
  const name = STATES[code];
  return name ? `${name} (${code})` : code;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

/** enquiries.call_slot (068): when the customer asked to be called. */
export const CALL_SLOT_LABEL = {
  morning: "Morning (10 am – 1 pm)",
  afternoon: "Afternoon (1 pm – 5 pm)",
  evening: "Evening (5 pm – 8 pm)",
} as const;
export type CallSlot = keyof typeof CALL_SLOT_LABEL;

/** enquiries.status → chip label (design-system §6.1 vocabulary). */
export const ENQUIRY_STATUS_LABEL = {
  new: "New",
  contacted: "Contacted",
  quoted: "Quoted",
  won: "Won",
  lost: "Lost",
} as const;

/** enquiries.source → chip label + variant (design-system §6.1). */
export const SOURCE_CHIP: Record<
  string,
  { label: string; variant: "navy" | "green" | "gold" | "slate" }
> = {
  meta_lead_ads: { label: "Meta Lead Ad", variant: "navy" },
  whatsapp: { label: "WhatsApp", variant: "green" },
  referral: { label: "Referral", variant: "gold" },
  walk_in: { label: "Walk-in", variant: "slate" },
  website: { label: "Website", variant: "slate" },
  other: { label: "Other", variant: "slate" },
};

export type Consent = { at: string; granted: boolean };

export type MemberStats = {
  trips: number;
  ltv: number;
  consent: Consent | null;
};

/** Per-customer TRIPS (bookings not cancelled), LTV (their booked value) and
 *  current consent = the latest consent_records row (050: granted on proposal
 *  accept, or a withdrawal). Bookings are RLS-scoped, so sales get TRIPS/LTV
 *  from their own bookings only. */
export function memberStats(
  bookings: {
    member_id: string;
    total_amount: number | string;
    status: string;
  }[],
  consents: { member_id: string; granted: boolean; created_at: string }[],
): Map<string, MemberStats> {
  const out = new Map<string, MemberStats>();
  const get = (id: string) => {
    let s = out.get(id);
    if (!s) out.set(id, (s = { trips: 0, ltv: 0, consent: null }));
    return s;
  };
  for (const b of bookings) {
    if (b.status === "cancelled") continue;
    const s = get(b.member_id);
    s.trips += 1;
    s.ltv = Math.round((s.ltv + Number(b.total_amount)) * 100) / 100;
  }
  for (const c of consents) {
    const s = get(c.member_id);
    if (!s.consent || c.created_at > s.consent.at) s.consent = { at: c.created_at, granted: c.granted };
  }
  return out;
}
