"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";
import { round2 } from "@/lib/invoices/preview";
import { calcV2 } from "@/lib/calc/engine";
import { sanitizePayload, type ScenarioPayload } from "@/lib/calc/scenario";
import { resolveTaxRates } from "@/lib/tax";
import { NUMERIC_12_2_MAX } from "@/lib/forms";

const NOT_SEEDED_MESSAGE =
  "ID sequences not seeded yet — Super Admin must seed in Settings.";
const GENERIC_ERROR = "Something went wrong — the change was not saved.";

function isNotSeeded(message: string | null | undefined) {
  return !!message && message.includes("NOT SEEDED");
}

/** numeric(12,2) ceiling — per_pax_price / total_price columns. */
/** numeric(6,3) ceiling — margin_percent column. */
const MARGIN_MAX = 999.999;

/** Map raw DB/RLS/constraint errors to human messages — never leak raw text. */
function friendly(message: string): string {
  if (message.includes("NOT SEEDED")) return NOT_SEEDED_MESSAGE;
  if (message.includes("not permitted") || message.includes("row-level security"))
    return "You don't have permission to do that.";
  return GENERIC_ERROR;
}

export type SavedScenario = {
  id: string;
  scenario_no: string;
  name: string;
  inputs: ScenarioPayload;
  pax: number;
  per_pax_price: number;
  margin_percent: number | null;
  created_at: string;
};

export type SaveScenarioResult =
  | { ok: true; scenario: SavedScenario }
  | { ok: false; error: string; notSeeded?: boolean };

export async function saveScenario(
  name: string,
  payload: unknown,
): Promise<SaveScenarioResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;

  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Give the scenario a name first." };
  if (trimmed.length > 200)
    return { ok: false, error: "Scenario name is too long (200 max)." };

  const clean = sanitizePayload(payload);
  if (!clean)
    return {
      ok: false,
      error: "Scenario data looks invalid — refresh and try again.",
    };

  // Server-side truth: resolve rates + recompute outputs with the pure engine.
  // Client-computed outputs are never trusted or stored.
  const { rates, fy } = await resolveTaxRates();
  const outputs = calcV2(clean.engine, rates);

  // Exact to the paisa (founder 2026-10-06, replaces rounding rule 7's whole
  // rupee): per-pax in paise, total = per-pax × pax, so 6562.50 × 4 = 26250.
  const perPax = round2(outputs.customerPaysPerHead);
  const pax = Math.max(1, Math.round(clean.engine.pax));

  // numeric(12,2) overflow guard — reject before the DB throws a raw error
  if (
    !Number.isFinite(perPax) ||
    perPax < 0 ||
    perPax > NUMERIC_12_2_MAX ||
    perPax * pax > NUMERIC_12_2_MAX
  )
    return { ok: false, error: "Amounts too large — reduce the numbers and try again." };

  // clamp to numeric(6,3) — extreme price-first inputs can blow past ±999%
  const margin = Math.max(
    -MARGIN_MAX,
    Math.min(MARGIN_MAX, Math.round(outputs.marginPct * 1000) / 1000),
  );

  // Writes are RPC-only (migration 009): direct table INSERT is revoked, so
  // the sanitize + recompute above can't be bypassed via PostgREST.
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("save_calc_scenario", {
      p_payload: {
        name: trimmed,
        inputs: clean,
        outputs,
        per_pax_price: perPax,
        pax,
        total_price: round2(perPax * pax),
        margin_percent: margin,
        tax_rules_fy: fy,
      },
    })
    .single();

  if (error)
    return {
      ok: false,
      error: friendly(error.message),
      notSeeded: isNotSeeded(error.message),
    };

  revalidatePath("/calculator");
  return { ok: true, scenario: data as unknown as SavedScenario };
}

export type DeleteScenarioResult =
  | { ok: true }
  | { ok: false; error: string };

export async function deleteScenario(
  id: string,
): Promise<DeleteScenarioResult> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return guard;
  if (!id) return { ok: false, error: GENERIC_ERROR };

  // Soft delete via definer RPC (migration 009) — sales can only delete
  // their own rows; nobody can resurrect or hard-delete through PostgREST.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_calc_scenario", {
    p_id: id,
  });

  if (error) return { ok: false, error: friendly(error.message) };
  if (!data)
    return {
      ok: false,
      error: "Couldn't delete — it may be gone already.",
    };

  revalidatePath("/calculator");
  return { ok: true };
}
