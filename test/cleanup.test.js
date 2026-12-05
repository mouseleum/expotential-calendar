import { describe, it, expect } from 'vitest';
import { cleanName, cleanWebsite, endedBefore, isoDaysAgo } from '../scripts/lib/cleanup.js';

describe('cleanName', () => {
  it('removes zero-width entities a scrape left behind', () => {
    expect(cleanName('LUXURY BRIDAL EXPO &#8203;DOUBLETREE OAK BROOK')).toBe('LUXURY BRIDAL EXPO DOUBLETREE OAK BROOK');
    expect(cleanName('CLOUD & CYBER &#8203;&#8203;SECURITY EXPO')).toBe('CLOUD & CYBER SECURITY EXPO');
  });
  it('decodes ordinary entities and collapses whitespace', () => {
    expect(cleanName('Wine &amp; Food&nbsp;Fair ')).toBe('Wine & Food Fair');
    expect(cleanName('Salon de l&#39;Habitat')).toBe("Salon de l'Habitat");
    expect(cleanName('Caf&#xE9; Show')).toBe('Café Show');
  });
  it('removes raw invisible characters', () => {
    expect(cleanName('Euro\u200BBLECH\uFEFF')).toBe('EuroBLECH');
  });
  it('leaves clean names and empty values alone', () => {
    expect(cleanName('R&D Days 2027')).toBe('R&D Days 2027');
    expect(cleanName(null)).toBe(null);
    expect(cleanName('&#99999999999;x')).toBe('x');
  });
});

describe('cleanWebsite', () => {
  it('adds the scheme to protocol-relative and bare addresses', () => {
    expect(cleanWebsite('//www.medicall.in/')).toBe('https://www.medicall.in/');
    expect(cleanWebsite('indonesia.rxhuabo.com.cn')).toBe('https://indonesia.rxhuabo.com.cn');
  });
  it('keeps ordinary addresses exactly as they are', () => {
    expect(cleanWebsite('http://www.example.com/fair?id=1')).toBe('http://www.example.com/fair?id=1');
    expect(cleanWebsite(' https://example.com ')).toBe('https://example.com');
  });
  it('repairs whitespace after the scheme', () => {
    expect(cleanWebsite('http://\twww.thestitchfestival.co.uk')).toBe('http://www.thestitchfestival.co.uk');
  });
  it('drops values that are not a web address', () => {
    expect(cleanWebsite('http://Polymer Engineering for Energy')).toBe(null);
    expect(cleanWebsite('mailto:info@example.com')).toBe(null);
    expect(cleanWebsite('TBA')).toBe(null);
    expect(cleanWebsite('')).toBe(null);
    expect(cleanWebsite(null)).toBe(null);
  });
  it('drops links to a listing site rather than the show itself', () => {
    expect(cleanWebsite('https://www.expoexhibitionstands.com/exhibition-stand-rental-wine-professional/')).toBe(null);
  });
});

describe('endedBefore', () => {
  it('judges by end date, falling back to start date', () => {
    expect(endedBefore({ start_date: '2026-10-01', end_date: '2026-11-10' }, '2026-11-05')).toBe(false);
    expect(endedBefore({ start_date: '2026-10-01', end_date: '2026-10-03' }, '2026-11-05')).toBe(true);
    expect(endedBefore({ start_date: '2026-10-01' }, '2026-11-05')).toBe(true);
  });
  it('ignores an end date that is earlier than the start', () => {
    expect(endedBefore({ start_date: '2027-01-12', end_date: '2025-01-13' }, '2026-11-05')).toBe(false);
  });
  it('keeps a show that ends on the cutoff day, and one with no dates', () => {
    expect(endedBefore({ start_date: '2026-11-03', end_date: '2026-11-05' }, '2026-11-05')).toBe(false);
    expect(endedBefore({}, '2026-11-05')).toBe(false);
  });
});

describe('isoDaysAgo', () => {
  it('counts back in whole UTC days', () => {
    expect(isoDaysAgo(30, new Date('2026-12-05T12:00:00Z'))).toBe('2026-11-05');
    expect(isoDaysAgo(0, new Date('2026-12-05T23:59:00Z'))).toBe('2026-12-05');
  });
});
