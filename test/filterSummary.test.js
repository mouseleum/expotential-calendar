import { describe, it, expect } from 'vitest';
import { filterChips, countriesLabel, dateLabel, monthOffset } from '../src/utils/filterSummary.js';

const EMPTY = {
  countries: new Set(), venues: new Set(), industries: new Set(), audiences: new Set(), sources: new Set(),
  query: '', minAttendees: '', dateFrom: '', dateTo: '', week: '', weekYear: '',
  flaggedOnly: false, scan2leadOnly: false, majorCitiesOnly: false,
};

describe('filterSummary', () => {
  it('has no chips for empty filters', () => {
    expect(filterChips(EMPTY)).toEqual([]);
  });

  it('names a region when the selection matches it exactly', () => {
    expect(countriesLabel(new Set(['Sweden', 'Norway', 'Denmark', 'Finland']))).toBe('Nordics');
    expect(countriesLabel(new Set(['Sweden', 'Norway']))).toBe('Norway, Sweden');
    expect(countriesLabel(new Set(['Sweden', 'Norway', 'Spain']))).toBe('3 countries');
  });

  it('labels month ranges', () => {
    expect(dateLabel('2027-03', '2027-05')).toBe('Mar 2027 – May 2027');
    expect(dateLabel('2027-03', '')).toBe('From Mar 2027');
    expect(dateLabel('', '2027-05')).toBe('Until May 2027');
    expect(dateLabel('2027-03', '2027-03')).toBe('Mar 2027');
  });

  it('every chip patch clears exactly its own filter', () => {
    const filters = {
      ...EMPTY,
      countries: new Set(['Germany']),
      venues: new Set(['Messe München']),
      industries: new Set(['Medical & Pharma']),
      audiences: new Set(['b2b']),
      sources: new Set(['venue:eventseye']),
      query: 'solar',
      minAttendees: '5000',
      dateFrom: '2027-01',
      week: '12',
      weekYear: '2027',
      flaggedOnly: true,
      scan2leadOnly: true,
      majorCitiesOnly: true,
    };
    const chips = filterChips(filters);
    expect(chips.map((c) => c.id)).toEqual([
      'query', 'countries', 'venues', 'dates', 'week', 'industries', 'audiences',
      'minAttendees', 'sources', 'majorCitiesOnly', 'scan2leadOnly', 'flaggedOnly',
    ]);
    let state = filters;
    for (const chip of chips) state = { ...state, ...chip.patch };
    expect(filterChips(state)).toEqual([]);
    expect(chips.find((c) => c.id === 'minAttendees').label).toBe('5,000+ attendees');
    expect(chips.find((c) => c.id === 'sources').label).toBe('EventsEye');
  });

  it('computes month offsets across a year boundary', () => {
    const now = new Date(Date.UTC(2026, 11, 7));
    expect(monthOffset(now, 0)).toBe('2026-12');
    expect(monthOffset(now, 2)).toBe('2027-02');
    expect(monthOffset(now, 11)).toBe('2027-11');
  });
});
