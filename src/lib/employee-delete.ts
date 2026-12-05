import type { Role } from './auth.ts'

/** Roles each caller may delete — strictly down the ladder; nobody deletes the super admin. */
const DELETABLE: Record<Role, Role[]> = {
  super_admin: ['admin', 'sales', 'ops', 'hr'],
  admin: ['sales', 'ops', 'hr'],
  hr: ['sales', 'ops'],
  sales: [],
  ops: [],
}

/** Shared by the Team UI and deleteEmployee() (the server is the authority). */
export function canDeleteEmployee(
  caller: { id: string; role_key: Role },
  target: { id: string; role_key: Role },
): boolean {
  return caller.id !== target.id && DELETABLE[caller.role_key].includes(target.role_key)
}
