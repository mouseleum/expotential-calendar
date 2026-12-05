#!/usr/bin/env node
// Merge raw scraper outputs (Tradeshow Calendar + per-venue scrapes)
// → final data/shows.json + public/shows.json
// Conflicts go to data/review-needed.json.

import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { slugify } from './lib/slugify.js';
import { diffShows } from './lib/diff.js';
import { updateAliases, carryOver } from './lib/id-aliases.js';
import {
  prepareScan2Lead, matchesScan2Lead,
  normalizeVenue, urlToDomain, splitIndustry,
} from './lib/normalize.js';
import { computeMajorCities, isMajorCity, cityKey as placeKey } from './lib/major-cities.js';
import { normalizePlaces, sameCity } from './lib/places.js';
import { INDUSTRY_SEGMENTS } from '../src/utils/industries.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const RAW_PATH = resolve(ROOT, 'data/tradeshow-calendar-raw.json');
const VENUE_DIR = resolve(ROOT, 'data/venue-scrapes');
const VENUES_CONFIG = resolve(ROOT, 'scripts/venues.json');
const VENUE_DOMAINS = resolve(ROOT, 'scripts/venue-domains.json');
const INDUSTRY_RULES = resolve(ROOT, 'scripts/industry-rules.json');
const CITY_ALIASES = resolve(ROOT, 'scripts/city-aliases.json');
const VENUE_ALIASES = resolve(ROOT, 'scripts/venue-aliases.json');
const SCAN2LEAD_NAMES = resolve(ROOT, 'scripts/scan2lead-names.json');
const AUDIENCE_PATH = resolve(ROOT, 'data/audience-classifications.json');
const HAIKU_INDUSTRY_PATH = resolve(ROOT, 'data/haiku-classifications.json');

async function loadScan2LeadNames() {
  if (!existsSync(SCAN2LEAD_NAMES)) return [];
  const data = JSON.parse(await readFile(SCAN2LEAD_NAMES, 'utf8'));
  return data.names || [];
}

async function loadVenueAliases() {
  if (!existsSync(VENUE_ALIASES)) return {};
  const data = JSON.parse(await readFile(VENUE_ALIASES, 'utf8'));
  return data.aliases || {};
}

const FINAL_PATH = resolve(ROOT, 'data/shows.json');
const SHIP_PATH = resolve(ROOT, 'public/shows.json');
const REVIEW_PATH = resolve(ROOT, 'data/review-needed.json');
const CHANGELOG_PATH = resolve(ROOT, 'data/changelog.json');
const CHANGELOG_SHIP_PATH = resolve(ROOT, 'public/changelog.json');
const CHANGELOG_KEEP = 8;
const ID_ALIASES_PATH = resolve(ROOT, 'data/id-aliases.json');

async function loadIndustryRules() {
  if (!existsSync(INDUSTRY_RULES)) return null;
  const data = JSON.parse(await readFile(INDUSTRY_RULES, 'utf8'));
  // Pre-compile name keyword regexes
  const compiled = { ...data, name_regex: {} };
  for (const [seg, patterns] of Object.entries(data.name_keywords || {})) {
    compiled.name_regex[seg] = patterns.map((p) => new RegExp(p, 'i'));
  }
  // Lowercased raw-tag substrings for fast matching
  compiled.raw_tag_lower = {};
  for (const [seg, tags] of Object.entries(data.raw_tag_map || {})) {
    compiled.raw_tag_lower[seg] = tags.map((t) => t.toLowerCase());
  }
  return compiled;
}

// Returns the set of canonical segments for a show. Combines raw_tag matches
// (substring in the show's existing industry array) and name_keyword matches
// (regex against show.name).
function classifySegments(show, rules) {
  if (!rules) return new Set();
  const out = new Set();
  const rawTags = (show.industry || []).map((t) => String(t).toLowerCase());
  for (const [seg, lowerTags] of Object.entries(rules.raw_tag_lower)) {
    if (lowerTags.some((t) => rawTags.some((rt) => rt.includes(t)))) {
      out.add(seg);
    }
  }
  const name = show.name || '';
  for (const [seg, regexes] of Object.entries(rules.name_regex)) {
    if (regexes.some((r) => r.test(name))) out.add(seg);
  }
  return out;
}

async function loadDomainMap() {
  if (!existsSync(VENUE_DOMAINS)) return {};
  const data = JSON.parse(await readFile(VENUE_DOMAINS, 'utf8'));
  return data.domains || {};
}

function pickBetter(a, b) {
  const score = (s) => [s.attendees, s.exhibitors, s.venue, s.website, s.city, s.country_code]
    .filter((v) => v !== null && v !== undefined && v !== '').length;
  return score(b) > score(a) ? b : a;
}

function rebuildId(show) {
  const name = slugify(show.name);
  const city = slugify(show.city);
  const ym = show.start_date ? show.start_date.slice(0, 7) : 'unknown';
  return city ? `${name}-${city}-${ym}` : `${name}-${ym}`;
}

// Words that don't carry identity — strip them so token-set comparison
// works across naming-convention differences across sources.
const STOP_TOKENS = new Set([
  'the', 'a', 'an', 'of', 'and', 'for', 'on', 'in', 'at', 'by', 'to',
  'annual', 'conference', 'congress', 'meeting', 'expo', 'exposition',
  'summit', 'symposium', 'forum', 'fair', 'exhibition', 'show', 'event',
  'days', 'week', 'trade',
  'international', 'global', 'world', 'european', 'europe', 'asian', 'asia',
  'american', 'america', 'north', 'south', 'east', 'west',
]);

function normalizeForMatch(name, city) {
  const cityTokens = (city || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const tokens = (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&amp;|&/g, 'and')
    .replace(/\b20\d{2}\b/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP_TOKENS.has(w) && !cityTokens.includes(w));
  return [...new Set(tokens)].sort().join(' ');
}

// True if two shows are likely the same: similar normalized name + same city +
// overlapping start month (allow ±1 month for events that span the boundary).
function isLikelyDup(a, b) {
  if (!a.city || !b.city) return false;
  if (!sameCity(a.city, b.city)) return false;
  const na = normalizeForMatch(a.name, a.city);
  const nb = normalizeForMatch(b.name, b.city);
  if (!na || !nb) return false;
  if (na !== nb) {
    const setA = new Set(na.split(' ').filter(Boolean));
    const setB = new Set(nb.split(' ').filter(Boolean));
    if (setA.size === 0 || setB.size === 0) return false;
    const [small, big] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
    let overlap = 0;
    for (const t of small) if (big.has(t)) overlap++;
    // Require at least 1 shared identity token; allow up to 1 missing if the
    // smaller set has ≥2 tokens (so initialisms and acronym variants still merge).
    const allowedMisses = small.size >= 2 ? 1 : 0;
    if (small.size - overlap > allowedMisses) return false;
  }
  if (!a.start_date || !b.start_date) return false;
  const monthsApart = Math.abs(
    (new Date(a.start_date + 'T00:00:00Z') - new Date(b.start_date + 'T00:00:00Z')) / (1000 * 60 * 60 * 24)
  );
  return monthsApart <= 14; // within ~2 weeks → same edition
}

async function loadTradeshowCalendar() {
  if (!existsSync(RAW_PATH)) return { shows: [], scraped_at: null };
  const raw = JSON.parse(await readFile(RAW_PATH, 'utf8'));
  for (const s of raw.shows) s.id = rebuildId(s);
  return raw;
}

async function loadVenueScrapes(aliases) {
  if (!existsSync(VENUE_DIR)) return [];
  const venuesConfig = existsSync(VENUES_CONFIG)
    ? JSON.parse(await readFile(VENUES_CONFIG, 'utf8'))
    : [];
  const byId = new Map(venuesConfig.map((v) => [v.id, v]));
  const files = (await readdir(VENUE_DIR)).filter((f) => f.endsWith('.json'));
  const shows = [];
  for (const file of files) {
    const data = JSON.parse(await readFile(resolve(VENUE_DIR, file), 'utf8'));
    const venue = byId.get(data.venue_id);
    if (!venue) {
      console.warn(`venue-scrape ${file}: no matching entry in venues.json for id=${data.venue_id}`);
      continue;
    }
    for (const ev of data.events) {
      // Per-event city/country/venue override the venue-config defaults.
      // This supports multi-venue sources (e.g. third-party calendars).
      const city = ev.city || venue.city || null;
      const country = ev.country || venue.country || null;
      const country_code = ev.country_code || (country === venue.country ? venue.country_code : null) || null;
      const rawVenue = ev.venue || venue.name || null;
      const venueName = normalizeVenue(rawVenue, city, aliases);
      const show = {
        name: ev.name,
        start_date: ev.start_date,
        end_date: ev.end_date,
        city,
        country,
        country_code,
        venue: venueName,
        industry: ev.industry || [],
        attendees: ev.attendees ?? null,
        exhibitors: ev.exhibitors ?? null,
        website: ev.website || null,
        source: `venue:${venue.id}`,
        source_url: ev.website || venue.url,
        notes: ev.notes || '',
      };
      show.id = rebuildId(show);
      shows.push(show);
    }
  }
  return shows;
}

async function main() {
  const aliases = await loadVenueAliases();
  const ttc = await loadTradeshowCalendar();
  // Normalize any TTC venues too (rare today — TTC doesn't provide venue —
  // but cheap to run, and future-proofs if TTC ever exposes venue).
  for (const s of ttc.shows) if (s.venue) s.venue = normalizeVenue(s.venue, s.city, aliases);
  const venueShows = await loadVenueScrapes(aliases);
  const domainMap = await loadDomainMap();
  const byId = new Map();
  const conflicts = [];

  // 1. Tradeshow Calendar first (preferred source — more structured data)
  for (const show of ttc.shows) {
    if (!show.start_date) {
      conflicts.push({ reason: 'missing start_date', show });
      continue;
    }
    const existing = byId.get(show.id);
    if (!existing) byId.set(show.id, show);
    else if (existing.name === show.name) byId.set(show.id, pickBetter(existing, show));
    else conflicts.push({ reason: 'id collision (intra-ttc)', id: show.id, existing, incoming: show });
  }

  // 2. Venue scrapes — fuzzy-match against existing first to avoid dups.
  // Bucket by normalized city (diacritic-stripped, lowercase) so spellings
  // like "Lillestrom" and "Lillestrøm" share a bucket.
  // Bucket by place key so "Las Vegas" and "Las Vegas, NV" meet; isLikelyDup
  // still keeps same-named cities in different states apart.
  const cityKey = (city) => placeKey(city);
  const existingByCity = new Map();
  for (const s of byId.values()) {
    const k = cityKey(s.city);
    if (!existingByCity.has(k)) existingByCity.set(k, []);
    existingByCity.get(k).push(s);
  }

  let venueAdded = 0;
  let venueMerged = 0;
  // id a venue show would have had on its own → the show it was folded into.
  const absorbed = new Map();
  for (const show of venueShows) {
    if (!show.start_date) {
      conflicts.push({ reason: 'venue: missing start_date', show });
      continue;
    }
    const k = cityKey(show.city);
    const cityShows = existingByCity.get(k) || [];
    const dup = cityShows.find((s) => isLikelyDup(s, show));
    if (dup) {
      if (!dup.venue) dup.venue = show.venue;
      if (!dup.website) dup.website = show.website;
      // Keep the other source's category text too: the industry rules below
      // read it, and it was being thrown away on a merge.
      if (show.industry?.length) dup.industry = [...new Set([...(dup.industry || []), ...show.industry])];
      if (!dup.source.includes(show.source)) dup.source += `+${show.source}`;
      if (show.id !== dup.id) absorbed.set(show.id, { into: dup.id, name: show.name, intoName: dup.name });
      venueMerged++;
    } else if (byId.has(show.id)) {
      conflicts.push({ reason: 'venue: id collision, fuzzy missed', id: show.id, existing: byId.get(show.id), incoming: show });
    } else {
      byId.set(show.id, show);
      if (!existingByCity.has(k)) existingByCity.set(k, []);
      existingByCity.get(k).push(show);
      venueAdded++;
    }
  }

  // Apply industry-segment classification (rules-based). Adds canonical
  // segments to show.industry while preserving any existing raw tags.
  const rules = await loadIndustryRules();
  let segmentsTagged = 0;
  const perSegment = {};
  for (const show of byId.values()) {
    const segs = classifySegments(show, rules);
    if (segs.size === 0) continue;
    const existing = new Set(show.industry || []);
    let added = false;
    for (const s of segs) {
      if (!existing.has(s)) { existing.add(s); added = true; }
      perSegment[s] = (perSegment[s] || 0) + 1;
    }
    if (added) segmentsTagged++;
    show.industry = [...existing];
  }

  // Tag shows that match a Scan2Lead reference fair.
  const s2lNames = await loadScan2LeadNames();
  const s2lPrepared = prepareScan2Lead(s2lNames);
  let s2lTagged = 0;
  for (const show of byId.values()) {
    if (matchesScan2Lead(show.name, s2lPrepared)) {
      show.scan2lead = true;
      s2lTagged++;
    }
  }

  // Diff against the previous merged dataset (before it is overwritten).
  // Done here, ahead of the caches below, because a show that moved to
  // another month has a new id: the diff tells us which old id it had, so its
  // cached classifications — and, through data/id-aliases.json, the team's
  // flags and edits — follow it instead of being dropped as stale.
  let diff = null;
  if (existsSync(FINAL_PATH)) {
    const prev = JSON.parse(await readFile(FINAL_PATH, 'utf8'));
    // Guard against a silently failed source gutting the dataset (this
    // happened: TTC returned 0 shows to a GitHub Actions runner and the
    // merge shrank 8,066 → 4,890). Abort instead of overwriting good data.
    const prevCount = (prev.shows || []).length;
    if (prevCount > 0 && byId.size < prevCount * 0.7 && !process.env.ALLOW_SHRINK) {
      console.error(
        `ABORT: merged only ${byId.size} shows but the previous dataset had ${prevCount} ` +
        `(>30% shrink) — a source scrape probably failed. Set ALLOW_SHRINK=1 to override.`);
      process.exit(1);
    }
    diff = diffShows(prev.shows || [], [...byId.values()], {
      mergedInto: new Map([...absorbed].map(([id, a]) => [id, a.into])),
    });
  }
  const prevIdAliases = existsSync(ID_ALIASES_PATH) ? JSON.parse(await readFile(ID_ALIASES_PATH, 'utf8')) : {};
  const idAliases = updateAliases(prevIdAliases, [...(diff?.changed ?? []), ...(diff?.merged ?? [])], new Set(byId.keys()));
  await writeFile(ID_ALIASES_PATH, JSON.stringify(idAliases, null, 2) + '\n');
  let cacheCarried = 0;

  // Apply persisted Haiku industry classifications (empty arrays mean the
  // show was judged out-of-segment — kept so classify-with-haiku.js doesn't
  // re-send it). GC entries whose show id no longer exists.
  let haikuApplied = 0;
  let haikuGcd = 0;
  if (existsSync(HAIKU_INDUSTRY_PATH)) {
    const haiku = JSON.parse(await readFile(HAIKU_INDUSTRY_PATH, 'utf8'));
    const carriedH = carryOver(haiku, idAliases);
    cacheCarried += carriedH;
    const liveIdsH = new Set(byId.keys());
    for (const show of byId.values()) {
      const segs = haiku[show.id];
      if (!Array.isArray(segs) || segs.length === 0) continue;
      const existing = new Set(show.industry || []);
      const before = existing.size;
      for (const seg of segs) existing.add(seg);
      if (existing.size > before) haikuApplied++;
      show.industry = [...existing];
    }
    for (const id of Object.keys(haiku)) {
      if (!liveIdsH.has(id)) { delete haiku[id]; haikuGcd++; }
    }
    if (haikuGcd > 0 || carriedH > 0) {
      await writeFile(HAIKU_INDUSTRY_PATH, JSON.stringify(haiku, null, 2));
    }
  }

  // Apply persisted Haiku audience classifications, if any. Also garbage-
  // collect IDs that no longer exist in the dataset (saves the file from
  // growing forever as shows get deduped/dropped across merges).
  let audienceApplied = 0;
  let audienceGcd = 0;
  if (existsSync(AUDIENCE_PATH)) {
    const audiences = JSON.parse(await readFile(AUDIENCE_PATH, 'utf8'));
    const carriedA = carryOver(audiences, idAliases);
    cacheCarried += carriedA;
    const liveIds = new Set([...byId.values()].map((s) => s.id));
    for (const show of byId.values()) {
      if (audiences[show.id]) { show.audience = audiences[show.id]; audienceApplied++; }
    }
    for (const id of Object.keys(audiences)) {
      if (!liveIds.has(id)) { delete audiences[id]; audienceGcd++; }
    }
    if (audienceGcd > 0 || carriedA > 0) {
      await writeFile(AUDIENCE_PATH, JSON.stringify(audiences, null, 2));
    }
  }

  // Apply URL→venue mapping for shows without a venue. Only enriches if
  // the mapped city matches the show's city (or show city is missing).
  let venueFromUrl = 0;
  for (const show of byId.values()) {
    if (show.venue || !show.website) continue;
    const dom = urlToDomain(show.website);
    if (!dom) continue;
    const v = domainMap[dom];
    if (!v) continue;
    if (show.city && v.city && show.city.toLowerCase() !== v.city.toLowerCase()) continue;
    show.venue = v.venue;
    if (!show.city && v.city) show.city = v.city;
    if (!show.country && v.country) show.country = v.country;
    venueFromUrl++;
  }

  // Clean up city and country values (spelling variants, scrape debris,
  // shows filed under the wrong country). Late on purpose: ids are already
  // fixed, so this never changes one.
  const cityAliases = existsSync(CITY_ALIASES) ? JSON.parse(await readFile(CITY_ALIASES, 'utf8')).aliases || {} : {};
  const placeFixes = normalizePlaces([...byId.values()], cityAliases);

  // `industry` holds only the six canonical segments. Whatever category text
  // a source supplied (RX and Expo Stands do) has done its job feeding the
  // rules above; it is kept, separately, in `source_categories`.
  for (const show of byId.values()) {
    const { industry, source_categories } = splitIndustry(show.industry, INDUSTRY_SEGMENTS);
    show.industry = industry;
    if (source_categories.length) show.source_categories = source_categories;
  }

  const shows = [...byId.values()].sort((a, b) => a.start_date.localeCompare(b.start_date));

  // "Major cities only" filter support — see lib/major-cities.js for how
  // qualifying (country, city) pairs are chosen.
  const majorSet = computeMajorCities(shows);
  for (const s of shows) s.major_city = isMajorCity(s, majorSet);

  const final = {
    generated_at: new Date().toISOString(),
    source_scraped_at: ttc.scraped_at,
    count: shows.length,
    countries: new Set(shows.map((s) => s.country).filter(Boolean)).size,
    shows,
  };

  // "What's new" changelog, from the diff computed above. Same-day re-runs
  // replace that day's entry so a manual re-merge doesn't stack duplicates.
  let changelogNote = '';
  if (diff) {
    const today = new Date().toISOString().slice(0, 10);
    let log = [];
    if (existsSync(CHANGELOG_PATH)) {
      log = (JSON.parse(await readFile(CHANGELOG_PATH, 'utf8')).refreshes || [])
        .filter((e) => e.date !== today);
    }
    // The merged pairs go to review-needed.json, not into the panel's file.
    const entry = { ...diff };
    delete entry.merged;
    log.unshift({ date: today, ...entry });
    const payload = JSON.stringify({ refreshes: log.slice(0, CHANGELOG_KEEP) }, null, 2);
    await writeFile(CHANGELOG_PATH, payload);
    await writeFile(CHANGELOG_SHIP_PATH, payload);
    changelogNote = `Changelog: +${diff.counts.added} new, ${diff.counts.changed} date changes, -${diff.counts.removed} dropped while upcoming, ${diff.counts.ended} ended, ${diff.counts.merged} merged into a duplicate`;
  }

  await mkdir(dirname(FINAL_PATH), { recursive: true });
  await mkdir(dirname(SHIP_PATH), { recursive: true });
  await writeFile(FINAL_PATH, JSON.stringify(final, null, 2));
  await writeFile(SHIP_PATH, JSON.stringify(final, null, 2));
  await writeFile(REVIEW_PATH, JSON.stringify({
    conflicts,
    country_corrections: placeFixes.country,
    city_debris: placeFixes.debris,
    // Shows that were separate last run and are one now. Worth a glance: a
    // wrong merge hides a real show.
    newly_merged: (diff?.merged ?? []).map((m) => ({ from: absorbed.get(m.previous_id)?.name, from_id: m.previous_id, into: absorbed.get(m.previous_id)?.intoName, into_id: m.id })),
  }, null, 2));
  if (changelogNote) console.log(changelogNote);
  console.log(`Id aliases: ${Object.keys(idAliases).length} moved shows tracked` + (cacheCarried ? `, ${cacheCarried} cached classifications carried over` : ''));

  console.log(`TTC: ${ttc.shows.length} shows`);
  console.log(`Venues: ${venueShows.length} events (added ${venueAdded}, merged ${venueMerged})`);
  console.log(`Scan2Lead matches: ${s2lTagged} shows tagged`);
  console.log(`Audience tags: ${audienceApplied} shows tagged (B2B / B2C / mixed)` + (audienceGcd ? `, ${audienceGcd} stale ids GC'd` : ''));
  console.log(`Domain map: ${venueFromUrl} shows enriched with venue from URL`);
  console.log(`Haiku industry cache: ${haikuApplied} shows tagged` + (haikuGcd ? `, ${haikuGcd} stale ids GC'd` : ''));
  console.log(`Industry rules: ${segmentsTagged} shows tagged with ≥1 canonical segment`);
  console.log(`Major cities: ${shows.filter((s) => s.major_city).length} / ${shows.length} shows`);
  console.log(`Places: ${placeFixes.spelling} city spellings unified, ${placeFixes.region} state suffixes set, ${placeFixes.debris.length} debris values cleaned, ${placeFixes.country.length} shows moved to the right country`);
  for (const [seg, n] of Object.entries(perSegment).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(5)}  ${seg}`);
  }
  console.log(`Final: ${shows.length} shows / ${final.countries} countries`);
  console.log(`  → ${SHIP_PATH}`);
  if (conflicts.length) console.log(`${conflicts.length} conflicts → ${REVIEW_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
