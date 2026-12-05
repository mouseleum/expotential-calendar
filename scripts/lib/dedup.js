// Decides whether two listings from different sources are the same show.
// Lives here rather than in merge.js so it can be tested (merge.js runs its
// pipeline on import).

import { stripDiacritics } from './normalize.js';
import { sameCity } from './places.js';

// Words that don't carry identity — strip them so token-set comparison
// works across naming-convention differences across sources.
export const STOP_TOKENS = new Set([
  'the', 'a', 'an', 'of', 'and', 'for', 'on', 'in', 'at', 'by', 'to',
  'annual', 'conference', 'congress', 'meeting', 'expo', 'exposition',
  'summit', 'symposium', 'forum', 'fair', 'exhibition', 'show', 'event',
  'days', 'week', 'trade',
  'international', 'global', 'world', 'european', 'europe', 'asian', 'asia',
  'american', 'america', 'north', 'south', 'east', 'west',
]);

export function normalizeForMatch(name, city) {
  const cityTokens = (city || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const tokens = (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&amp;|&/g, 'and')
    .replace(/\b20\d{2}\b/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP_TOKENS.has(w) && !cityTokens.includes(w));
  return [...new Set(tokens)].sort().join(' ');
}

// The whole name as one run of letters and digits, edition year removed.
// Sources split the same name differently ("WasteExpo" / "WASTE EXPO",
// "Idéobain" / "IDEO BAIN", "POWERGEN" / "POWER-GEN"), which the token
// comparison cannot see through.
export function squashName(name) {
  return stripDiacritics(String(name || '').toLowerCase())
    .replace(/&amp;|&/g, 'and')
    .replace(/\b20\d{2}\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

// Shortest squashed name trusted on its own; below this a coincidence
// between two different shows is too likely.
const SQUASH_MIN = 6;

// True if two shows are likely the same: similar normalized name + same city +
// start dates within two weeks.
export function isLikelyDup(a, b) {
  if (!a.city || !b.city) return false;
  if (!sameCity(a.city, b.city)) return false;
  const sa = squashName(a.name);
  const sameSquashed = sa.length >= SQUASH_MIN && sa === squashName(b.name);
  if (!sameSquashed) {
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
  }
  if (!a.start_date || !b.start_date) return false;
  const daysApart = Math.abs(
    (new Date(a.start_date + 'T00:00:00Z') - new Date(b.start_date + 'T00:00:00Z')) / (1000 * 60 * 60 * 24)
  );
  return daysApart <= 14; // within ~2 weeks → same edition
}
