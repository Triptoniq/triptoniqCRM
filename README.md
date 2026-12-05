# TripToniq CRM

Internal CRM for TripToniq: leads → calculator → proposals → bookings → payments → GST invoices and credit notes.
Next.js 16 (App Router) + Supabase (Postgres, Auth, Storage). Work plan: `docs/PLAN.md` · known deviations: `docs/DEVIATIONS.md`.

## Local setup

```bash
npm install
cp .env.example .env.local   # fill in the values (see below)
npm run dev                  # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | Unit tests (`node:test`, `src/**/*.test.ts`). `UPDATE_GOLDEN=1 npm test` re-writes the invoice PDF golden files |
| `npm run lint` | ESLint |
| `npm run build` | Production build (also type-checks) |

## Environment variables

| Variable | Where it comes from |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Same page. **Server only**, never `NEXT_PUBLIC_`. Used for staff invites, ban/unban and reset links |
| `NEXT_PUBLIC_SITE_URL` | Public base URL, e.g. `https://crm.triptoniq.com`. Used in proposal and auth links |
| `META_VERIFY_TOKEN`, `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN`, `META_GRAPH_VERSION` | Meta Lead Ads webhook (`/api/meta/leads`). Optional until Meta approves `leads_retrieval`; CSV import works without them |

## Database

Migrations are plain SQL in `supabase/migrations/`, numbered `001` onwards. Run them **in order** in the Supabase SQL editor. Each one is idempotent.

SQL tests live in `supabase/tests/`. Run one in the SQL editor after its migration. It ends with a deliberate `ERROR: TEST RESULTS ...` listing PASS/FAIL, which also rolls everything back, so no data or invoice numbers are used.

> Issuing an invoice or credit note uses up the next statutory number for the financial year. Never issue test documents in the production database; test with the rolled-back SQL tests.

## Roles

| Role | Can |
|---|---|
| `super_admin` | Everything. Only role that edits tax rules, changes roles and seeds number sequences |
| `admin` | Everything except tax rules and role changes. Raises credit notes; invites Sales |
| `sales` | Leads (own + unassigned; take an unassigned one, 056), quotes, proposals; own bookings, payments, invoices; cancel own bookings |
| `ops` | Leads, customers, calculator and proposals like an admin (054, not auto-assigned leads); read bookings; vendors, trips, P&L; download invoice and credit-note PDFs |
| `hr` | Log in only; no module uses this role in v1 (HRMS is Phase 2) |

Rules are enforced by Postgres RLS and `SECURITY DEFINER` functions; the app guard (`src/lib/api-guard.ts`) fails closed on top. Signups are invite-only: every new profile starts inactive.

## Deploying to production

1. **Supabase (new prod project, Pro plan for backups/PITR)**
   - Run every migration in `supabase/migrations/` in order.
   - Auth → Providers → Email: turn **off** "Allow new users to sign up".
   - Auth → URL Configuration: Site URL `https://crm.triptoniq.com`; add `https://crm.triptoniq.com/auth/confirm` to Redirect URLs.
2. **Vercel**
   - Import the repo, framework Next.js. Set every env var above (`NEXT_PUBLIC_SITE_URL=https://crm.triptoniq.com`).
   - Settings → Domains: add `crm.triptoniq.com`, then add the CNAME record Vercel shows at the DNS provider.
3. **First admin**
   - The founder signs up once via an invite link or the Supabase dashboard (Auth → Users → Add user), then in the SQL editor:
     `select bootstrap_super_admin('founder@example.com');` (works only while no super_admin exists).
4. **Number sequences** (super_admin, Settings): seed member/enquiry/booking IDs with the current max numbers, and the FY invoice and credit-note sequences with the **last number already filed**. Invoice seeds lock after the first issue.
5. **Staff**: Settings → Team → Invite employee. Share the one-time link.
6. **Meta webhook** (after App Review): callback `https://crm.triptoniq.com/api/meta/leads`, verify token = `META_VERIFY_TOKEN`.

Not wired yet: email for "Forgot password?". Until then, password resets go through the admin "Reset link" in Settings → Team. Invoices are sent by hand from Gmail as PDFs.
