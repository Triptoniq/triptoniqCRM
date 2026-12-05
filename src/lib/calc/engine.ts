// Calculator v2 — pure math engine. No I/O, no state, no imports.
// Ported AS-IS from Claude_TT_CRM_v2/lib/calc-v2/engine.ts (calc-port brief).
// One sanctioned change: tax rates are injected via the optional `taxRates`
// parameter (defaulting to DEFAULT_TAX_RATES) instead of hardcoded constants;
// the display tcsRate derives from the injected rate. Math is unchanged.
//
// Fixes the two critical bugs found by the Codex audit of v1 (lib/profitability.ts):
//   #1 TCS was computed on the ex-tax base; per Indian s.206C(1G) it must be
//      computed on the GST-INCLUSIVE amount. Golden property enforced here:
//      totalNetRevenue + gstAmount + tcsAmount === customerPaysTotal, to the paisa.
//   #2 TM cost leaked into flights-only quotes; v2 forces tmCount = 0 for
//      flights-only regardless of input.
//   #3 (medium) v1 had split-brain tripType/tcsType; v2 has a single tripType.

export type CalcV2Mode = 'fit' | 'git' | 'flights-only'
export type CostBasis = 'head' | 'group'

export interface CostLineV2 {
  id: string
  label: string
  amount: number
  basis: CostBasis
  intlOnly?: boolean
  isSystem?: boolean
}

export interface CalcV2Inputs {
  mode: CalcV2Mode
  tripType: 'domestic' | 'international'
  pax: number
  tripDays: number
  costLines: CostLineV2[]
  tmCount: number
  tmDailyRate: number
  foc: boolean
  overhead: number
  includeGST: boolean
  includeTCS: boolean
  serviceFee: number
  direction: 'cost-first' | 'price-first'
  targetMarginPct?: number
  sellingPricePerHead?: number
}

export interface CalcV2Result {
  vendorCostPerHead: number
  tmTravelCost: number
  tmWages: number
  opexTotal: number
  opexPerHead: number
  totalCostPerHead: number
  totalCost: number
  netPricePerHead: number
  sellingPricePerHead: number
  customerPaysPerHead: number
  gstAmount: number
  tcsRate: number
  tcsAmount: number
  totalNetRevenue: number
  customerPaysTotal: number
  marginAmount: number
  marginPct: number
  sensitivity: { pax: number; costPerHead: number; profit: number; marginPct: number }[]
}

// Tax rates as fractions. Sourced from a FY-versioned tax_rules table by the
// caller; the defaults preserve the FY 2026-27 behavior (GST 5%, flat TCS 2%
// international per founder decision 2026-07-23). Date/FY resolution lives
// OUTSIDE the engine — the engine never touches Date.
export interface TaxRates {
  gst: number // fraction, e.g. 0.05
  tcs: number // fraction, e.g. 0.02 (flat, international)
}
export const DEFAULT_TAX_RATES: TaxRates = { gst: 0.05, tcs: 0.02 }

// Owner ruling 2026-07-13: 1 TM per 20 travellers (was 18).
export const TM_PAX_RATIO = 20 // sensitivity re-derives TM count as ceil(pax / TM_PAX_RATIO)

// Single source of truth for the FOC land-package match AND the UI's default
// rows — the review found the UI shipping id 'land' while FOC matched
// 'land-package', silently no-opping. Keeping both here makes
// that divergence impossible.
export const LAND_PACKAGE_ID = 'land-package'
export const DEFAULT_COST_LINES: CostLineV2[] = [
  { id: LAND_PACKAGE_ID, label: 'Land package (hotels · meals · transfers)', amount: 0, basis: 'group', isSystem: true },
  { id: 'flights', label: 'Flights', amount: 0, basis: 'head', isSystem: true },
  { id: 'visa', label: 'Visa fee', amount: 0, basis: 'head', intlOnly: true, isSystem: true },
  { id: 'insurance', label: 'Insurance', amount: 0, basis: 'head', intlOnly: true, isSystem: true },
  { id: 'transport', label: 'Local transport', amount: 0, basis: 'group', isSystem: true },
  { id: 'misc', label: 'Misc buffer', amount: 0, basis: 'head', isSystem: true },
]

/** Non-finite -> 0, then floor. Guarantees a finite number >= floor. */
function fin(v: unknown, floor = 0): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0
  return n < floor ? floor : n
}

export function calcV2(inputs: CalcV2Inputs, taxRates: TaxRates = DEFAULT_TAX_RATES): CalcV2Result {
  const GST = taxRates.gst
  const TCS = taxRates.tcs

  const mode: CalcV2Mode = inputs.mode
  const flightsOnly = mode === 'flights-only'
  const intl = inputs.tripType === 'international'

  // ---- Guards (rule 9): every numeric normalized, never NaN/Infinity out ----
  const pax = fin(inputs.pax, 1)
  const tripDays = fin(inputs.tripDays, 1)
  // v1 critical bug #2 fix: TM cost must never leak into flights-only.
  const tmCount = flightsOnly ? 0 : fin(inputs.tmCount, 0)
  const tmDailyRate = fin(inputs.tmDailyRate, 0)
  const overhead = fin(inputs.overhead, 0)
  // serviceFee only participates in flights-only revenue (rule 3); ignored otherwise.
  const serviceFee = fin(inputs.serviceFee, 0)

  // intlOnly lines exist only for international trips (single tripType — no
  // v1-style tripType/tcsType divergence).
  const lines = (Array.isArray(inputs.costLines) ? inputs.costLines : [])
    .filter((l) => intl || !l.intlOnly)
    .map((l) => ({ ...l, amount: fin(l.amount, 0) }))

  const perHeadLines = lines.filter((l) => l.basis === 'head')
  const perHeadVendor = perHeadLines.reduce((s, l) => s + l.amount, 0)
  const groupVendor = lines
    .filter((l) => l.basis === 'group')
    .reduce((s, l) => s + l.amount, 0)

  const vendorCostPerHead = perHeadVendor + groupVendor / pax

  // ---- TM cost = travel + wages ----
  // TM travel counts per-HEAD-basis lines only. Per-GROUP lines contribute
  // NOTHING to TM travel: a group quote already covers the whole party, so an
  // extra TM rides on it at no marginal cost. When foc === true the vendor
  // gives the TM a free land package, so the 'land-package' per-head line is
  // excluded from TM travel (and only that line).
  const focDiscount = inputs.foc
    ? perHeadLines
        .filter((l) => l.id === LAND_PACKAGE_ID)
        .reduce((s, l) => s + l.amount, 0)
    : 0
  const tmTravelPerHead = fin(perHeadVendor - focDiscount, 0)
  const tmTravelCost = tmCount * tmTravelPerHead
  const tmWages = tmCount * tmDailyRate * tripDays

  const opexTotal = tmTravelCost + tmWages + overhead
  const opexPerHead = opexTotal / pax
  const totalCost = vendorCostPerHead * pax + opexTotal
  const totalCostPerHead = totalCost / pax

  // ---- Applicable taxes ----
  // Flights-only: no GST, no TCS (rule 3). Domestic: GST 5%. Intl: GST 5% +
  // TCS 2% computed on the GST-INCLUSIVE amount (v1 critical bug #1 fix).
  const gstApplies = !flightsOnly
  const tcsApplies = !flightsOnly && intl
  const gstMult = gstApplies ? 1 + GST : 1
  const tcsMult = tcsApplies ? 1 + TCS : 1

  // ---- Net price per head (direction) ----
  let netPricePerHead: number
  if (flightsOnly) {
    if (inputs.direction === 'cost-first') {
      // Flights-only cost-first is a PASS-THROUGH: the customer pays the
      // vendor fare per head (netPricePerHead = vendorCostPerHead) and the
      // agency's profit comes solely from serviceFee. targetMarginPct is
      // ignored; marginAmount works out to serviceFee - opexTotal.
      netPricePerHead = vendorCostPerHead
    } else {
      // No taxes on flights-only, so quoted price IS the net price.
      netPricePerHead = fin(inputs.sellingPricePerHead, 0)
    }
  } else if (inputs.direction === 'cost-first') {
    const m = Math.min(90, fin(inputs.targetMarginPct, 0))
    netPricePerHead = totalCostPerHead / (1 - m / 100)
  } else {
    // price-first: back the net out of the quoted price using the same
    // inclusive multipliers the quote was built with (rule 2).
    const quoted = fin(inputs.sellingPricePerHead, 0)
    const inclusiveMult =
      (inputs.includeGST ? 1 + GST : 1) *
      (tcsApplies && inputs.includeTCS ? 1 + TCS : 1)
    netPricePerHead = quoted / inclusiveMult
  }

  // ---- Quoted price (rule 2): toggles affect the QUOTED figure only ----
  const sellingPricePerHead = flightsOnly
    ? netPricePerHead
    : netPricePerHead *
      (inputs.includeGST ? 1 + GST : 1) *
      (tcsApplies && inputs.includeTCS ? 1 + TCS : 1)

  // ---- What the customer actually pays: ALWAYS all applicable taxes ----
  // Flights-only: serviceFee is a flat whole-booking fee, so it appears in the
  // totals but not in the per-head figure.
  const customerPaysPerHead = netPricePerHead * gstMult * tcsMult
  const gstAmount = gstApplies ? netPricePerHead * GST * pax : 0
  const tcsAmount = tcsApplies ? netPricePerHead * (1 + GST) * TCS * pax : 0
  // Display rate (percent) derives from the injected rate, not a hardcoded 2.
  const tcsRate = tcsApplies ? TCS * 100 : 0

  const totalNetRevenue = netPricePerHead * pax + (flightsOnly ? serviceFee : 0)
  // Golden property by construction: totalNetRevenue + gstAmount + tcsAmount
  // === customerPaysTotal exactly (v1 leaked ~Rs 93.38 per Rs 1L here).
  const customerPaysTotal = totalNetRevenue + gstAmount + tcsAmount

  const marginAmount = totalNetRevenue - totalCost
  const marginPct = totalNetRevenue > 0 ? (marginAmount / totalNetRevenue) * 100 : 0

  // ---- Sensitivity (rule 8): git mode only ----
  // Hold netPricePerHead constant. Group-basis vendor lines + overhead are
  // fixed; per-head vendor lines are variable. TM count re-derives as
  // ceil(p / TM_PAX_RATIO) with wages + travel recomputed at each pax point.
  let sensitivity: CalcV2Result['sensitivity'] = []
  if (mode === 'git') {
    const paxPoints = Array.from(new Set([12, 15, 18, pax])).sort((a, b) => a - b)
    sensitivity = paxPoints.map((p) => {
      const tm = Math.ceil(p / TM_PAX_RATIO)
      const opexAtP = tm * tmTravelPerHead + tm * tmDailyRate * tripDays + overhead
      const costPerHead = (groupVendor + opexAtP) / p + perHeadVendor
      const profit = (netPricePerHead - costPerHead) * p
      const revenue = netPricePerHead * p
      return {
        pax: p,
        costPerHead,
        profit,
        marginPct: revenue > 0 ? (profit / revenue) * 100 : 0,
      }
    })
  }

  return {
    vendorCostPerHead,
    tmTravelCost,
    tmWages,
    opexTotal,
    opexPerHead,
    totalCostPerHead,
    totalCost,
    netPricePerHead,
    sellingPricePerHead,
    customerPaysPerHead,
    gstAmount,
    tcsRate,
    tcsAmount,
    totalNetRevenue,
    customerPaysTotal,
    marginAmount,
    marginPct,
    sensitivity,
  }
}
