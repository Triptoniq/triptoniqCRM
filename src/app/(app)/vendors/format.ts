// Pure helpers for the vendor pages (no Supabase imports).

export const VENDOR_CATEGORIES = [
  "hotel",
  "transport",
  "activity",
  "airline",
  "visa",
  "guide",
  "other",
] as const;
export type VendorCategory = (typeof VENDOR_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<VendorCategory, string> = {
  hotel: "Hotel",
  transport: "Transport",
  activity: "Activity",
  airline: "Airline",
  visa: "Visa",
  guide: "Guide",
  other: "Other",
};
