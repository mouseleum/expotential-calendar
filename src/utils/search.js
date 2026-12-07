// Text search over a show's name, city, venue and country. Both the query and
// the haystack go through normalizeText, so "dusseldorf" finds "Düsseldorf"
// and "malmo" finds "Malmö". The haystack is built once per show (see
// App.jsx), not on every keystroke.

const FOLD = { ß: 'ss', ø: 'o', æ: 'ae', œ: 'oe', đ: 'd', ł: 'l', ı: 'i' };

export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[ßøæœđłı]/g, (c) => FOLD[c])
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function buildSearchText(show) {
  return normalizeText([show.name, show.city, show.venue, show.country].filter(Boolean).join(' '));
}

// Every word of the query must appear somewhere in the haystack.
export function queryTokens(query) {
  const q = normalizeText(query);
  return q ? q.split(' ') : [];
}

export function matchesTokens(searchText, tokens) {
  for (const t of tokens) if (!searchText.includes(t)) return false;
  return true;
}
