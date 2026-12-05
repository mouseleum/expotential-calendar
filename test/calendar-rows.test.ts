import { describe, it, expect } from 'vitest';
import {
  normalizeName, cleanName, isRealDate, countryCodeFor, parseSources, dateStatusFor, frequencyFor, organiserFor,
  baseSeriesKey, assignSeriesKeys, toCalendarRow,
} from '../scripts/lib/calendar-rows.ts';
import { prepareImport, planKeyMoves } from '../scripts/lib/calendar-sync.ts';
import { ShowSchema, type Show } from '../src/types/show.ts';

const show = (over: Partial<Show>): Show => ShowSchema.parse({
  id: 'x', name: 'Test Expo', start_date: '2027-04-01', end_date: '2027-04-03',
  city: 'Stockholm', country: 'Sweden', country_code: 'SE', venue: null, industry: [],
  attendees: null, exhibitors: null, website: null, source: 'tradeshow_calendar',
  source_url: '', notes: '', ...over,
});

describe('normalizeName', () => {
  // Must stay identical to calendar_normalize_name() in exporepoapi migration 0015.
  it('lowercases, folds accents and drops everything but a-z0-9', () => {
    expect(normalizeName('CPHI Frankfurt 2027')).toBe('cphifrankfurt2027');
    expect(normalizeName('Elmia Subcontractor — Jönköping')).toBe('elmiasubcontractorjonkoping');
    expect(normalizeName('Elmässan')).toBe(normalizeName('Elmassan'));
    expect(normalizeName('Smør & Brød Straße')).toBe('smorbrodstrasse');
  });
});

describe('cleanName', () => {
  it('decodes HTML entities and drops zero-width characters', () => {
    expect(cleanName('CLOUD &amp; CYBER &#8203;&#8203;SECURITY EXPO')).toBe('CLOUD & CYBER SECURITY EXPO');
    expect(cleanName('  Salon&#x20;du  Livre\u200B ')).toBe('Salon du Livre');
    expect(cleanName('Plain Name 2027')).toBe('Plain Name 2027');
  });
});

describe('prepareImport', () => {
  const base = {
    id: 'a', name: 'Good Expo', start_date: '2027-04-01', end_date: '2027-04-03', city: 'Oslo', country: 'Norway',
    country_code: 'NO', venue: null, industry: [], attendees: null, exhibitors: null, website: null,
    source: 'tradeshow_calendar', source_url: '', notes: '',
  };
  const file = (shows: unknown[]) => ({ generated_at: 'x', count: shows.length, countries: 1, shows });

  it('skips and logs bad rows instead of failing the import', () => {
    const prep = prepareImport(file([
      base,
      { ...base, id: 'b', name: '展览会' },                              // no a-z0-9 → no series_key
      { ...base, id: 'c', name: 'Backwards', end_date: '2027-03-01' },  // ends before it starts
      { ...base, id: 'd', name: 'Feb 30', start_date: '2027-02-30', end_date: '2027-02-30' },
      { ...base, id: 'e', name: 'No notes', notes: undefined },         // schema mismatch
      'not an object',
    ]));
    expect(prep.rows.map((r) => r.calendar_slug)).toEqual(['a']);
    expect(prep.byReason).toEqual({ no_key: 1, bad_dates: 2, invalid_row: 2 });
    expect(prep.skipped).toBe(5);
  });

  it('cleans names before building keys', () => {
    const prep = prepareImport(file([{ ...base, name: 'CLOUD &amp; CYBER &#8203;SECURITY EXPO' }]));
    expect(prep.rows[0]).toMatchObject({ name: 'CLOUD & CYBER SECURITY EXPO', series_key: 'cloud-and-cyber-security-expo', name_normalized: 'cloudcybersecurityexpo' });
  });

  it('stops when a large share of the file is invalid', () => {
    const bad = Array.from({ length: 30 }, (_, i) => ({ ...base, id: `x${i}`, notes: 5 }));
    expect(() => prepareImport(file([base, ...bad]))).toThrow(/changed shape/);
  });

  it('knows a real date from an impossible one', () => {
    expect(isRealDate('2028-02-29')).toBe(true);
    expect(isRealDate('2027-02-29')).toBe(false);
  });
});

describe('planKeyMoves', () => {
  const row = (calendar_slug: string, series_key: string, edition_year = 2027) => ({ calendar_slug, series_key, edition_year });
  const ex = (id: string, calendar_slug: string | null, series_key: string, edition_year = 2027) => ({ id, calendar_slug, series_key, edition_year });

  it('renames a row in place when its series gets a suffix', () => {
    const m = planKeyMoves([ex('1', 'formex-jan', 'formex')], [row('formex-jan', 'formex-stockholm-h1'), row('formex-aug', 'formex-stockholm-h2')]);
    expect(m.rename).toEqual([{ id: '1', from: 'formex|2027', series_key: 'formex-stockholm-h1', edition_year: 2027 }]);
    expect(m.release).toEqual([]);
    expect(m.keysAfter.has('formex|2027')).toBe(false);
  });

  it('orders chained renames so each target is free', () => {
    const m = planKeyMoves([ex('1', 's1', 'a'), ex('2', 's2', 'b')], [row('s1', 'b'), row('s2', 'c')]);
    expect(m.rename.map((r) => r.id)).toEqual(['2', '1']);
    expect(m.release).toEqual([]);
  });

  it('releases slugs when two rows swap keys', () => {
    const m = planKeyMoves([ex('1', 's1', 'a'), ex('2', 's2', 'b')], [row('s1', 'b'), row('s2', 'a')]);
    expect(m.rename).toEqual([]);
    expect(m.release.sort()).toEqual(['1', '2']);
  });

  it('leaves unchanged rows alone', () => {
    const m = planKeyMoves([ex('1', 's1', 'a'), ex('2', null, 'b')], [row('s1', 'a')]);
    expect(m.rename).toEqual([]);
    expect(m.release).toEqual([]);
  });
});

describe('countryCodeFor', () => {
  it('maps English names, including the aliases Intl misses', () => {
    expect(countryCodeFor('Germany')).toBe('DE');
    expect(countryCodeFor('United Kingdom')).toBe('GB');
    expect(countryCodeFor('France')).toBe('FR');
    expect(countryCodeFor('Turkey')).toBe('TR');
    expect(countryCodeFor('Czech Republic')).toBe('CZ');
    expect(countryCodeFor(null)).toBeNull();
    expect(countryCodeFor('Atlantis')).toBeNull();
  });
});

describe('source-derived fields', () => {
  it('splits sources and classifies date_status', () => {
    const s = parseSources('tradeshow_calendar+venue:eventseye');
    expect(s).toEqual(['tradeshow_calendar', 'venue:eventseye']);
    expect(dateStatusFor(s)).toBe('listing_only');
    expect(dateStatusFor(['venue:eventseye', 'venue:stockholmsmassan'])).toBe('confirmed');
    expect(dateStatusFor(['venue:informa'])).toBe('confirmed');
  });
  it('parses frequency and organiser from notes', () => {
    expect(frequencyFor('frequency: once a year')).toBe('annual');
    expect(frequencyFor('frequency: every 2 years')).toBe('biennial');
    expect(frequencyFor('frequency: every 3 years')).toBe('triennial');
    expect(frequencyFor('frequency: twice a year')).toBe('irregular');
    expect(frequencyFor('Informa Markets')).toBe('unknown');
    expect(organiserFor('Informa Markets', ['venue:informa'])).toBe('Informa Markets');
    expect(organiserFor('', ['venue:rx-events'])).toBe('RX');
    expect(organiserFor('', ['tradeshow_calendar'])).toBeNull();
  });
});

describe('assignSeriesKeys', () => {
  it('strips the year from the series key and takes edition_year from start_date', () => {
    expect(baseSeriesKey('ISE 2027')).toBe('ise');
    const { keyed, log } = assignSeriesKeys([show({ id: 'a', name: 'ISE 2027', start_date: '2027-02-09' })]);
    expect(keyed[0]).toMatchObject({ series_key: 'ise', edition_year: 2027 });
    expect(log).toEqual([]);
  });

  it('drops near-same-date duplicates and keeps the richer row', () => {
    const { keyed, log } = assignSeriesKeys([
      show({ id: 'thin', name: 'ISC East', city: 'New York City', start_date: '2026-11-03' }),
      show({ id: 'rich', name: 'ISC East', city: 'New York, NY', start_date: '2026-11-03', source: 'venue:eventseye+venue:rx-events' }),
    ]);
    expect(keyed.map((k) => k.show.id)).toEqual(['rich']);
    expect(log.map((l) => [l.reason, l.calendar_slug])).toEqual([['duplicate', 'thin']]);
  });

  it('suffixes the city for every year of a multi-city series', () => {
    const { keyed } = assignSeriesKeys([
      show({ id: 'sh27', name: 'S-Factory Expo', city: 'Shanghai', start_date: '2027-06-02' }),
      show({ id: 'sz27', name: 'S-Factory Expo', city: 'Shenzhen', start_date: '2027-10-27' }),
      show({ id: 'sh28', name: 'S-Factory Expo', city: 'Shanghai', start_date: '2028-06-01' }),
    ]);
    expect(keyed.map((k) => `${k.series_key}/${k.edition_year}`).sort()).toEqual([
      's-factory-expo-shanghai/2027', 's-factory-expo-shanghai/2028', 's-factory-expo-shenzhen/2027',
    ]);
  });

  it('splits twice-a-year same-city editions into h1/h2', () => {
    const { keyed, log } = assignSeriesKeys([
      show({ id: 'jan', name: 'Formex', start_date: '2027-01-19' }),
      show({ id: 'aug', name: 'Formex', start_date: '2027-08-24' }),
    ]);
    expect(keyed.map((k) => k.series_key).sort()).toEqual(['formex-stockholm-h1', 'formex-stockholm-h2']);
    expect(log.some((l) => l.reason === 'half_year_suffixed')).toBe(true);
  });

  it('skips and logs editions it cannot tell apart', () => {
    const { keyed, log } = assignSeriesKeys([
      show({ id: 'a', name: 'Market Days', start_date: '2027-02-08' }),
      show({ id: 'b', name: 'Market Days', start_date: '2027-06-28' }),
    ]);
    expect(keyed).toEqual([]);
    expect(log.filter((l) => l.reason === 'ambiguous')).toHaveLength(2);
  });

  it('keys are unique per (series_key, edition_year)', () => {
    const shows = ['Expo A', 'Expo A', 'Expo B'].map((name, i) =>
      show({ id: `s${i}`, name, city: ['Oslo', 'Bergen', 'Oslo'][i], start_date: `2027-0${i + 3}-01` }));
    const { keyed } = assignSeriesKeys(shows);
    const keys = keyed.map((k) => `${k.series_key}|${k.edition_year}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('toCalendarRow', () => {
  it('maps fields and fills a missing country_code', () => {
    const row = toCalendarRow({
      series_key: 'cphi-frankfurt', edition_year: 2027,
      show: show({
        id: 'cphi', name: 'CPHI Frankfurt', country: 'Germany', country_code: null, city: 'Frankfurt',
        industry: ['Medical & Pharma', 'Medical & Pharma'], exhibitors: 2500.4, notes: 'Informa Markets',
        source: 'venue:informa+tradeshow_calendar', source_url: 'https://www.cphi.com/europe/',
      }),
    });
    expect(row).toMatchObject({
      calendar_slug: 'cphi', name_normalized: 'cphifrankfurt', country_code: 'DE', country_name: 'Germany',
      industries: ['Medical & Pharma'], exhibitors_estimate: 2500, organiser: 'Informa Markets',
      date_status: 'confirmed', frequency: 'unknown', sources: ['venue:informa', 'tradeshow_calendar'],
      source_urls: { 'venue:informa': 'https://www.cphi.com/europe/' },
    });
  });
});
