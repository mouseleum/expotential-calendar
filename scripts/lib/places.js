// Cleans up city and country values after the merge. Sources disagree on
// spelling ("Malmö" / "Malmo", "Las Vegas" / "Las Vegas, NV"), scrapes leave
// debris in the city field ("Hall B6", "1078 GZ Amsterdam"), and Tradeshow
// Calendar itself files some shows under the wrong country ("Helsinki |
// United States").
//
// Runs as a late pass: show ids are built from the original city and are
// deliberately not rebuilt here, so cleaning a city never orphans flags or
// cached classifications.

import { cityKey } from './major-cities.js';

const US_STATES = new Set(('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR').split(' '));
const CA_PROVINCES = new Set(('AB BC MB NB NL NS NT NU ON PE QC SK YT').split(' '));
const COUNTRY_ALIASES = { Korea: 'South Korea' };

// A city needs this many shows in one country, and this share of all shows
// naming that city, before a show filed elsewhere is moved to that country.
const DOMINANT_MIN = 8;
const DOMINANT_SHARE = 0.9;
// Same thresholds, lower floor, for adopting a state/province suffix.
const REGION_MIN = 5;

// "Las Vegas, NV" → { base: "Las Vegas", region: "NV" }; no recognised suffix → region null.
export function splitRegion(city) {
  const m = /^(.*?),\s*([A-Za-z]{2})$/.exec(city || '');
  if (!m) return { base: city || '', region: null };
  const region = m[2].toUpperCase();
  return US_STATES.has(region) || CA_PROVINCES.has(region) ? { base: m[1].trim(), region } : { base: city, region: null };
}

function regionCountry(region) {
  if (US_STATES.has(region)) return 'United States';
  if (CA_PROVINCES.has(region)) return 'Canada';
  return null;
}

// Removes scrape debris from one city value. Returns the cleaned name, or
// null when what is left is not a city at all.
export function cleanCity(city) {
  if (!city) return null;
  let c = String(city).replace(/\s+/g, ' ').trim();
  if (/\bhong\s?kong\b|\bhksar\b/i.test(c)) return 'Hong Kong'; // "HKSAR,Hong Kong, S.A.R.", "Hongkong,Hong Kong, S.A.R."
  c = c.replace(/,\s*the$/i, '');                           // "Amsterdam, the" (from "…, the Netherlands")
  c = c.replace(/^\d{4,5}(?:\s?[A-Z]{2})?\s+(?=\p{L})/u, ''); // leading postcode: "1078 GZ Amsterdam", "27412 Tarmstedt"
  if (/^(halls?|halle|booth|stand|pavilion|level|floor)\s*[a-z]?\d/i.test(c)) return null; // "Hall B6"
  if (/\d/.test(c)) return null;                             // anything else with digits is an address, not a city
  return c || null;
}

const nonAscii = (s) => [...s].filter((ch) => ch.codePointAt(0) > 127).length;

// Picks the spelling to show for a set of variants ({ spelling: count }):
// the properly accented one if there is one (sources that drop accents are
// just lossy), otherwise the most common.
export function preferredSpelling(counts) {
  return Object.entries(counts).sort((a, b) =>
    nonAscii(b[0]) - nonAscii(a[0]) || b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

// Normalises city and country on every show, in place. `cityAliases` maps an
// alternative city name to the one to show. Returns what was changed.
export function normalizePlaces(shows, cityAliases = {}) {
  const fixes = { debris: [], country: [], spelling: 0, region: 0 };
  const aliasByKey = new Map(Object.entries(cityAliases).map(([from, to]) => [cityKey(from), to]));

  // 1. Per-value clean-up, aliases, country aliases.
  for (const s of shows) {
    if (s.country && COUNTRY_ALIASES[s.country]) s.country = COUNTRY_ALIASES[s.country];
    if (!s.city) continue;
    const cleaned = cleanCity(s.city);
    if (cleaned !== s.city) {
      fixes.debris.push({ id: s.id, from: s.city, to: cleaned });
      s.city = cleaned;
      if (!s.city) continue;
    }
    const { base, region } = splitRegion(s.city);
    const alias = aliasByKey.get(cityKey(base));
    if (alias && alias !== base) { s.city = region ? `${alias}, ${region}` : alias; fixes.spelling++; }
  }

  // 2. Country corrections. A show is left alone when its city carries a
  // state/province that agrees with its country ("London, ON" in Canada).
  // Otherwise, if that city name overwhelmingly belongs to another country in
  // the dataset, the show is moved there.
  const countriesByCity = new Map(); // cityKey → Map(country → count)
  const codeByCountry = new Map();
  for (const s of shows) {
    if (s.country && s.country_code && !codeByCountry.has(s.country)) codeByCountry.set(s.country, s.country_code);
    if (!s.city || !s.country) continue;
    const k = cityKey(s.city);
    if (!countriesByCity.has(k)) countriesByCity.set(k, new Map());
    const m = countriesByCity.get(k);
    m.set(s.country, (m.get(s.country) || 0) + 1);
  }
  // cityKey|REGION pairs seen in the country that region belongs to.
  const knownRegional = new Set();
  for (const s of shows) {
    if (!s.city || !s.country) continue;
    const { region } = splitRegion(s.city);
    if (region && regionCountry(region) === s.country) knownRegional.add(`${cityKey(s.city)}|${region}`);
  }
  const moveTo = (s, country) => {
    fixes.country.push({ id: s.id, name: s.name, city: s.city, from: s.country, to: country });
    s.country = country;
    s.country_code = codeByCountry.get(country) ?? null;
  };
  for (const s of shows) {
    if (!s.city || !s.country) continue;
    const { region } = splitRegion(s.city);
    if (region && regionCountry(region) === s.country) continue;
    const m = countriesByCity.get(cityKey(s.city));
    const total = [...m.values()].reduce((a, n) => a + n, 0);
    const [topCountry, topCount] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topCount >= DOMINANT_MIN && topCount / total >= DOMINANT_SHARE) {
      if (topCountry !== s.country) moveTo(s, topCountry);
    } else if (region && knownRegional.has(`${cityKey(s.city)}|${region}`)) {
      // Too few shows to call a dominant country, but the same "City, ST" is
      // on record in the state's own country ("Albuquerque, NM" filed under
      // Canada): the country is the part that is wrong.
      moveTo(s, regionCountry(region));
    }
  }

  // 3. One spelling per city within a country, and one state/province
  // suffix for US/Canadian cities that almost always carry the same one.
  const groups = new Map(); // country|cityKey → { spellings: {base: n}, regions: {XX: n}, shows: [] }
  for (const s of shows) {
    if (!s.city || !s.country) continue;
    const { base, region } = splitRegion(s.city);
    const k = `${s.country}|${cityKey(base)}`;
    if (!groups.has(k)) groups.set(k, { spellings: {}, regions: {}, shows: [] });
    const g = groups.get(k);
    g.spellings[base] = (g.spellings[base] || 0) + 1;
    // Only a suffix that fits the country counts ("Las Vegas, ON" in the US does not).
    if (region && regionCountry(region) === s.country) g.regions[region] = (g.regions[region] || 0) + 1;
    g.shows.push(s);
  }
  for (const g of groups.values()) {
    const base = preferredSpelling(g.spellings);
    const regionTotal = Object.values(g.regions).reduce((a, n) => a + n, 0);
    const [topRegion, topRegionCount] = Object.entries(g.regions).sort((a, b) => b[1] - a[1])[0] || [null, 0];
    const adoptRegion = topRegionCount >= REGION_MIN && topRegionCount / regionTotal >= DOMINANT_SHARE ? topRegion : null;
    for (const s of g.shows) {
      const cur = splitRegion(s.city);
      const validRegion = cur.region && regionCountry(cur.region) === s.country ? cur.region : null;
      // A suffix that doesn't fit the country is replaced only when the city
      // has a clear one to adopt; otherwise it is kept rather than dropped.
      const region = validRegion || adoptRegion || cur.region;
      const next = region ? `${base}, ${region}` : base;
      if (next !== s.city) {
        if ((region || null) !== (cur.region || null)) fixes.region++; else fixes.spelling++;
        s.city = next;
      }
    }
  }
  return fixes;
}

// True when two city values name the same place for de-duplication:
// "Las Vegas" and "Las Vegas, NV" match, "Franklin, IN" and "Franklin, TN"
// do not.
export function sameCity(a, b) {
  if (!a || !b) return false;
  const ra = splitRegion(a).region, rb = splitRegion(b).region;
  if (ra && rb && ra !== rb) return false;
  return cityKey(a) === cityKey(b);
}
