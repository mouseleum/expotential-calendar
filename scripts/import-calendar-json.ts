#!/usr/bin/env -S npx tsx
// Upserts data/shows.json into exporepoapi's calendar_shows table from this
// machine. The weekly sync normally runs inside Supabase instead (Edge
// Function calendar-import, scheduled by pg_cron), with no key to manage;
// this script is for dry runs and one-off runs with a local key.
//
//   npm run import:calendar -- --dry-run # validate + map + log only (no key needed)
//   npm run import:calendar              # write to Supabase (needs .env)
//
// Writes scripts/out/calendar-import-log.csv with every row whose key came
// from a fallback rule or that was skipped (see assignSeriesKeys).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareImport, syncCalendar } from './lib/calendar-sync.ts';
import { toCsv } from './lib/csv.ts';
import { adminClient } from './lib/supabase-admin.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_PATH = resolve(ROOT, 'data/shows.json');
const LOG_PATH = resolve(ROOT, 'scripts/out/calendar-import-log.csv');
const dryRun = process.argv.includes('--dry-run');

async function main() {
  const prep = prepareImport(JSON.parse(readFileSync(DATA_PATH, 'utf8')));
  if (prep.unknownFields.length) console.warn(`! fields in shows.json not in ShowSchema (not imported): ${prep.unknownFields.join(', ')}`);
  if (prep.missingCountryCodes.length) console.warn(`! countries without an ISO code: ${prep.missingCountryCodes.join(', ')}`);

  mkdirSync(dirname(LOG_PATH), { recursive: true });
  writeFileSync(LOG_PATH, toCsv(prep.log as unknown as Record<string, unknown>[]));
  console.log(`shows.json: ${prep.showsInFile} shows → ${prep.rows.length} rows (${prep.skipped} skipped)`);
  console.log(`log: ${JSON.stringify(prep.byReason)} → ${LOG_PATH}`);
  if (dryRun) { console.log('dry run: nothing written'); return; }

  const res = await syncCalendar(adminClient(), prep, {
    source: 'local data/shows.json',
    onProgress: (done, total) => process.stdout.write(`\rupserted ${done}/${total}`),
  });
  process.stdout.write('\n');
  console.log(`run ${res.run_id}: ${res.rows_inserted} inserted, ${res.rows_updated} updated, ${res.rows_missing} missing (kept)`);
}

main().catch((err) => { console.error(err); process.exit(1); });
