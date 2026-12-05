import { describe, it, expect } from 'vitest';
import { cleanCity, splitRegion, preferredSpelling, normalizePlaces, sameCity } from '../scripts/lib/places.js';

let n = 0;
const show = (city, country, extra = {}) => ({ id: `s${n++}`, name: 'Show', city, country, country_code: null, ...extra });
const many = (count, city, country, extra) => Array.from({ length: count }, () => show(city, country, extra));

describe('cleanCity', () => {
  it('drops values that are not a city', () => {
    expect(cleanCity('Hall B6')).toBe(null);
    expect(cleanCity('Halle 3')).toBe(null);
    expect(cleanCity('Booth 12')).toBe(null);
  });
  it('keeps real cities that merely look similar', () => {
    expect(cleanCity('Halle (Saale)')).toBe('Halle (Saale)');
    expect(cleanCity('Standish')).toBe('Standish');
  });
  it('strips a leading postcode and a dangling ", the"', () => {
    expect(cleanCity('1078 GZ Amsterdam')).toBe('Amsterdam');
    expect(cleanCity('27412 Tarmstedt')).toBe('Tarmstedt');
    expect(cleanCity('Amsterdam, the')).toBe('Amsterdam');
  });
  it('reduces the Hong Kong variants to one name', () => {
    expect(cleanCity('HKSAR,Hong Kong, S.A.R.')).toBe('Hong Kong');
    expect(cleanCity('Hongkong,Hong Kong, S.A.R.')).toBe('Hong Kong');
    expect(cleanCity('Hong Kong,Hong Kong, S.A.R.')).toBe('Hong Kong');
    expect(cleanCity('Hong Kong')).toBe('Hong Kong');
  });
  it('leaves ordinary values alone', () => {
    expect(cleanCity('Las Vegas, NV')).toBe('Las Vegas, NV');
    expect(cleanCity('São Paulo')).toBe('São Paulo');
    expect(cleanCity(null)).toBe(null);
  });
});

describe('splitRegion', () => {
  it('recognises US states and Canadian provinces only', () => {
    expect(splitRegion('Las Vegas, NV')).toEqual({ base: 'Las Vegas', region: 'NV' });
    expect(splitRegion('London, ON')).toEqual({ base: 'London', region: 'ON' });
    expect(splitRegion('Port Charlotte, Fl').region).toBe('FL');
    expect(splitRegion('Rosemont, IIL').region).toBe(null);
    expect(splitRegion('Frankfurt, DE').base).toBe('Frankfurt');
    expect(splitRegion('Paris').region).toBe(null);
  });
});

describe('preferredSpelling', () => {
  it('prefers the accented spelling even when it is rarer', () => {
    expect(preferredSpelling({ 'Sao Paulo': 56, 'São Paulo': 21 })).toBe('São Paulo');
    expect(preferredSpelling({ Malmo: 9, 'Malmö': 30 })).toBe('Malmö');
  });
  it('otherwise takes the most common', () => {
    expect(preferredSpelling({ HANOI: 1, Hanoi: 12 })).toBe('Hanoi');
  });
});

describe('sameCity', () => {
  it('matches with and without a state suffix, but not across states', () => {
    expect(sameCity('Las Vegas', 'Las Vegas, NV')).toBe(true);
    expect(sameCity('Malmo', 'Malmö')).toBe(true);
    expect(sameCity('Franklin, IN', 'Franklin, TN')).toBe(false);
    expect(sameCity('Paris', 'Lyon')).toBe(false);
    expect(sameCity(null, 'Paris')).toBe(false);
  });
});

describe('normalizePlaces', () => {
  it('unifies spellings within a country', () => {
    const shows = [...many(3, 'Malmo', 'Sweden'), ...many(5, 'Malmö', 'Sweden')];
    normalizePlaces(shows);
    expect(new Set(shows.map((s) => s.city))).toEqual(new Set(['Malmö']));
  });

  it('applies listed aliases', () => {
    const shows = [...many(2, 'Firenze', 'Italy'), ...many(4, 'Florence', 'Italy')];
    normalizePlaces(shows, { Firenze: 'Florence' });
    expect(new Set(shows.map((s) => s.city))).toEqual(new Set(['Florence']));
  });

  it('gives a US city one form when one state clearly dominates', () => {
    const shows = [...many(20, 'Las Vegas, NV', 'United States'), ...many(3, 'Las Vegas', 'United States'), show('Las Vegas, ON', 'United States')];
    normalizePlaces(shows);
    expect(new Set(shows.map((s) => s.city))).toEqual(new Set(['Las Vegas, NV']));
  });

  it('keeps same-named cities in different states apart', () => {
    const shows = [...many(6, 'Franklin, TN', 'United States'), ...many(5, 'Franklin, IN', 'United States'), show('Franklin', 'United States')];
    normalizePlaces(shows);
    expect(shows.filter((s) => s.city === 'Franklin, TN')).toHaveLength(6);
    expect(shows.filter((s) => s.city === 'Franklin, IN')).toHaveLength(5);
    expect(shows.at(-1).city).toBe('Franklin'); // no clear state to adopt
  });

  it('moves a show filed under the wrong country to the city\'s own', () => {
    const shows = [...many(12, 'Helsinki', 'Finland', { country_code: 'FI' }), show('Helsinki', 'United States', { country_code: 'US' })];
    const fixes = normalizePlaces(shows);
    expect(shows.at(-1)).toMatchObject({ country: 'Finland', country_code: 'FI' });
    expect(fixes.country).toHaveLength(1);
    expect(fixes.country[0]).toMatchObject({ from: 'United States', to: 'Finland' });
  });

  it('does not move a city whose state agrees with its country', () => {
    // London, Ontario is real, however many shows London (UK) has.
    const shows = [...many(40, 'London', 'United Kingdom'), show('London, ON', 'Canada')];
    normalizePlaces(shows);
    expect(shows.at(-1)).toMatchObject({ city: 'London, ON', country: 'Canada' });
  });

  it('trusts the state when the same "City, ST" is on record in its own country', () => {
    const shows = [...many(2, 'Albuquerque, NM', 'United States'), show('Albuquerque, NM', 'Canada')];
    normalizePlaces(shows);
    expect(shows.at(-1)).toMatchObject({ city: 'Albuquerque, NM', country: 'United States' });
  });

  it('leaves a lone mismatch alone when there is no evidence either way', () => {
    const shows = [show('Springfield, IL', 'Canada')];
    normalizePlaces(shows);
    expect(shows[0]).toMatchObject({ city: 'Springfield, IL', country: 'Canada' });
  });

  it('cleans debris and renames Korea', () => {
    const shows = [show('Hall B6', 'Germany'), show('Seoul', 'Korea')];
    const fixes = normalizePlaces(shows);
    expect(shows[0].city).toBe(null);
    expect(shows[1].country).toBe('South Korea');
    expect(fixes.debris).toHaveLength(1);
  });

  it('never touches ids and changes nothing on a second pass', () => {
    const shows = [...many(3, 'Malmo', 'Sweden'), ...many(5, 'Malmö', 'Sweden'), ...many(9, 'Helsinki', 'Finland'), show('Helsinki', 'United States')];
    const ids = shows.map((s) => s.id);
    normalizePlaces(shows);
    expect(shows.map((s) => s.id)).toEqual(ids);
    const again = normalizePlaces(shows);
    expect(again.debris.length + again.country.length + again.spelling + again.region).toBe(0);
  });
});
