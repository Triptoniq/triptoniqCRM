import { it } from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv, toCsv } from './csv.ts'

it('toCsv escapes formula cells, quotes, and round-trips through parseCsv', () => {
  const rows = [
    ['=HYPERLINK("x")', '+91 95601', '-2+3', '@SUM(A1)', 'a,b', 'plain', -500, 12.5, null],
  ]
  const out = toCsv(rows)
  assert.ok(out.startsWith('﻿'))
  assert.deepEqual(parseCsv(out.slice(1)), [
    ["'=HYPERLINK(\"x\")", "'+91 95601", "'-2+3", "'@SUM(A1)", 'a,b', 'plain', '-500', '12.5', ''],
  ])
})
