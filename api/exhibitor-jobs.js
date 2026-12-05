// Exhibitor-list extraction jobs, run by exhibitor-browser-agent on a local machine.
//
// GET  /api/exhibitor-jobs                              → { jobs: { [showId]: JobView } }
// GET  /api/exhibitor-jobs?download=<showId>            → { url }: a 5-minute signed CSV link
// POST /api/exhibitor-jobs {showId, showName, year, url} → { ok, showId, job: JobView }
//
// Queueing a run and downloading a CSV both need the write token, and are
// refused outright if WRITE_TOKEN isn't configured: a run spends Claude credits
// and sends a browser to the given URL. Listing job status stays open.
//
// The queue lives in the Supabase project shared with exporepoapi:
//   events            one row per exhibitor-list URL (source='browser-agent')
//   extraction_jobs   one row per run, agent='browser' (see exporepoapi
//                     db/migrations/0010_extraction_jobs_agent.sql)
// The agent claims pending agent='browser' rows, drives a browser with Claude,
// uploads the CSV to the private Storage bucket 'exhibitor-lists' and sets
// status/summary/output_path (`storage:<bucket>/<path>`).
//
// Vercel KV hash 'exhibitor-jobs' maps calendar show id → latest job id + URL,
// so the calendar can show one status per show.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (server-side only), WRITE_TOKEN.

import { createClient } from '@supabase/supabase-js';
import { createHashStore } from './_lib/kv-hash-store.js';
import { requireWriteAuth } from './_lib/auth.js';
import idAliases from '../data/id-aliases.json' with { type: 'json' };
import { slugify } from '../scripts/lib/slugify.js';

export const EVENT_SOURCE = 'browser-agent';
export const AGENT_KIND = 'browser';
const ACTIVE = new Set(['pending', 'claimed']);

const store = createHashStore({ hashKey: 'exhibitor-jobs', aliases: idAliases });

let supabase = null;
function db() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  supabase ??= createClient(url, key, { auth: { persistSession: false } });
  return supabase;
}

export const CSV_BUCKET = 'exhibitor-lists';

// `storage:exhibitor-lists/<path>` → { bucket, path }, or null for anything
// else (a CSV that only exists on a local worker's disk, or any other bucket:
// downloads are only ever signed for the exhibitor-lists bucket).
export function parseStoragePath(outputPath) {
  const m = /^storage:([a-z0-9][a-z0-9_-]*)\/(.+)$/.exec(outputPath || '');
  if (!m || m[1] !== CSV_BUCKET || m[2].includes('..')) return null;
  return { bucket: m[1], path: m[2] };
}

const SIGNED_URL_SECONDS = 300;

// The most runs that may be queued or running at once, across all shows. Each
// run can spend up to the agent's budget cap, so this bounds what one burst of
// requests can cost.
export const MAX_ACTIVE_JOBS = 10;

// Calendar show ids are slugs (see rebuildId in scripts/merge.js); the longest
// today is ~150 characters.
const SHOW_ID_RE = /^[a-z0-9][a-z0-9-]{2,199}$/;

const PRIVATE_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet', '.corp'];

// The agent opens this URL in a real browser on the worker's machine, so it
// must be an ordinary public website: a domain name on the default port, with
// no credentials. IP addresses (the URL parser also turns forms like
// http://2130706433/ into one), single-label hosts and private suffixes are
// refused, which keeps the worker away from its own machine and network.
export function publicUrlError(parsed) {
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'url must be a valid http(s) URL';
  if (parsed.username || parsed.password) return 'url must not contain a username or password';
  if (parsed.port) return 'url must use the default port';
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const isIp = host.startsWith('[') || host.includes(':') || /^\d+(\.\d+){3}$/.test(host);
  if (isIp || !host.includes('.') || host === 'localhost' || PRIVATE_SUFFIXES.some((s) => host.endsWith(s))) {
    return 'url must be a public website address';
  }
  return null;
}

// Validates a POST body → { input } or { error }.
export function normalizeJobRequest(body) {
  const { showId, showName, year, url } = body || {};
  if (!showId || typeof showId !== 'string') return { error: 'showId required' };
  if (!SHOW_ID_RE.test(showId)) return { error: 'showId is not a calendar show id' };
  if (!showName || typeof showName !== 'string' || !showName.trim()) return { error: 'showName required' };
  let parsed;
  try {
    parsed = new URL(String(url || '').trim());
  } catch {
    return { error: 'url must be a valid http(s) URL' };
  }
  const urlError = publicUrlError(parsed);
  if (urlError) return { error: urlError };
  const y = year == null || year === '' ? null : Number(year);
  if (y !== null && !(Number.isInteger(y) && y >= 1990 && y <= 2100)) {
    return { error: 'year must be a 4-digit year' };
  }
  return {
    input: { showId, showName: showName.trim().slice(0, 200), year: y, url: parsed.toString() },
  };
}

export function eventSlug(showName, year) {
  const base = slugify(showName).slice(0, 80) || 'event';
  return year && !base.endsWith(String(year)) ? `${base}-${year}` : base;
}

// Shape returned to the browser for one show.
export function toJobView(job, entry) {
  return {
    jobId: job?.id ?? entry.jobId,
    url: entry.url,
    queuedAt: entry.at,
    status: job?.status ?? 'unknown',
    error: job?.error ?? null,
    count: job?.summary?.count ?? null,
    expectedTotal: job?.summary?.expected_total ?? null,
    costUsd: job?.summary?.cost_usd ?? null,
    outputPath: job?.output_path ?? null,
    downloadable: parseStoragePath(job?.output_path) !== null,
    workerId: job?.worker_id ?? null,
    completedAt: job?.completed_at ?? null,
  };
}

async function findOrCreateEvent(client, { showName, year, url }) {
  const { data: existing, error: findErr } = await client
    .from('events')
    .select('id')
    .eq('source_url', url)
    .limit(1);
  if (findErr) throw new Error(`event lookup: ${findErr.message}`);
  if (existing?.[0]) return existing[0].id;

  // events.slug is unique: on a clash with another event append -2, -3 …
  const base = eventSlug(showName, year);
  for (let i = 1; i < 50; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const { data, error } = await client
      .from('events')
      .insert({
        source: EVENT_SOURCE,
        slug,
        name: year && !showName.includes(String(year)) ? `${showName} ${year}` : showName,
        year,
        source_url: url,
        adapter_config: {},
        romify_attending: false,
      })
      .select('id')
      .single();
    if (!error) return data.id;
    if (error.code !== '23505') throw new Error(`create event: ${error.message}`); // 23505 = unique violation
  }
  throw new Error('create event: could not find a free slug');
}

const JOB_COLUMNS = 'id, status, error, summary, output_path, worker_id, completed_at';

export default async function handler(req, res) {
  try {
    const client = db();
    if (!client) {
      return res.status(503).json({ error: 'Exhibitor extraction is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing)' });
    }

    const downloadId = req.method === 'GET'
      ? (req.query?.download || new URL(req.url, 'http://x').searchParams.get('download'))
      : null;
    if (downloadId) {
      // The CSVs are paid-for work product: same token as queueing a run.
      if (!requireWriteAuth(req, res, { mandatory: true })) return;
      const entry = (await store.all())[downloadId];
      if (!entry?.jobId) return res.status(404).json({ error: 'No exhibitor run for this show' });
      const { data: job, error } = await client.from('extraction_jobs').select('output_path').eq('id', entry.jobId).maybeSingle();
      if (error) throw new Error(`job lookup: ${error.message}`);
      const loc = parseStoragePath(job?.output_path);
      if (!loc) return res.status(404).json({ error: 'No downloadable CSV for this show (not finished, or saved only on a local worker)' });
      const { data: signed, error: signErr } = await client.storage
        .from(loc.bucket)
        .createSignedUrl(loc.path, SIGNED_URL_SECONDS, { download: loc.path.split('/').pop() });
      if (signErr || !signed?.signedUrl) throw new Error(`signed url: ${signErr?.message ?? 'none returned'}`);
      // JSON instead of a redirect: the browser has to send the token in a
      // header, which a plain link can't do, so the page fetches this and then
      // opens the short-lived link.
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ url: signed.signedUrl });
    }

    if (req.method === 'GET') {
      const entries = await store.all();
      const ids = Object.values(entries).map((e) => e?.jobId).filter(Boolean);
      const byId = {};
      if (ids.length > 0) {
        const { data, error } = await client.from('extraction_jobs').select(JOB_COLUMNS).in('id', ids);
        if (error) throw new Error(`job lookup: ${error.message}`);
        for (const job of data || []) byId[job.id] = job;
      }
      const jobs = {};
      for (const [showId, entry] of Object.entries(entries)) {
        if (entry?.jobId) jobs[showId] = toJobView(byId[entry.jobId], entry);
      }
      return res.status(200).json({ jobs });
    }

    if (req.method === 'POST') {
      if (!requireWriteAuth(req, res, { mandatory: true })) return;
      const { input, error } = normalizeJobRequest(req.body);
      if (error) return res.status(400).json({ error });

      const { count: active, error: countErr } = await client
        .from('extraction_jobs')
        .select('id', { count: 'exact', head: true })
        .eq('agent', AGENT_KIND)
        .in('status', [...ACTIVE]);
      if (countErr) throw new Error(`count active jobs: ${countErr.message}`);
      if ((active ?? 0) >= MAX_ACTIVE_JOBS) {
        return res.status(429).json({ error: `${active} exhibitor runs are already queued or running (limit ${MAX_ACTIVE_JOBS}). Try again when some have finished.` });
      }

      // Don't queue a second run while one is still waiting or running.
      const current = (await store.all())[input.showId];
      if (current?.jobId) {
        const { data } = await client.from('extraction_jobs').select(JOB_COLUMNS).eq('id', current.jobId).maybeSingle();
        if (data && ACTIVE.has(data.status)) {
          return res.status(409).json({ error: 'A run for this show is already queued or running', job: toJobView(data, current) });
        }
      }

      const eventId = await findOrCreateEvent(client, input);
      const { data: job, error: jobErr } = await client
        .from('extraction_jobs')
        .insert({ event_id: eventId, status: 'pending', agent: AGENT_KIND })
        .select(JOB_COLUMNS)
        .single();
      if (jobErr) throw new Error(`queue job: ${jobErr.message}`);

      const entry = { jobId: job.id, url: input.url, at: new Date().toISOString() };
      await store.set(input.showId, entry);
      return res.status(200).json({ ok: true, showId: input.showId, job: toJobView(job, entry) });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method not allowed' });
  } catch (err) {
    console.error('exhibitor-jobs error:', err);
    return res.status(500).json({ error: err.message || 'internal error' });
  }
}
