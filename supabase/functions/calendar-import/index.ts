// calendar-import — daily sync of the Expotential calendar into
// calendar_shows, run inside Supabase so no service key ever leaves it.
//
// Called by pg_cron every day at 20:00 UTC (exporepoapi migrations 0013 and
// 0016), so it picks up the Monday GitHub refresh whenever that lands. It:
//   1. fetches data/shows.json from this repo's main branch (fixed URL),
//   2. validates and maps it with the same code as scripts/import-calendar-json.ts,
//   3. upserts calendar_shows and records a calendar_scrape_runs row,
//   4. links exact one-to-one matches to exhibitor-list `events`.
//
// Auth: deployed with JWT verification off; every request must carry an
// x-import-token that matches the `calendar_import_token` Vault secret. The
// function checks it through calendar_import_token_ok() (service role only),
// so the token exists only in the database. The service key comes from the
// function's own environment. Nobody has to copy a key anywhere.
//
// Deploy (from the repo root, so the shared scripts/ and src/ files are bundled):
//   supabase functions deploy --no-verify-jwt --project-ref hihhgpzcklusonxnbfcn calendar-import
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { prepareImport, syncCalendar, linkEvents } from '../../../scripts/lib/calendar-sync.ts';

const SHOWS_URL = 'https://raw.githubusercontent.com/mouseleum/expotential-calendar/main/data/shows.json';

const BodySchema = z.strictObject({ dry_run: z.boolean().optional() });

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function serviceKey(): string {
  // New-style secret keys come as a JSON map; fall back to the legacy key.
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (keys) {
    const k = (JSON.parse(keys) as Record<string, string>).default;
    if (k) return k;
  }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!legacy) throw new Error('no service key in the function environment');
  return legacy;
}

Deno.serve(async (req) => {
  const t0 = performance.now();
  if (req.method !== 'POST') return json(405, { error: 'POST only' });

  const token = req.headers.get('x-import-token') ?? '';
  if (token.length < 32 || token.length > 256) return json(401, { error: 'unauthorized' });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: tokenOk, error: tokenErr } = await db.rpc('calendar_import_token_ok', { p_token: token });
  if (tokenErr) {
    console.error(JSON.stringify({ step: 'auth', error: tokenErr.message }));
    return json(503, { error: 'token check failed' });
  }
  if (tokenOk !== true) return json(401, { error: 'unauthorized' });

  let body: z.infer<typeof BodySchema>;
  try {
    const text = await req.text();
    body = BodySchema.parse(text ? JSON.parse(text) : {});
  } catch {
    return json(400, { error: 'body must be {} or {"dry_run": true}' });
  }

  try {
    const res = await fetch(SHOWS_URL);
    if (!res.ok) throw new Error(`fetch shows.json: HTTP ${res.status}`);
    const prep = prepareImport(await res.json());
    const summary = {
      shows_in_file: prep.showsInFile, rows: prep.rows.length, skipped: prep.skipped,
      log: prep.byReason, unknown_fields: prep.unknownFields, countries_without_code: prep.missingCountryCodes,
    };
    if (body.dry_run) {
      console.log(JSON.stringify({ step: 'dry_run', rows: prep.rows.length, ms: Math.round(performance.now() - t0) }));
      return json(200, { dry_run: true, ...summary });
    }

    const sync = await syncCalendar(db, prep, { source: SHOWS_URL });
    const { linked, review } = await linkEvents(db);
    console.log(JSON.stringify({ step: 'done', ...sync, linked: linked.length, review: review.length, ms: Math.round(performance.now() - t0) }));
    return json(200, {
      ...summary, ...sync,
      events_linked: linked.map((c) => ({ show: c.show_name, year: c.show_year, event: c.event_name })),
      link_candidates_for_review: review.length,
    });
  } catch (err) {
    console.error(JSON.stringify({ step: 'failed', error: (err as Error).message }));
    return json(500, { error: (err as Error).message });
  }
});
