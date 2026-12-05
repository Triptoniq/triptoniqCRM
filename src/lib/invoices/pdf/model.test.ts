// Golden files for the 3 invoice shapes: what the PDF prints, as data.
// Regenerate after an intended change: UPDATE_GOLDEN=1 npm test, then review the diff.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { buildPdfModel, buildCreditNotePdfModel, type PdfInvoiceRow, type PdfItemRow } from './model.ts'
import { amountInWords } from './words.ts'

const base: Omit<PdfInvoiceRow, 'invoice_no' | 'issue_date' | 'shape'> = {
  supplier_name: 'TRIPTONIQ PRIVATE LIMITED',
  supplier_address: '13/29 Block E, Innov8 Harsha Bhawan, Connaught Place, New Delhi 110001',
  supplier_state_code: '07',
  supplier_gstin: '07AAMCT3204C1ZP',
  recipient_name: 'Sneha Kulkarni',
  recipient_address: 'Flat 7, Baner, Pune 411045',
  recipient_state_code: '27',
  recipient_gstin: null,
  place_of_supply_state_code: '27',
  reverse_charge: false,
  taxable_total: 0, cgst_amount: 0, sgst_amount: 0, igst_amount: 0,
  tcs_rate_percent: null, tcs_base: null, tcs_amount: 0,
  passthrough_amount: 0, grand_total: 0,
  booking_no: 'TTB-25000051',
}
const line = (p: Partial<PdfItemRow>): PdfItemRow => ({
  position: 1, description: 'Tour package', hsn_sac: '998552', is_passthrough: false,
  taxable_value: 0, gst_rate_percent: 5, cgst_amount: 0, sgst_amount: 0, igst_amount: 0, ...p,
})

const cases: Record<string, [PdfInvoiceRow, PdfItemRow[]]> = {
  // inter-state, IGST 5%, no TCS (mockup invoice-pdf-domestic)
  domestic: [
    { ...base, invoice_no: 'T/26-27/0142', issue_date: '2026-07-02', shape: 'domestic_tour',
      taxable_total: 120000, igst_amount: 6000, grand_total: 126000 },
    [line({ description: 'Andaman tour package — 5N/6D FIT (2 pax)', taxable_value: 120000, igst_amount: 6000 })],
  ],
  // registered recipient, IGST 5%, TCS 2% on value incl. GST (mockup invoice-pdf-international)
  international: [
    { ...base, invoice_no: 'T/26-27/0143', issue_date: '2026-07-05', shape: 'international_tour',
      recipient_name: 'Priyanka Shah', recipient_address: '3 MG Rd, Bengaluru 560001',
      recipient_state_code: '29', recipient_gstin: '29AAGCS8842R1ZP', place_of_supply_state_code: '29',
      taxable_total: 240000, igst_amount: 12000, tcs_rate_percent: 2, tcs_base: 'incl_gst',
      tcs_amount: 5040, grand_total: 257040, booking_no: 'TTB-25000052' },
    [line({ description: 'Dubai overseas tour package — 5N FIT (4 pax)', taxable_value: 240000, igst_amount: 12000 })],
  ],
  // intra-state flight mirroring the booking: fare 5%, charges + fee 0%, paise in the split
  flight: [
    { ...base, invoice_no: 'T/26-27/0144', issue_date: '2026-07-10', shape: 'air_service_fee',
      recipient_name: 'Deepa Menon', recipient_address: 'B-12 Palm Residency, New Delhi 110092',
      recipient_state_code: '07', place_of_supply_state_code: '07',
      taxable_total: 20500, cgst_amount: 462.5, sgst_amount: 462.5, grand_total: 21425,
      booking_no: 'TTB-25000053' },
    [
      line({ position: 1, description: 'Air fare — Bengaluru → Delhi', taxable_value: 18500, cgst_amount: 462.5, sgst_amount: 462.5 }),
      line({ position: 2, description: 'Booking charges', taxable_value: 500, gst_rate_percent: 0 }),
      line({ position: 3, description: 'Service fee — air ticketing', taxable_value: 1500, gst_rate_percent: 0 }),
    ],
  ],
}

describe('buildPdfModel (golden)', () => {
  for (const [name, [inv, items]] of Object.entries(cases)) {
    it(name, () => {
      const file = new URL(`./golden/${name}.json`, import.meta.url)
      const got = JSON.stringify(buildPdfModel(inv, items), null, 2) + '\n'
      if (process.env.UPDATE_GOLDEN) writeFileSync(file, got)
      assert.equal(got, readFileSync(file, 'utf8'))
    })
  }
})

describe('buildCreditNotePdfModel', () => {
  const [inv, items] = cases.flight
  const full = {
    credit_note_no: 'T-CN/26-27/0001', issue_date: '2026-07-12', reason: 'Booking cancelled by customer',
    taxable_amount: 20500, cgst_amount: 462.5, sgst_amount: 462.5, igst_amount: 0, tcs_amount: 0,
    passthrough_amount: 0, total_amount: 21425, lines: items,
  }
  it('full credit note of the flight invoice (golden)', () => {
    const file = new URL('./golden/credit-note-flight.json', import.meta.url)
    const got = JSON.stringify(buildCreditNotePdfModel(full, inv), null, 2) + '\n'
    if (process.env.UPDATE_GOLDEN) writeFileSync(file, got)
    assert.equal(got, readFileSync(file, 'utf8'))
  })
  it('partial: prints only the credited lines and its own totals', () => {
    const m = buildCreditNotePdfModel({
      ...full, reason: 'One passenger dropped', taxable_amount: 2000, cgst_amount: 50, sgst_amount: 50,
      total_amount: 2100, lines: [{ ...items[0]!, taxable_value: 2000, cgst_amount: 50, sgst_amount: 50 }],
    }, inv)
    assert.equal(m.lines.length, 1)
    assert.deepEqual(m.lines[0]!.cells, ['-2,000', '5%', '-50', '-50'])
    assert.equal(m.grandTotal, '-₹2,100')
    assert.match(m.credit!.against, /partial reversal/)
    assert.equal(m.words, 'Rupees Two Thousand One Hundred Only')
  })
})

describe('amountInWords', () => {
  it('matches the mockups', () => {
    assert.equal(amountInWords(126000), 'Rupees One Lakh Twenty-Six Thousand Only')
    assert.equal(amountInWords(257040), 'Rupees Two Lakh Fifty-Seven Thousand Forty Only')
    assert.equal(amountInWords(20270), 'Rupees Twenty Thousand Two Hundred Seventy Only')
  })
  it('crores, paise, zero', () => {
    assert.equal(amountInWords(12345678.5), 'Rupees One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight and Fifty Paise Only')
    assert.equal(amountInWords(462.05), 'Rupees Four Hundred Sixty-Two and Five Paise Only')
    assert.equal(amountInWords(0), 'Rupees Zero Only')
  })
})
