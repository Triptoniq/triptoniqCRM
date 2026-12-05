/** Display helpers shared by the proposals pages. */

import { todayIST } from "../bookings/format.ts";

export type ProposalStatus =
  | "draft"
  | "sent"
  | "viewed"
  | "accepted"
  | "declined"
  | "expired";

export const STATUS_LABEL: Record<ProposalStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  viewed: "Viewed",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
};

/**
 * Display status: sent/viewed proposals past valid_until render as Expired
 * (computed, never stored — the DB keeps the real status for transitions).
 * "Today" is pinned to Asia/Kolkata; the DB's accept guard uses its own
 * current_date, so a ±1 day disagreement at the midnight boundary is accepted.
 */
export function displayStatus(
  status: ProposalStatus,
  validUntil: string | null,
): ProposalStatus {
  if (
    (status === "sent" || status === "viewed") &&
    validUntil &&
    validUntil < todayIST()
  )
    return "expired";
  return status;
}

/** 312000 → "₹3,12,000"; paise only when there are any (6562.5 → "₹6,562.50"). */
export function formatMoney(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  const whole = Math.round(n * 100) % 100 === 0;
  return "₹" + n.toLocaleString("en-IN", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/** 1460000 → "₹14.6L" (page-header shorthand). */
export function formatLakh(n: number): string {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  return formatMoney(n);
}

export { formatDate } from "../bookings/format.ts";

/** "+919831022908" → "919831022908" (wa.me path segment). */
export function waDigits(phone: string | null): string {
  return (phone ?? "").replace(/\D/g, "");
}
