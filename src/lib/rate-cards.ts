// Vendor rate cards (041) → calculator cost lines. Pure, so `node --test`
// covers it (rate-cards.test.ts).

export const RATE_UNITS = ["per_night", "per_person", "per_vehicle_day", "per_trip"] as const;
export type RateUnit = (typeof RATE_UNITS)[number];

export const UNIT_LABEL: Record<RateUnit, string> = {
  per_night: "per night",
  per_person: "per person",
  per_vehicle_day: "per vehicle-day",
  per_trip: "per trip",
};

/** What the quantity counts, shown next to the qty input. */
export const QTY_HINT: Record<RateUnit, string> = {
  per_night: "room-nights",
  per_person: "nights or days per person (1 if one-off)",
  per_vehicle_day: "vehicle-days",
  per_trip: "trips",
};

export type RateCard = {
  id: string;
  vendor_name: string;
  item: string;
  unit: RateUnit;
  rate: number;
  valid_from: string | null; // YYYY-MM-DD
  valid_to: string | null;
};

/** Season check on YYYY-MM-DD strings (compare as text); open ends allowed. */
export function validOn(card: Pick<RateCard, "valid_from" | "valid_to">, day: string): boolean {
  return (!card.valid_from || card.valid_from <= day) && (!card.valid_to || day <= card.valid_to);
}

/**
 * rate × qty → a calculator row. per_person prices one traveller, so it is a
 * per-head line; rooms, vehicles and trips are bought for the group.
 * Amount is whole rupees: calculator money inputs are digits-only.
 */
export function rateCardLine(card: RateCard, qty: number): {
  label: string;
  amount: string;
  basis: "head" | "group";
} {
  const q = Number.isFinite(qty) && qty > 0 ? qty : 1;
  return {
    label: `${card.vendor_name} — ${card.item} (₹${card.rate.toLocaleString("en-IN")} ${UNIT_LABEL[card.unit]} × ${q})`,
    amount: String(Math.round(card.rate * q)),
    basis: card.unit === "per_person" ? "head" : "group",
  };
}
