// Per-show clean-up applied by merge.js right after the sources are loaded.
// Ids are already built by then and are never rebuilt, so nothing here can
// detach a flag, an industry edit or a cached classification.

const NAMED_ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

const fromCode = (n) => {
  try { return String.fromCodePoint(n); } catch { return ''; }
};

// Decodes HTML entities a scrape left in a name ("&#8203;", "&amp;"), removes
// invisible characters (zero-width space, soft hyphen, BOM) and collapses
// whitespace.
export function cleanName(name) {
  if (!name) return name;
  return String(name)
    .replace(/&#(\d+);/g, (_, n) => fromCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => fromCode(parseInt(h, 16)))
    .replace(/&(amp|quot|apos|lt|gt|nbsp);/gi, (_, k) => NAMED_ENTITIES[k.toLowerCase()])
    .replace(/[\u200B-\u200F\u2060\uFEFF\u00AD]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Sites that list or sell around a show rather than being the show's own
// site. A link there is kept as the show's source_url, not as its website.
const LISTING_HOSTS = new Set(['expoexhibitionstands.com']);

// Returns a usable absolute URL, or null when there is none: adds the scheme
// to "//host/path" and "host/path", and drops values that are not a web
// address at all or that point at a listing site.
export function cleanWebsite(url) {
  if (!url) return null;
  let u = String(url).trim().replace(/^(https?:)?\/\/\s+/i, (_, scheme) => `${scheme || 'https:'}//`);
  if (u.startsWith('//')) u = `https:${u}`;
  else if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  let parsed;
  try { parsed = new URL(u); } catch { return null; }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  // "mailto:info@example.com" would otherwise parse as a host with a login.
  if (/\s/.test(u) || !host.includes('.') || parsed.username) return null;
  if (LISTING_HOSTS.has(host)) return null;
  return u;
}

// 'YYYY-MM-DD' for `days` days before `today` (a Date; UTC).
export function isoDaysAgo(days, today = new Date()) {
  return new Date(today.getTime() - days * 86400000).toISOString().slice(0, 10);
}

// True when the show finished before `cutoff` ('YYYY-MM-DD'). A show with no
// end date, or with one that is earlier than its start (a scrape error: Expo
// Stands has "2027-01-12 → 2025-01-13"), is judged by its start date; one
// with no dates at all is never "ended".
export function endedBefore(show, cutoff) {
  const { start_date: start, end_date: end } = show;
  const last = end && (!start || end >= start) ? end : start;
  return Boolean(last) && last < cutoff;
}
