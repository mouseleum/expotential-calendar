// "Other editions" and "same dates" lookups for the show detail panel.

import { normalizeText } from './search';

// Name with years and edition numbers removed, so "Vitafoods Europe 2027"
// and "Vitafoods Europe 2028" share a key.
export function seriesKey(name) {
  return normalizeText(name)
    .split(' ')
    .filter((t) => !/^(19|20)\d{2}$/.test(t) && !/^\d+(st|nd|rd|th)$/.test(t))
    .join(' ');
}

export function otherEditions(show, allShows) {
  const key = seriesKey(show.name);
  if (key.length < 4) return [];
  return allShows
    .filter((s) => s.id !== show.id && s.country === show.country && seriesKey(s.name) === key)
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
}

// Shows whose dates overlap this one's. Same country first, then by start date.
export function overlapping(show, allShows) {
  if (!show.start_date) return [];
  const start = show.start_date;
  const end = show.end_date || show.start_date;
  return allShows
    .filter((s) => s.id !== show.id && s.start_date
      && s.start_date <= end && (s.end_date || s.start_date) >= start)
    .sort((a, b) =>
      (b.country === show.country) - (a.country === show.country)
      || a.start_date.localeCompare(b.start_date)
      || a.name.localeCompare(b.name));
}
