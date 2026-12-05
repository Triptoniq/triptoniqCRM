import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { canDeleteEmployee } from './employee-delete.ts'
import type { Role } from './auth.ts'

const ROLES: Role[] = ['super_admin', 'admin', 'sales', 'ops', 'hr']
const who = (role_key: Role, id = 'other') => ({ id, role_key })

describe('canDeleteEmployee', () => {
  it('matches the ladder for every caller × target', () => {
    const allowed: Record<Role, Role[]> = {
      super_admin: ['admin', 'sales', 'ops', 'hr'],
      admin: ['sales', 'ops', 'hr'],
      hr: ['sales', 'ops'],
      sales: [],
      ops: [],
    }
    for (const c of ROLES)
      for (const t of ROLES)
        assert.equal(
          canDeleteEmployee(who(c, 'me'), who(t)),
          allowed[c].includes(t),
          `${c} → ${t}`,
        )
  })

  it('never lets anyone delete themselves', () => {
    for (const r of ROLES) assert.equal(canDeleteEmployee(who(r, 'me'), who(r, 'me')), false)
    assert.equal(canDeleteEmployee(who('super_admin', 'me'), who('admin', 'me')), false)
  })
})
