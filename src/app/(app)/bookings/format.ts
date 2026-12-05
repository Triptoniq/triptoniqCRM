/** Display helpers local to the bookings pages (small duplication over coupling). */

export type BookingType = "tour" | "flight" | "service";
export type PaymentStatus = "unpaid" | "partial" | "paid" | "refund_due";
export type PaymentMethod = "upi" | "bank" | "cash" | "cheque";

/** Booking payment_status → chip label (design-system §6.1 vocabulary). */
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  partial: "Partially paid",
  paid: "Paid",
  refund_due: "Refund due",
};

/** Booking type → uppercase chip per mockups (TOUR navy · FLIGHT gold · SERVICE slate). */
export const TYPE_CHIP: Record<
  BookingType,
  { label: string; variant: "navy" | "gold" | "slate" }
> = {
  tour: { label: "TOUR", variant: "navy" },
  flight: { label: "FLIGHT", variant: "gold" },
  service: { label: "SERVICE", variant: "slate" },
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  upi: "UPI",
  bank: "Bank transfer",
  cash: "Cash",
  cheque: "Cheque",
};

/** 312000 → "₹3,12,000"; paise only when there are any (6562.5 → "₹6,562.50"). */
export function formatMoney(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  return formatPaise(n);
}

/** Invoice amounts keep paise: 462.5 → "₹462.50", 21425 → "₹21,425". */
export function formatPaise(n: number): string {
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

/** ISO timestamp/date → "02 Jul 2026". */
export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

/** Today's date in IST as YYYY-MM-DD (payment-date default). */
export function todayIST(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** Timestamp → its IST calendar date as YYYY-MM-DD (not the UTC date). */
export function istDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** Pour the total received into milestones in order: [500, 1000] + 700 → [500, 200]. */
export function allocateToMilestones(amounts: number[], received: number): number[] {
  let left = received;
  return amounts.map((a) => {
    const got = Math.min(a, Math.max(0, left));
    left -= got;
    return Math.round(got * 100) / 100;
  });
}

/** Milestone chip label. "Overdue" is computed, never stored (design-system §6.1). */
export function milestoneStatus(
  amount: number,
  paidAgainst: number,
  dueDate: string | null,
  today: string,
): "Paid" | "Part-paid" | "Overdue" | "Upcoming" {
  if (paidAgainst >= amount) return "Paid";
  if (dueDate && dueDate < today) return "Overdue";
  if (paidAgainst > 0) return "Part-paid";
  return "Upcoming";
}

/**
 * WhatsApp payment reminder (044). Polite, names the booking, the amount
 * still due on this milestone and the date. Returns a wa.me link; with no
 * phone on file the staff member picks the chat in WhatsApp.
 */
export function reminderLink(input: {
  name: string | null;
  phone: string | null;
  bookingNo: string;
  label: string;
  amount: number;
  dueDate: string | null;
  today: string;
}): string {
  const first = (input.name ?? "").trim().split(/\s+/)[0];
  const when = !input.dueDate
    ? ""
    : input.dueDate < input.today
      ? ` was due on ${formatDate(input.dueDate)}`
      : ` is due on ${formatDate(input.dueDate)}`;
  const text =
    `Hi${first ? ` ${first}` : ""}, a gentle reminder from TripToniq: the ${input.label.toLowerCase()} ` +
    `payment of ${formatPaise(input.amount)} for booking ${input.bookingNo}${when}. ` +
    `Please share the payment reference once done. Thank you!`;
  const digits = (input.phone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
