// Pure helpers for the trip pages.
import type { ChipVariant } from "@/components/ui/StatusChip";

export type TripStatus = "planning" | "confirmed" | "completed" | "cancelled";

export const STATUS_CHIP: Record<TripStatus, { label: string; variant: ChipVariant }> = {
  planning: { label: "Planning", variant: "slate" },
  confirmed: { label: "Confirmed", variant: "green" },
  completed: { label: "Completed", variant: "navy" },
  cancelled: { label: "Cancelled", variant: "red" },
};

/** "2026-12-01".."2026-12-05" → 5 days; null when either date is missing. */
export function tripDays(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

/** Day N of a trip starting `start` → "12 Dec" (UTC math on the date only). */
export function dayDate(start: string, dayNo: number): string {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dayNo - 1);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
}

/** Days to show: the trip's length, but never fewer than the last planned day; at least 1. */
export function itineraryDayCount(days: number | null, items: { day_no: number }[]): number {
  return Math.max(1, days ?? 0, ...items.map((i) => i.day_no));
}

/**
 * Most countries want a passport valid 6 months past the return date.
 * Compares against the trip end (else start, else today) as YYYY-MM-DD.
 */
export function passportWarning(
  expiry: string | null,
  tripEnd: string | null,
  today: string,
): "missing" | "expired" | "expires-before-return" | "under-6-months" | null {
  if (!expiry) return "missing";
  if (expiry < today) return "expired";
  const ref = tripEnd && tripEnd > today ? tripEnd : today;
  if (expiry < ref) return "expires-before-return";
  const d = new Date(`${ref}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 6);
  return expiry < d.toISOString().slice(0, 10) ? "under-6-months" : null;
}

/** Fills a task's WhatsApp text ({first_name}, {trip}, {date}) and returns a
 *  wa.me link to that customer; with no phone the staff member picks the chat. */
export function taskWhatsAppLink(
  template: string,
  to: { name: string | null; phone: string | null },
  trip: { name: string; start_date: string | null },
): string {
  const first = (to.name ?? "").trim().split(/\s+/)[0] || "there";
  const date = trip.start_date
    ? new Date(`${trip.start_date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
    : "your travel date";
  const text = template.replaceAll("{first_name}", first).replaceAll("{trip}", trip.name).replaceAll("{date}", date);
  return `https://wa.me/${(to.phone ?? "").replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}
