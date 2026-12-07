import { describe, it, expect } from 'vitest';
import { seriesKey, otherEditions, overlapping } from '../src/utils/related.js';

const shows = [
  { id: 'a27', name: 'Vitafoods Europe 2027', country: 'Spain', start_date: '2027-05-04', end_date: '2027-05-06' },
  { id: 'a28', name: 'Vitafoods Europe', country: 'Spain', start_date: '2028-05-09', end_date: '2028-05-11' },
  { id: 'b', name: 'Vitafoods Europe', country: 'Thailand', start_date: '2027-09-01', end_date: '2027-09-03' },
  { id: 'c', name: 'Other Expo', country: 'Spain', start_date: '2027-05-06', end_date: '2027-05-08' },
  { id: 'd', name: 'Far Expo', country: 'Japan', start_date: '2027-05-05', end_date: '2027-05-05' },
  { id: 'e', name: 'Later Expo', country: 'Spain', start_date: '2027-05-07', end_date: '2027-05-09' },
];

describe('related', () => {
  it('ignores years and ordinals in the series key', () => {
    expect(seriesKey('Vitafoods Europe 2027')).toBe('vitafoods europe');
    expect(seriesKey('25th Expo Düsseldorf')).toBe('expo dusseldorf');
  });

  it('finds other editions in the same country only', () => {
    expect(otherEditions(shows[0], shows).map((s) => s.id)).toEqual(['a28']);
  });

  it('finds overlapping shows, same country first, touching days included', () => {
    expect(overlapping(shows[0], shows).map((s) => s.id)).toEqual(['c', 'd']);
  });
});
