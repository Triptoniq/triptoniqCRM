// Issue preview must match issue_invoice() (020) — same cases as the SQL tests.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { previewInvoice, round2 } from './preview.ts'

describe('previewInvoice', () => {
  it('flight: GST on fare only, intra-state split', () => {
    const p = previewInvoice(
      [
        { taxable_value: 18500, gst_rate_percent: 5, is_passthrough: false },
        { taxable_value: 500, gst_rate_percent: 0, is_passthrough: false },
        { taxable_value: 1500, gst_rate_percent: 0, is_passthrough: false },
      ],
      true,
      null,
    )
    assert.deepEqual(p, { taxable: 20500, cgst: 462.5, sgst: 462.5, igst: 0, tcs: 0, passthrough: 0, total: 21425 })
  })

  it('pass-through line carries no GST (020 test totals)', () => {
    const p = previewInvoice(
      [
        { taxable_value: 10000, gst_rate_percent: 5, is_passthrough: false },
        { taxable_value: 5000, gst_rate_percent: null, is_passthrough: true },
      ],
      true,
      null,
    )
    assert.equal(p.total, 15500)
    assert.equal(p.cgst + p.sgst, 500)
  })

  it('inter-state uses IGST', () => {
    const p = previewInvoice([{ taxable_value: 10000, gst_rate_percent: 5, is_passthrough: false }], false, null)
    assert.equal(p.igst, 500)
    assert.equal(p.cgst, 0)
  })

  it('international tour: TCS on amount incl. GST', () => {
    const p = previewInvoice(
      [{ taxable_value: 100000, gst_rate_percent: 5, is_passthrough: false }],
      true,
      { rate_percent: 2, base: 'incl_gst' },
    )
    assert.equal(p.tcs, 2100)
    assert.equal(p.total, 107100)
  })

  it('odd paisa: CGST = round(tax/2), SGST takes the remainder (as SQL numeric round)', () => {
    // tax = round(5.005, 2) = 5.01 → CGST round(2.505) = 2.51, SGST 2.50
    const p = previewInvoice([{ taxable_value: 100.1, gst_rate_percent: 5, is_passthrough: false }], true, null)
    assert.equal(p.cgst, 2.51)
    assert.equal(p.sgst, 2.5)
  })
})

it('round2 rounds half-paise up like Postgres numeric', () => {
  // review finding: fare 5120.5 at 5% showed 256.02, DB stores 256.03
  assert.equal(round2((5120.5 * 5) / 100), 256.03)
  assert.equal(round2((5121.7 * 5) / 100), 256.09)
  assert.equal(round2(1.005), 1.01)
  assert.equal(round2(-1.005), -1.01)
  assert.equal(round2(0.1 + 0.2), 0.3)
  assert.equal(round2(256.024), 256.02)
})
