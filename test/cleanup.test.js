import { describe, it, expect } from 'vitest';
import { cleanName, cleanWebsite } from '../scripts/lib/cleanup.js';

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
