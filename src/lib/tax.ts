// Tax-rate resolution — the ONLY place FY logic lives (the engine never
// touches Date). Reads the FY-versioned tax_rules table; while it is empty
// (CA confirmation pending) we fall back to the engine defaults and the UI
// shows a "default rates" note chip.

import { createClient } from "@/lib/supabase/server";
import { DEFAULT_TAX_RATES, type TaxRates } from "@/lib/calc/engine";

/** Indian FY (Apr–Mar) in IST: 2026-07-23 → "26-27". There is no SQL
 *  equivalent — this function is the single source of FY truth. */
export function fyOf(d: Date): string {
  const ist = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "numeric",
  }).formatToParts(d);
  const year = Number(ist.find((p) => p.type === "year")!.value);
  const month = Number(ist.find((p) => p.type === "month")!.value);
  const [a, b] = month >= 4 ? [year, year + 1] : [year - 1, year];
  const yy = (n: number) => String(n % 100).padStart(2, "0");
  return `${yy(a)}-${yy(b)}`;
}

export type ResolvedTaxRates = {
  rates: TaxRates;
  fy: string;
  source: "db" | "default";
  /** Which rates fell back to engine defaults (drives the UI note chip). */
  defaulted: ("gst" | "tcs")[];
};

/** Current-FY gst_tour + tcs_intl_package from tax_rules (flat, no-threshold
 *  rows only). Each rate falls back to engine DEFAULT_TAX_RATES independently
 *  — a seeded GST row applies even while TCS is still pending CA. */
export async function resolveTaxRates(): Promise<ResolvedTaxRates> {
  const fy = fyOf(new Date());
  const supabase = await createClient();
  const { data } = await supabase
    .from("tax_rules")
    .select("rule_key, rate_percent")
    .eq("fy", fy)
    .is("threshold_min", null)
    .in("rule_key", ["gst_tour", "tcs_intl_package"]);

  const rate = (key: string) => {
    const rows = data?.filter((r) => r.rule_key === key) ?? [];
    // FAIL LOUD to defaults on >1 match: threshold slabs are Sprint 2 —
    // guessing which rate applies is worse than showing the default chip.
    if (rows.length !== 1) return null;
    const n = Number(rows[0].rate_percent);
    return Number.isFinite(n) ? n / 100 : null;
  };
  const gst = rate("gst_tour");
  const tcs = rate("tcs_intl_package");
  const defaulted: ("gst" | "tcs")[] = [
    ...(gst === null ? (["gst"] as const) : []),
    ...(tcs === null ? (["tcs"] as const) : []),
  ];
  return {
    fy,
    source: defaulted.length === 0 ? "db" : "default",
    defaulted,
    rates: {
      gst: gst ?? DEFAULT_TAX_RATES.gst,
      tcs: tcs ?? DEFAULT_TAX_RATES.tcs,
    },
  };
}
