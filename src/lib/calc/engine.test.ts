// Ported from Claude_TT_CRM_v2/lib/calc-v2/engine.test.ts (vitest -> node:test).
// Same 15 cases + tax-rates injection equivalence + golden-property checks.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  calcV2,
  DEFAULT_COST_LINES,
  DEFAULT_TAX_RATES,
  LAND_PACKAGE_ID,
  type CalcV2Inputs,
  type CostLineV2,
} from './engine.ts'

/** vitest toBeCloseTo(expected, digits): |actual - expected| < 10^-digits / 2 */
function closeTo(actual: number, expected: number, digits = 2, msg?: string) {
  assert.ok(
    Math.abs(actual - expected) < Math.pow(10, -digits) / 2,
    msg ?? `expected ${actual} to be close to ${expected} (${digits} digits)`,
  )
}

function line(partial: Partial<CostLineV2> & { id: string; amount: number; basis: 'head' | 'group' }): CostLineV2 {
  return { label: partial.id, ...partial }
}

function baseInputs(overrides: Partial<CalcV2Inputs>): CalcV2Inputs {
  return {
    mode: 'fit',
    tripType: 'domestic',
    pax: 1,
    tripDays: 1,
    costLines: [],
    tmCount: 0,
    tmDailyRate: 0,
    foc: false,
    overhead: 0,
    includeGST: true,
    includeTCS: true,
    serviceFee: 0,
    direction: 'cost-first',
    targetMarginPct: 0,
    ...overrides,
  }
}

describe('calcV2 — tax reconciliation (v1 critical bug #1)', () => {
  it('Codex case: intl price-first Rs 1,00,000 inclusive GST+TCS reconciles to the paisa', () => {
    // Hand math: net = 100000 / (1.05 * 1.02) = 100000 / 1.071 = 93370.6816...
    // gst = net * 0.05 = 4668.5341, tcs = net * 1.05 * 0.02 = 1960.7843
    // net + gst + tcs = 100000.00 (v1 computed TCS on ex-tax base and leaked Rs 93.38)
    const r = calcV2(
      baseInputs({
        tripType: 'international',
        direction: 'price-first',
        sellingPricePerHead: 100000,
        includeGST: true,
        includeTCS: true,
        pax: 1,
      }),
    )
    closeTo(r.netPricePerHead, 93370.68, 2)
    closeTo(r.gstAmount, 93370.6814 * 0.05, 2)
    closeTo(r.tcsAmount, 93370.6814 * 1.05 * 0.02, 2)
    assert.equal(r.tcsRate, 2)
    closeTo(r.totalNetRevenue + r.gstAmount + r.tcsAmount, 100000, 2)
    // Golden property: exact identity, not just close
    assert.equal(r.totalNetRevenue + r.gstAmount + r.tcsAmount, r.customerPaysTotal)
    // Quoted price with inclusive toggles round-trips back to the input
    closeTo(r.sellingPricePerHead, 100000, 2)
    closeTo(r.customerPaysPerHead, 100000, 2)
  })

  it('golden property holds cost-first international too', () => {
    const r = calcV2(
      baseInputs({
        tripType: 'international',
        pax: 4,
        costLines: [line({ id: 'land-package', amount: 50000, basis: 'head' })],
        targetMarginPct: 25,
      }),
    )
    assert.equal(r.totalNetRevenue + r.gstAmount + r.tcsAmount, r.customerPaysTotal)
    closeTo(r.customerPaysPerHead * 4, r.customerPaysTotal, 6)
  })
})

describe('calcV2 — domestic cost-first golden numbers', () => {
  // Hand-verified:
  // vendorCostPerHead = 450000/15 + 18000 = 48000
  // tmTravel = 1 * 18000 (per-head lines only; group land contributes nothing)
  // tmWages = 1 * 2000 * 5 = 10000
  // opex = 28000; totalCost = 48000*15 + 28000 = 748000
  // totalCostPerHead = 748000/15 = 49866.6667
  // net = 49866.6667 / 0.8 = 62333.3333
  // customerPays = 62333.3333 * 1.05 = 65450.0000
  const r = calcV2(
    baseInputs({
      mode: 'fit',
      tripType: 'domestic',
      pax: 15,
      tripDays: 5,
      costLines: [
        line({ id: 'land-package', amount: 450000, basis: 'group' }),
        line({ id: 'flights', amount: 18000, basis: 'head' }),
      ],
      tmCount: 1,
      tmDailyRate: 2000,
      targetMarginPct: 20,
    }),
  )

  it('cost breakdown', () => {
    closeTo(r.vendorCostPerHead, 48000, 6)
    closeTo(r.tmTravelCost, 18000, 6)
    closeTo(r.tmWages, 10000, 6)
    closeTo(r.opexTotal, 28000, 6)
    closeTo(r.totalCost, 748000, 6)
    closeTo(r.totalCostPerHead, 49866.67, 2)
  })

  it('pricing', () => {
    closeTo(r.netPricePerHead, 62333.33, 2)
    closeTo(r.customerPaysPerHead, 65450.0, 2)
    assert.equal(r.tcsRate, 0)
    assert.equal(r.tcsAmount, 0)
    closeTo(r.gstAmount, 62333.3333 * 0.05 * 15, 2)
    closeTo(r.marginPct, 20, 6)
  })
})

describe('calcV2 — flights-only (v1 critical bug #2)', () => {
  it('forces TM to 0 even when tmCount=3 passed in; no GST/TCS; serviceFee flows to margin', () => {
    const r = calcV2(
      baseInputs({
        mode: 'flights-only',
        pax: 10,
        tripDays: 5,
        costLines: [line({ id: 'flights', amount: 20000, basis: 'head' })],
        tmCount: 3,
        tmDailyRate: 2000,
        overhead: 1000,
        serviceFee: 5000,
        direction: 'cost-first',
        targetMarginPct: 50, // must be ignored for flights-only
      }),
    )
    assert.equal(r.tmWages, 0)
    assert.equal(r.tmTravelCost, 0)
    assert.equal(r.gstAmount, 0)
    assert.equal(r.tcsAmount, 0)
    assert.equal(r.tcsRate, 0)
    // Pass-through fare: net = vendor fare per head
    closeTo(r.netPricePerHead, 20000, 6)
    closeTo(r.sellingPricePerHead, 20000, 6)
    closeTo(r.customerPaysPerHead, 20000, 6)
    closeTo(r.totalNetRevenue, 20000 * 10 + 5000, 6)
    assert.equal(r.customerPaysTotal, r.totalNetRevenue)
    // margin = serviceFee - opexTotal (opex = overhead only, TM forced out)
    closeTo(r.opexTotal, 1000, 6)
    closeTo(r.marginAmount, 5000 - 1000, 6)
  })
})

describe('calcV2 — TM travel and FOC', () => {
  const costLines = [
    line({ id: 'land-package', amount: 30000, basis: 'head' }),
    line({ id: 'flights', amount: 18000, basis: 'head' }),
    line({ id: 'venue', amount: 90000, basis: 'group' }),
  ]

  it('FOC removes only the land-package per-head line from TM travel', () => {
    const withFoc = calcV2(
      baseInputs({ pax: 10, tripDays: 4, costLines, tmCount: 1, tmDailyRate: 1500, foc: true }),
    )
    const noFoc = calcV2(
      baseInputs({ pax: 10, tripDays: 4, costLines, tmCount: 1, tmDailyRate: 1500, foc: false }),
    )
    closeTo(noFoc.tmTravelCost, 48000, 6) // 30000 + 18000
    closeTo(withFoc.tmTravelCost, 18000, 6) // flights stay
    // vendor cost per head unaffected by FOC (FOC is a TM travel concession only)
    closeTo(withFoc.vendorCostPerHead, noFoc.vendorCostPerHead, 6)
    // group lines contribute nothing to TM travel in either case
    assert.ok(Math.abs(noFoc.tmTravelCost - (48000 + 9000)) >= 0.005)
  })
})

describe('calcV2 — intlOnly cost lines', () => {
  const costLines = [
    line({ id: 'land-package', amount: 40000, basis: 'head' }),
    line({ id: 'visa', amount: 5000, basis: 'head', intlOnly: true }),
  ]

  it('excluded for domestic, included for international', () => {
    const dom = calcV2(baseInputs({ tripType: 'domestic', pax: 1, costLines }))
    const intl = calcV2(baseInputs({ tripType: 'international', pax: 1, costLines }))
    closeTo(dom.vendorCostPerHead, 40000, 6)
    closeTo(intl.vendorCostPerHead, 45000, 6)
  })
})

describe('calcV2 — quoted price toggles (rule 2)', () => {
  it('toggles change sellingPricePerHead only; customerPays always tax-inclusive', () => {
    const base = baseInputs({
      tripType: 'international',
      pax: 1,
      costLines: [line({ id: 'land-package', amount: 100000, basis: 'head' })],
      targetMarginPct: 0,
    })
    const exTax = calcV2({ ...base, includeGST: false, includeTCS: false })
    const inclusive = calcV2({ ...base, includeGST: true, includeTCS: true })
    closeTo(exTax.netPricePerHead, inclusive.netPricePerHead, 6)
    closeTo(exTax.sellingPricePerHead, 100000, 2)
    closeTo(inclusive.sellingPricePerHead, 100000 * 1.05 * 1.02, 2)
    closeTo(exTax.customerPaysPerHead, inclusive.customerPaysPerHead, 6)
    closeTo(exTax.customerPaysPerHead, 100000 * 1.05 * 1.02, 2)
  })
})

describe('calcV2 — sensitivity (git mode)', () => {
  it('empty for non-git modes', () => {
    assert.deepEqual(calcV2(baseInputs({ mode: 'fit' })).sensitivity, [])
    assert.deepEqual(calcV2(baseInputs({ mode: 'flights-only' })).sensitivity, [])
  })

  it('group-fixed economics: margin at 18 pax > margin at 12 pax when a group line exists', () => {
    const r = calcV2(
      baseInputs({
        mode: 'git',
        pax: 15,
        tripDays: 5,
        costLines: [line({ id: 'land-package', amount: 450000, basis: 'group' })],
        tmCount: 1,
        tmDailyRate: 2000,
        targetMarginPct: 20,
      }),
    )
    const at = (p: number) => r.sensitivity.find((s) => s.pax === p)!
    assert.deepEqual(r.sensitivity.map((s) => s.pax), [12, 15, 18])
    assert.ok(at(18).marginPct > at(12).marginPct)
    assert.ok(at(18).costPerHead < at(12).costPerHead)
    // At the quoted pax the sensitivity row matches the headline numbers
    closeTo(at(15).costPerHead, r.totalCostPerHead, 6)
    closeTo(at(15).marginPct, r.marginPct, 6)
  })

  it('dedupes and sorts pax points, re-derives TM as ceil(p/TM_PAX_RATIO=20)', () => {
    const r = calcV2(
      baseInputs({
        mode: 'git',
        pax: 30,
        tripDays: 2,
        costLines: [line({ id: 'flights', amount: 1000, basis: 'head' })],
        tmDailyRate: 1000,
        targetMarginPct: 10,
      }),
    )
    assert.deepEqual(r.sensitivity.map((s) => s.pax), [12, 15, 18, 30])
    // 30 pax -> 2 TMs: wages 2*1000*2=4000, travel 2*1000=2000 -> opex 6000
    const s30 = r.sensitivity.find((s) => s.pax === 30)!
    closeTo(s30.costPerHead, 6000 / 30 + 1000, 6)
  })
})

describe('calcV2 — guards (rule 9)', () => {
  it('NaN/negative/zero everywhere still produces only finite outputs', () => {
    const r = calcV2({
      mode: 'git',
      tripType: 'international',
      pax: NaN,
      tripDays: -5,
      costLines: [
        line({ id: 'land-package', amount: NaN, basis: 'head' }),
        line({ id: 'bad', amount: -100, basis: 'group' }),
        line({ id: 'inf', amount: Infinity, basis: 'head' }),
      ],
      tmCount: NaN,
      tmDailyRate: -2000,
      foc: true,
      overhead: Number.NEGATIVE_INFINITY,
      includeGST: true,
      includeTCS: true,
      serviceFee: NaN,
      direction: 'cost-first',
      targetMarginPct: NaN,
      sellingPricePerHead: undefined,
    })
    const numeric = Object.entries(r).filter(([, v]) => typeof v === 'number') as [string, number][]
    for (const [key, value] of numeric) {
      assert.ok(Number.isFinite(value), `${key} should be finite, got ${value}`)
    }
    for (const row of r.sensitivity) {
      assert.ok(Number.isFinite(row.costPerHead))
      assert.ok(Number.isFinite(row.profit))
      assert.ok(Number.isFinite(row.marginPct))
    }
  })

  it('targetMarginPct clamps to 90 (no divide-by-zero blowup)', () => {
    const r = calcV2(
      baseInputs({
        pax: 2,
        costLines: [line({ id: 'x', amount: 1000, basis: 'head' })],
        targetMarginPct: 150,
      }),
    )
    closeTo(r.netPricePerHead, 1000 / 0.1, 6)
    assert.ok(Number.isFinite(r.netPricePerHead))
  })

  it('price-first with zero revenue yields 0 marginPct, not NaN', () => {
    const r = calcV2(baseInputs({ direction: 'price-first', sellingPricePerHead: 0 }))
    assert.equal(r.marginPct, 0)
    assert.ok(Number.isFinite(r.marginPct))
  })
})

// Regression: the UI once shipped a land line with id 'land' while the engine's
// FOC discount matched 'land-package' — FOC silently no-opped. The UI defaults
// now live in the engine (DEFAULT_COST_LINES); this test feeds those exact rows
// through calcV2 and proves FOC actually discounts the land package.
describe('UI default lines — FOC regression', () => {
  it('FOC removes the land package from TM travel using the real default rows', () => {
    const lines = DEFAULT_COST_LINES.map((l) =>
      l.id === LAND_PACKAGE_ID
        ? { ...l, basis: 'head' as const, amount: 50000 }
        : l.id === 'flights'
          ? { ...l, amount: 30000 }
          : l,
    )
    const base = baseInputs({ mode: 'git', pax: 10, tripDays: 5, tmCount: 1, tmDailyRate: 2000, costLines: lines })
    const withFoc = calcV2({ ...base, foc: true })
    const withoutFoc = calcV2({ ...base, foc: false })
    // Without FOC: TM travel = land 50k + flights 30k (misc 0) = 80,000.
    // With FOC the land package must drop out → 30,000.
    assert.equal(withoutFoc.tmTravelCost, 80000)
    assert.equal(withFoc.tmTravelCost, 30000)
    // The default land row's id must be the exact id FOC matches.
    assert.ok(DEFAULT_COST_LINES.some((l) => l.id === LAND_PACKAGE_ID))
  })
})

// ---- Port additions: taxRates injection + golden property sweep ----

describe('taxRates injection (port change)', () => {
  const scenarios: { name: string; inputs: CalcV2Inputs }[] = [
    {
      name: 'intl price-first 100000 inclusive',
      inputs: baseInputs({
        tripType: 'international',
        direction: 'price-first',
        sellingPricePerHead: 100000,
        pax: 1,
      }),
    },
    {
      name: 'domestic cost-first 15 pax with TM',
      inputs: baseInputs({
        pax: 15,
        tripDays: 5,
        costLines: [
          line({ id: 'land-package', amount: 450000, basis: 'group' }),
          line({ id: 'flights', amount: 18000, basis: 'head' }),
        ],
        tmCount: 1,
        tmDailyRate: 2000,
        targetMarginPct: 20,
      }),
    },
    {
      name: 'git intl cost-first with sensitivity + FOC',
      inputs: baseInputs({
        mode: 'git',
        tripType: 'international',
        pax: 30,
        tripDays: 4,
        costLines: [
          line({ id: 'land-package', amount: 25000, basis: 'head' }),
          line({ id: 'flights', amount: 40000, basis: 'head' }),
          line({ id: 'transport', amount: 60000, basis: 'group' }),
        ],
        tmCount: 2,
        tmDailyRate: 3500,
        foc: true,
        overhead: 8000,
        targetMarginPct: 18,
      }),
    },
    {
      name: 'flights-only with service fee',
      inputs: baseInputs({
        mode: 'flights-only',
        pax: 10,
        costLines: [line({ id: 'flights', amount: 20000, basis: 'head' })],
        serviceFee: 5000,
        overhead: 1000,
      }),
    },
  ]

  it('explicit DEFAULT_TAX_RATES produces byte-identical results to the implicit default', () => {
    for (const { name, inputs } of scenarios) {
      const implicit = calcV2(inputs)
      const explicit = calcV2(inputs, DEFAULT_TAX_RATES)
      const literal = calcV2(inputs, { gst: 0.05, tcs: 0.02 })
      assert.deepEqual(explicit, implicit, `${name}: explicit DEFAULT_TAX_RATES drifted`)
      assert.deepEqual(literal, implicit, `${name}: literal {0.05, 0.02} drifted`)
      // byte-identical: exact === on every numeric field, not closeTo
      for (const [k, v] of Object.entries(implicit)) {
        if (typeof v === 'number') {
          assert.equal(explicit[k as keyof typeof explicit], v, `${name}: field ${k}`)
        }
      }
    }
  })

  it('custom rates flow through: tcsRate display derives from injected tcs', () => {
    const r = calcV2(
      baseInputs({ tripType: 'international', pax: 1, costLines: [line({ id: 'x', amount: 1000, basis: 'head' })] }),
      { gst: 0.18, tcs: 0.05 },
    )
    assert.equal(r.tcsRate, 5)
    closeTo(r.customerPaysPerHead, 1000 * 1.18 * 1.05, 6)
    assert.equal(r.totalNetRevenue + r.gstAmount + r.tcsAmount, r.customerPaysTotal)
  })

  it('golden property net+gst+tcs === customerPaysTotal holds across all scenarios', () => {
    for (const { name, inputs } of scenarios) {
      const r = calcV2(inputs)
      assert.equal(
        r.totalNetRevenue + r.gstAmount + r.tcsAmount,
        r.customerPaysTotal,
        `${name}: golden property broken`,
      )
    }
  })
})
