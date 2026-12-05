/**
 * Legacy import: node scripts/import-legacy.ts [folder]   (default ./legacy)
 * Reads members.csv, bookings.csv, payments.csv from the folder, prints every
 * problem found, and only when there are none writes two files next to them:
 *   import-check.sql  run first in the SQL editor: imports, reports counts, rolls back
 *   import.sql        the real import, all rows or none
 * Template: scripts/legacy-template/. The folder holds customer data, so
 * /legacy/ is git-ignored.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseCsv } from "../src/lib/csv.ts";
import { validateLegacy, legacyImportSql } from "../src/lib/legacy-import.ts";

const dir = process.argv[2] ?? "legacy";
const read = (name: string) => {
  const f = join(dir, name);
  if (!existsSync(f)) {
    console.error(`Missing ${f} — copy it from scripts/legacy-template/`);
    process.exit(1);
  }
  return parseCsv(readFileSync(f, "utf8").replace(/^﻿/, ""));
};

const { data, errors } = validateLegacy({
  members: read("members.csv"),
  bookings: read("bookings.csv"),
  payments: read("payments.csv"),
});

console.log(`Read ${data.members.length} members, ${data.bookings.length} bookings, ${data.payments.length} payments.`);
if (errors.length) {
  console.error(`\n${errors.length} problem(s) — fix them in the CSVs and run again:\n`);
  for (const e of errors) console.error("  " + e);
  process.exit(1);
}
writeFileSync(join(dir, "import-check.sql"), legacyImportSql(data, true));
writeFileSync(join(dir, "import.sql"), legacyImportSql(data, false));
console.log(`\nNo problems. Wrote ${join(dir, "import-check.sql")} and ${join(dir, "import.sql")}.`);
console.log("Run import-check.sql in the Supabase SQL editor first (it rolls back), then import.sql.");
