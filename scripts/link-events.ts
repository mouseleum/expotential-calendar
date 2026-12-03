#!/usr/bin/env -S npx tsx
// Links calendar_shows to exhibitor-list events (exporepoapi `events`) by
// filling calendar_shows.event_id — the join the v2 MCP tool runs on.
//
//   npm run link:events   (needs .env)
//
// - Exact one-to-one match (same normalised name with the year stripped, same
//   year): event_id is set automatically. The weekly calendar-import Edge
//   Function does this step too.
// - Near match (trigram similarity ≥ 0.6, same year), or an exact match that
//   isn't one-to-one: not set; written to scripts/out/event-link-review.csv.
//   Put "y" in `confirm` and run `npm run link:apply`.
// Never overwrites an event_id that is already set.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { linkEvents, REVIEW_COLUMNS } from './lib/calendar-sync.ts';
import { toCsv } from './lib/csv.ts';
import { adminClient } from './lib/supabase-admin.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REVIEW_PATH = resolve(ROOT, 'scripts/out/event-link-review.csv');
const THRESHOLD = Number(process.env.LINK_THRESHOLD ?? 0.6);

async function main() {
  const { linked, review } = await linkEvents(adminClient(), THRESHOLD);
  for (const c of linked) console.log(`linked  ${c.show_name} ${c.show_year} → ${c.event_name}`);
  mkdirSync(dirname(REVIEW_PATH), { recursive: true });
  writeFileSync(REVIEW_PATH, toCsv(review as unknown as Record<string, unknown>[], REVIEW_COLUMNS));
  console.log(`${linked.length} exact links set; ${review.length} candidates for review → ${REVIEW_PATH}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
