// Guard unit tests. The session lookup is injected, so nothing here touches
// Supabase, cookies or next/headers — `api-guard.ts` only type-imports auth.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { requireRole, type SessionLookup } from './api-guard.ts'
import type { Role, SessionProfile } from './auth.ts'

const STAFF = ['super_admin', 'admin', 'sales'] as const satisfies readonly Role[]

function profile(role: Role, active = true): SessionProfile {
  return {
    user: { id: 'u-1', email: 'staff@triptoniq.test' },
    profile: {
      id: 'p-1',
      role_key: role,
      name: 'Test Staff',
      email: 'staff@triptoniq.test',
      active,
    },
  }
}

/** A lookup that records whether it ran, so we can assert it is awaited once. */
function lookupOf(session: SessionProfile | null) {
  let calls = 0
  const fn: SessionLookup = async () => {
    calls += 1
    return session
  }
  return { fn, calls: () => calls }
}

describe('requireRole', () => {
  it('denies when there is no session', async () => {
    const result = await requireRole(STAFF, lookupOf(null).fn)
    assert.equal(result.ok, false)
    assert.equal(result.ok === false && result.error, 'Not signed in.')
  })

  it('denies an inactive profile even when the role would be allowed', async () => {
    const result = await requireRole(STAFF, lookupOf(profile('admin', false)).fn)
    assert.equal(result.ok, false)
    assert.equal(result.ok === false && result.error, 'Your account is no longer active.')
  })

  it('denies a role outside the list', async () => {
    const result = await requireRole(STAFF, lookupOf(profile('ops')).fn)
    assert.equal(result.ok, false)
    assert.equal(
      result.ok === false && result.error,
      "You don't have permission to do that.",
    )
  })

  it('allows a listed role and hands back the session', async () => {
    const session = profile('sales')
    const result = await requireRole(STAFF, lookupOf(session).fn)
    assert.equal(result.ok, true)
    assert.equal(result.ok === true && result.session, session)
  })

  it('allows every listed role', async () => {
    for (const role of STAFF) {
      const result = await requireRole(STAFF, lookupOf(profile(role)).fn)
      assert.equal(result.ok, true, `${role} should be allowed`)
    }
  })

  it('does not treat super_admin as implicitly allowed', async () => {
    const result = await requireRole(['sales'], lookupOf(profile('super_admin')).fn)
    assert.equal(result.ok, false)
  })

  it('denies everyone when the role list is empty', async () => {
    for (const role of ['super_admin', 'admin', 'sales', 'ops', 'hr'] as const) {
      const result = await requireRole([], lookupOf(profile(role)).fn)
      assert.equal(result.ok, false, `${role} should be denied by an empty list`)
    }
  })

  it('consults the lookup exactly once', async () => {
    const spy = lookupOf(profile('admin'))
    await requireRole(STAFF, spy.fn)
    assert.equal(spy.calls(), 1)
  })

  it('checks the session, not the caller-supplied roles, for activity', async () => {
    // hr is inactive AND unlisted — the inactive branch must win, so a
    // deactivated user never learns whether their role would have passed.
    const result = await requireRole(STAFF, lookupOf(profile('hr', false)).fn)
    assert.equal(
      result.ok === false && result.error,
      'Your account is no longer active.',
    )
  })
})
