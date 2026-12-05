import { describe, it, expect } from 'vitest';
import { isLikelyDup, squashName, normalizeForMatch } from '../scripts/lib/dedup.js';

const show = (name, city, start_date) => ({ name, city, start_date });

describe('squashName', () => {
  it('ignores spacing, case, accents, punctuation and the edition year', () => {
    expect(squashName('IDEO BAIN')).toBe(squashName('Idéobain'));
    expect(squashName('POWER-GEN INTERNATIONAL')).toBe(squashName('POWERGEN International'));
    expect(squashName('BrauBeviale 2027')).toBe(squashName('BRAU BEVIALE'));
    expect(squashName('AUTO MÄSSAN')).toBe('automassan');
  });
});

describe('isLikelyDup', () => {
  it('matches names that differ only in how they are split', () => {
    expect(isLikelyDup(show('WasteExpo', 'Las Vegas, NV', '2027-05-03'), show('WASTE EXPO', 'Las Vegas, NV', '2027-05-03'))).toBe(true);
    expect(isLikelyDup(show('Dubai Air Show', 'Dubai', '2027-11-15'), show('Dubai Airshow', 'Dubai', '2027-11-15'))).toBe(true);
    expect(isLikelyDup(show('Lab Asia', 'Kuala Lumpur', '2027-06-09'), show('LabAsia', 'Kuala Lumpur', '2027-06-09'))).toBe(true);
    expect(isLikelyDup(show('AQUA FARM', 'Pordenone', '2027-02-17'), show('AQUAFARM', 'Pordenone', '2027-02-17'))).toBe(true);
  });
  it('still matches on shared identity tokens', () => {
    expect(isLikelyDup(show('ISPO Munich 2026', 'Munich', '2026-11-29'), show('ISPO', 'Munich', '2026-11-30'))).toBe(true);
  });
  it('keeps different shows apart', () => {
    expect(isLikelyDup(show('Paris Wine Fair', 'Paris', '2027-02-08'), show('Paris Boat Show', 'Paris', '2027-02-08'))).toBe(false);
  });
  it('requires the same city and nearby dates even for an identical name', () => {
    expect(isLikelyDup(show('WasteExpo', 'Las Vegas, NV', '2027-05-03'), show('WASTE EXPO', 'Atlanta, GA', '2027-05-03'))).toBe(false);
    expect(isLikelyDup(show('WasteExpo', 'Las Vegas, NV', '2027-05-03'), show('WASTE EXPO', 'Las Vegas, NV', '2027-09-03'))).toBe(false);
    expect(isLikelyDup(show('WasteExpo', null, '2027-05-03'), show('WASTE EXPO', 'Las Vegas, NV', '2027-05-03'))).toBe(false);
  });
  it('does not trust a very short squashed name on its own', () => {
    // "A+A" and "AA" both squash to "aa"; that alone is not enough.
    expect(isLikelyDup(show('A+A', 'Düsseldorf', '2027-10-19'), show('AA', 'Düsseldorf', '2027-10-19'))).toBe(false);
  });
});

describe('normalizeForMatch', () => {
  it('drops stop words, the city and the year', () => {
    expect(normalizeForMatch('The International Boat Show Paris 2027', 'Paris')).toBe('boat');
  });
});
