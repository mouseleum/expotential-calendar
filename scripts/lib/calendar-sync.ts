// The calendar → Supabase sync, shared by the Node scripts
// (scripts/import-calendar-json.ts, scripts/link-events.ts) and the
// calendar-import Edge Function (supabase/functions/calendar-import), which
// runs it weekly inside Supabase. No file system, no env: callers pass a
// service-role client and the parsed shows.json.
import type { SupabaseClient } from '@supabase/supabase-js';
import { ShowsFileSchema, SHOW_FIELDS } from '../../src/types/show.ts';
import { assignSeriesKeys, toCalendarRow, type LogEntry } from './calendar-rows.ts';

const BATCH = 500;
export const SKIPPED_REASONS = new Set<LogEntry['reason']>(['duplicate', 'ambiguous', 'no_city']);

export interface PreparedImport {
  showsInFile: number;
  rows: ReturnType<typeof toCalendarRow>[];
  log: LogEntry[];
  byReason: Record<string, number>;
  skipped: number;
  unknownFields: string[];
  missingCountryCodes: string[];
}

/** Validates shows.json and maps it to calendar_shows rows. Pure. */
export function prepareImport(raw: unknown): PreparedImport {
  const file = ShowsFileSchema.parse(raw);
  const known = new Set<string>(SHOW_FIELDS);
  const unknown = new Set<string>();
  for (const s of (raw as { shows: Record<string, unknown>[] }).shows) {
    for (const k of Object.keys(s)) if (!known.has(k)) unknown.add(k);
  }
  const { keyed, log } = assignSeriesKeys(file.shows);
  const rows = keyed.map(toCalendarRow);
  const byReason: Record<string, number> = {};
  for (const l of log) byReason[l.reason] = (byReason[l.reason] ?? 0) + 1;
  return {
    showsInFile: file.shows.length,
    rows,
    log,
    byReason,
    skipped: log.filter((l) => SKIPPED_REASONS.has(l.reason)).length,
    unknownFields: [...unknown],
    missingCountryCodes: [...new Set(rows.filter((r) => r.country_name && !r.country_code).map((r) => r.country_name!))],
  };
}

export interface SyncResult {
  run_id: string;
  rows_seen: number;
  rows_inserted: number;
  rows_updated: number;
  rows_missing: number;
}

async function selectAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * Upserts prepared rows into calendar_shows on (series_key, edition_year) and
 * records a calendar_scrape_runs row. Never deletes: rows not in this run keep
 * their last_seen_at and are counted in rows_missing. Never touches
 * first_seen_at or event_id on existing rows.
 */
export async function syncCalendar(
  db: SupabaseClient, prep: PreparedImport, opts: { source: string; onProgress?: (done: number, total: number) => void },
): Promise<SyncResult> {
  const { rows } = prep;
  const startedAt = new Date().toISOString();
  const { data: run, error: runErr } = await db.from('calendar_scrape_runs')
    .insert({ started_at: startedAt, status: 'running', rows_seen: rows.length, notes: `source: ${opts.source}` })
    .select('id').single();
  if (runErr) throw new Error(`create run: ${runErr.message}`);

  try {
    const existing = await selectAll<{ id: string; series_key: string; edition_year: number; calendar_slug: string | null }>(
      (from, to) => db.from('calendar_shows').select('id, series_key, edition_year, calendar_slug').order('id').range(from, to));
    const keyOf = (r: { series_key: string; edition_year: number }) => `${r.series_key}|${r.edition_year}`;
    const existingKeys = new Set(existing.map(keyOf));

    // calendar_slug is unique. If a slug now maps to a different
    // (series_key, edition_year) than last run, release it from the old row first.
    const newKeyBySlug = new Map(rows.map((r) => [r.calendar_slug, keyOf(r)]));
    const release = existing.filter((e) => e.calendar_slug && newKeyBySlug.has(e.calendar_slug) && newKeyBySlug.get(e.calendar_slug) !== keyOf(e));
    for (let i = 0; i < release.length; i += BATCH) {
      const { error } = await db.from('calendar_shows').update({ calendar_slug: null }).in('id', release.slice(i, i + BATCH).map((e) => e.id));
      if (error) throw new Error(`release slugs: ${error.message}`);
    }

    const payload = rows.map((r) => ({ ...r, last_seen_at: startedAt, scrape_run_id: run.id }));
    for (let i = 0; i < payload.length; i += BATCH) {
      const { error } = await db.from('calendar_shows').upsert(payload.slice(i, i + BATCH), { onConflict: 'series_key,edition_year' });
      if (error) throw new Error(`upsert batch ${i / BATCH}: ${error.message}`);
      opts.onProgress?.(Math.min(i + BATCH, payload.length), payload.length);
    }

    const inserted = rows.filter((r) => !existingKeys.has(keyOf(r))).length;
    const { count: missing, error: missErr } = await db.from('calendar_shows')
      .select('id', { count: 'exact', head: true })
      .or(`last_seen_at.is.null,last_seen_at.lt.${startedAt}`);
    if (missErr) throw new Error(`count missing: ${missErr.message}`);

    const result: SyncResult = {
      run_id: run.id, rows_seen: rows.length, rows_inserted: inserted,
      rows_updated: rows.length - inserted, rows_missing: missing ?? 0,
    };
    const notes = `source: ${opts.source}; skipped ${prep.skipped}; log ${JSON.stringify(prep.byReason)}${release.length ? `; ${release.length} slugs moved` : ''}`;
    const { error: finErr } = await db.from('calendar_scrape_runs').update({
      finished_at: new Date().toISOString(), status: 'succeeded',
      rows_inserted: result.rows_inserted, rows_updated: result.rows_updated, rows_missing: result.rows_missing, notes,
    }).eq('id', run.id);
    if (finErr) throw new Error(`finish run: ${finErr.message}`);
    return result;
  } catch (err) {
    await db.from('calendar_scrape_runs').update({
      finished_at: new Date().toISOString(), status: 'failed', notes: String((err as Error).message).slice(0, 1000),
    }).eq('id', run.id);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Linking to exhibitor-list events
// ---------------------------------------------------------------------------
export interface LinkCandidate {
  show_id: string; show_name: string; show_year: number; show_start_date: string | null;
  event_id: string; event_name: string; event_year: number; similarity: number; exact: boolean;
}

export interface ReviewRow {
  confirm: string; similarity: string; kind: 'near' | 'exact_not_one_to_one';
  show_name: string; show_year: number; show_start_date: string | null;
  event_name: string; event_year: number; show_id: string; event_id: string; already_linked_to: string;
}

/**
 * Sets calendar_shows.event_id for exact one-to-one matches (same normalised
 * name with the year stripped, same year) and returns everything else above
 * the threshold for manual review. Never overwrites an existing link.
 */
export async function linkEvents(db: SupabaseClient, threshold = 0.6): Promise<{ linked: LinkCandidate[]; review: ReviewRow[] }> {
  const { data, error } = await db.rpc('calendar_event_link_candidates', { p_threshold: threshold });
  if (error) throw new Error(error.message);
  const candidates = (data ?? []) as LinkCandidate[];

  const { data: linkedRows, error: linkedErr } = await db.from('calendar_shows').select('id, event_id').not('event_id', 'is', null);
  if (linkedErr) throw new Error(linkedErr.message);
  const current = new Map((linkedRows ?? []).map((r) => [r.id as string, r.event_id as string]));

  const exact = candidates.filter((c) => c.exact);
  const tally = (key: (c: LinkCandidate) => string) => {
    const m = new Map<string, number>();
    for (const c of exact) m.set(key(c), (m.get(key(c)) ?? 0) + 1);
    return m;
  };
  const perShow = tally((c) => c.show_id);
  const perEvent = tally((c) => c.event_id);
  const oneToOne = exact.filter((c) => perShow.get(c.show_id) === 1 && perEvent.get(c.event_id) === 1);

  const linked: LinkCandidate[] = [];
  for (const c of oneToOne.filter((c) => !current.has(c.show_id))) {
    const { data: upd, error: upErr } = await db.from('calendar_shows')
      .update({ event_id: c.event_id }).eq('id', c.show_id).is('event_id', null).select('id');
    if (upErr) throw new Error(`link ${c.show_name}: ${upErr.message}`);
    if (upd?.length) linked.push(c);
  }

  const auto = new Set(oneToOne.map((c) => `${c.show_id}|${c.event_id}`));
  const review: ReviewRow[] = candidates
    .filter((c) => !auto.has(`${c.show_id}|${c.event_id}`) && current.get(c.show_id) !== c.event_id)
    .sort((a, b) => b.similarity - a.similarity)
    .map((c) => ({
      confirm: '', similarity: c.similarity.toFixed(3), kind: c.exact ? 'exact_not_one_to_one' : 'near',
      show_name: c.show_name, show_year: c.show_year, show_start_date: c.show_start_date,
      event_name: c.event_name, event_year: c.event_year, show_id: c.show_id, event_id: c.event_id,
      already_linked_to: current.get(c.show_id) ?? '',
    }));
  return { linked, review };
}

export const REVIEW_COLUMNS: (keyof ReviewRow)[] = [
  'confirm', 'similarity', 'kind', 'show_name', 'show_year', 'show_start_date',
  'event_name', 'event_year', 'show_id', 'event_id', 'already_linked_to',
];
