export type ChipVariant =
  | "green"
  | "amber"
  | "red"
  | "slate"
  | "gold"
  | "navy";

const VARIANT_CLASSES: Record<ChipVariant, string> = {
  green: "bg-tt-green-soft text-tt-green",
  amber: "bg-tt-amber-soft text-tt-amber",
  red: "bg-tt-red-soft text-tt-red",
  slate: "bg-tt-slate-soft text-tt-slate",
  gold: "bg-tt-gold-soft text-tt-gold-ink",
  navy: "bg-tt-navy-soft text-tt-navy",
};

/**
 * Full status vocabulary (design-system.md §6.1 / BRIEF.md — binding).
 * "Overdue" is a computed display state, never stored, always red.
 */
export const STATUS_VARIANT = {
  // Leads (kanban stages)
  New: "navy",
  Contacted: "slate",
  Quoted: "gold",
  Won: "green",
  Lost: "red",
  // Lead sources
  "Meta Lead Ad": "navy",
  WhatsApp: "green",
  Referral: "gold",
  "Walk-in": "slate",
  // Proposals
  Draft: "navy",
  Sent: "slate",
  Viewed: "gold",
  "Viewed 2×": "gold",
  Accepted: "green",
  Declined: "red",
  Expired: "red",
  // Bookings (payment_status)
  Unpaid: "slate",
  "Partially paid": "amber",
  Paid: "green",
  "Refund due": "red",
  // Invoices (short form "Part-paid" — vocabulary decision 2026-07-23)
  "Part-paid": "amber",
  "Credit note": "slate",
  Overdue: "red",
  // Consent / billing
  Given: "green",
  Pending: "amber",
  Complete: "green",
  "Billing incomplete": "amber",
  // Misc display states
  "Due soon": "amber",
  Upcoming: "slate",
} as const satisfies Record<string, ChipVariant>;

export type Status = keyof typeof STATUS_VARIANT;

type StatusChipProps =
  | { status: Status; variant?: never; children?: never }
  | { status?: never; variant: ChipVariant; children: React.ReactNode };

export function StatusChip(props: StatusChipProps) {
  const variant = props.status ? STATUS_VARIANT[props.status] : props.variant;
  return (
    <span
      className={`inline-block rounded-tt-pill px-[9px] py-[2px] text-tt-xs font-semibold ${VARIANT_CLASSES[variant]}`}
    >
      {props.status ?? props.children}
    </span>
  );
}
