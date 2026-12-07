import { describe, it, expect } from 'vitest';
import { normalizeText, buildSearchText, queryTokens, matchesTokens } from '../src/utils/search.js';

const show = {
  name: 'boot Düsseldorf',
  city: 'Düsseldorf',
  venue: 'Messe Düsseldorf',
  country: 'Germany',
};

describe('search', () => {
  it('folds case, accents and special letters', () => {
    expect(normalizeText('Düsseldorf')).toBe('dusseldorf');
    expect(normalizeText('Malmö – Mässan')).toBe('malmo massan');
    expect(normalizeText('Straße & Ærø')).toBe('strasse aero');
    expect(normalizeText('São Paulo, Brésil')).toBe('sao paulo bresil');
    expect(normalizeText(null)).toBe('');
  });

  it('keeps non-Latin text searchable', () => {
    expect(normalizeText('Москва 2027')).toBe('москва 2027');
  });

  it('matches name, city, venue and country without accents', () => {
    const text = buildSearchText(show);
    expect(matchesTokens(text, queryTokens('dusseldorf'))).toBe(true);
    expect(matchesTokens(text, queryTokens('MESSE'))).toBe(true);
    expect(matchesTokens(text, queryTokens('germany boot'))).toBe(true);
    expect(matchesTokens(text, queryTokens('boot paris'))).toBe(false);
  });

  it('skips missing fields and treats an empty query as no filter', () => {
    expect(buildSearchText({ name: 'X Expo', city: null, venue: undefined, country: 'Spain' })).toBe('x expo spain');
    expect(queryTokens('   ')).toEqual([]);
    expect(matchesTokens('anything', [])).toBe(true);
  });
});
