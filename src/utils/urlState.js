// Filter state ↔ URL query param. Venue/country values contain commas,
// spaces, and diacritics, so per-field params are fragile — the whole filter
// object is base64url-encoded JSON in a single `f` param instead. Decoding
// goes through the hardened filtersFromJSON, so a stale or garbage link can
// never crash the app.

import { filtersToJSON, filtersFromJSON } from './filterSerialize';

function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

// '' when filters equal `defaults` (keeps the address bar clean on load).
export function filtersToParam(filters, defaults) {
  const json = JSON.stringify(filtersToJSON(filters));
  if (defaults && json === JSON.stringify(filtersToJSON(defaults))) return '';
  return b64urlEncode(json);
}

// null when the param is absent/undecodable — caller falls back to defaults.
export function filtersFromParam(param) {
  if (!param) return null;
  try {
    const obj = JSON.parse(b64urlDecode(param));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    return filtersFromJSON(obj);
  } catch {
    return null;
  }
}

// Shared shortlist: show ids joined with '~' in a single `ids` param. Ids are
// slugs (a-z, 0-9, '-'), so the value needs no escaping. Anything that isn't
// slug-shaped is dropped, and the list is capped so a hand-made link can't
// bloat the page.
const MAX_SHARED_IDS = 200;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,200}$/;

export function idsToParam(ids) {
  return [...new Set(ids)].filter((id) => ID_RE.test(id)).slice(0, MAX_SHARED_IDS).join('~');
}

export function idsFromParam(param) {
  if (!param || typeof param !== 'string') return [];
  return [...new Set(param.split('~'))].filter((id) => ID_RE.test(id)).slice(0, MAX_SHARED_IDS);
}
