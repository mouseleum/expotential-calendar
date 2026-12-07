// Turns the filter state into the removable chips shown under the filter bar.
// Each chip carries a `patch`: the partial filter state that clears it.

import { REGIONS } from './regions';
import { sourceLabel } from './sources';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AUDIENCE_LABELS = { b2b: 'B2B', b2c: 'B2C', mixed: 'Mixed', unknown: 'Unknown audience' };

function monthLabel(ym) {
  if (!ym || ym.length < 7) return '';
  const m = MONTHS[parseInt(ym.slice(5, 7), 10) - 1];
  return m ? `${m} ${ym.slice(0, 4)}` : ym;
}

function sameSet(set, list) {
  if (set.size !== new Set(list).size) return false;
  for (const v of list) if (!set.has(v)) return false;
  return true;
}

function listLabel(values, noun) {
  if (values.length <= 2) return values.join(', ');
  return `${values.length} ${noun}`;
}

// Label for a country selection: a region name when it matches one exactly.
export function countriesLabel(countries) {
  const region = REGIONS.find((r) => sameSet(countries, r.countries));
  if (region) return region.name;
  return listLabel([...countries].sort(), 'countries');
}

export function dateLabel(dateFrom, dateTo) {
  const from = monthLabel(dateFrom);
  const to = monthLabel(dateTo);
  if (from && to) return from === to ? from : `${from} – ${to}`;
  if (from) return `From ${from}`;
  if (to) return `Until ${to}`;
  return '';
}

export function filterChips(filters) {
  const chips = [];
  if (filters.query.trim()) {
    chips.push({ id: 'query', label: `“${filters.query.trim()}”`, patch: { query: '' } });
  }
  if (filters.countries.size > 0) {
    chips.push({ id: 'countries', label: countriesLabel(filters.countries), patch: { countries: new Set() } });
  }
  if (filters.venues.size > 0) {
    chips.push({ id: 'venues', label: listLabel([...filters.venues].sort(), 'venues'), patch: { venues: new Set() } });
  }
  if (filters.dateFrom || filters.dateTo) {
    chips.push({ id: 'dates', label: dateLabel(filters.dateFrom, filters.dateTo), patch: { dateFrom: '', dateTo: '' } });
  }
  if (filters.week && filters.weekYear) {
    chips.push({ id: 'week', label: `Week ${filters.week}, ${filters.weekYear}`, patch: { week: '', weekYear: '' } });
  }
  if (filters.industries.size > 0) {
    chips.push({ id: 'industries', label: listLabel([...filters.industries], 'industries'), patch: { industries: new Set() } });
  }
  if (filters.audiences.size > 0) {
    const labels = [...filters.audiences].map((a) => AUDIENCE_LABELS[a] || a);
    chips.push({ id: 'audiences', label: labels.join(' + '), patch: { audiences: new Set() } });
  }
  if (filters.minAttendees) {
    chips.push({ id: 'minAttendees', label: `${Number(filters.minAttendees).toLocaleString('en-US')}+ attendees`, patch: { minAttendees: '' } });
  }
  if (filters.sources.size > 0) {
    chips.push({ id: 'sources', label: listLabel([...filters.sources].map(sourceLabel), 'sources'), patch: { sources: new Set() } });
  }
  if (filters.majorCitiesOnly) chips.push({ id: 'majorCitiesOnly', label: 'Major cities', patch: { majorCitiesOnly: false } });
  if (filters.scan2leadOnly) chips.push({ id: 'scan2leadOnly', label: 'Scan2Lead reference', patch: { scan2leadOnly: false } });
  if (filters.flaggedOnly) chips.push({ id: 'flaggedOnly', label: 'Flagged', patch: { flaggedOnly: false } });
  return chips;
}

// 'YYYY-MM' for the month `offset` months after `now`.
export function monthOffset(now, offset) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  return d.toISOString().slice(0, 7);
}
