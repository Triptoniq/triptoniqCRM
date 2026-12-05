import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { resolveTaxRates } from "@/lib/tax";
import { CalculatorView } from "./CalculatorView";
import type { SavedScenario } from "./actions";
import type { RateCard } from "@/lib/rate-cards";
import { FLIGHT_TRIAL_ROLES } from "@/lib/flight-search";
import { todayIST } from "../bookings/format";

export const dynamic = "force-dynamic";

export default async function CalculatorPage() {
  const supabase = await createClient();
  const [session, tax, { data: scenarios }, { data: rates }] = await Promise.all([
    getSessionProfile(),
    resolveTaxRates(),
    supabase
      .from("calc_scenarios")
      .select(
        "id, scenario_no, name, inputs, pax, per_pax_price, margin_percent, created_at",
      )
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(50),
    // rates still usable (season not over) from live vendors; RLS: sales read
    supabase
      .from("vendor_rate_cards")
      .select("id, item, unit, rate, valid_from, valid_to, vendor:vendors!inner(name, deleted_at)")
      .is("vendor.deleted_at", null)
      .or(`valid_to.is.null,valid_to.gte.${todayIST()}`)
      .order("item")
      .limit(500),
  ]);

  const canWrite = ["super_admin", "admin", "sales", "ops"].includes(
    session?.profile.role_key ?? "",
  );

  return (
    <CalculatorView
      taxRates={tax.rates}
      taxDefaulted={tax.defaulted}
      scenarios={(scenarios ?? []) as unknown as SavedScenario[]}
      rateCards={(rates ?? []).map((r) => ({
        id: r.id,
        vendor_name: (r.vendor as unknown as { name: string }).name,
        item: r.item,
        unit: r.unit as RateCard["unit"],
        rate: Number(r.rate),
        valid_from: r.valid_from,
        valid_to: r.valid_to,
      }))}
      canWrite={canWrite}
      liveFares={
        process.env.FLIGHT_SEARCH_TRIAL === "1" &&
        FLIGHT_TRIAL_ROLES.includes(session?.profile.role_key ?? "hr")
      }
    />
  );
}
