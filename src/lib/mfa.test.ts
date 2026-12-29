import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mfaStep } from './mfa.ts'

describe('mfaStep', () => {
  it('leaves non-admin roles alone', () => {
    for (const role of ['sales', 'ops', 'hr'] as const) {
      assert.equal(mfaStep(role, 'aal1', 'aal1'), null)
      assert.equal(mfaStep(role, 'aal1', 'aal2'), null)
    }
  })
  it('sends an admin without a factor to enrol', () => {
    assert.equal(mfaStep('admin', 'aal1', 'aal1'), 'enroll')
    assert.equal(mfaStep('super_admin', null, null), 'enroll')
  })
  it('sends an admin with a factor but an aal1 session to verify', () => {
    assert.equal(mfaStep('admin', 'aal1', 'aal2'), 'verify')
  })
  it('lets an aal2 admin through', () => {
    assert.equal(mfaStep('super_admin', 'aal2', 'aal2'), null)
  })
})
