import { describe, it, expect } from 'vitest';
import { diffShows, MAX_MOVE_DAYS } from '../scripts/lib/diff.js';

function show(id, start, end, name = 'Show') {
  return { id, name, city: 'Berlin', country: 'Germany', start_date: start, end_date: end };
}

// All fixtures are in 2026-05 or later; with this "today" they are upcoming.
const TODAY = '2026-04-01';
const opts = { today: TODAY };

describe('diffShows', () => {
  it('reports added shows and shows dropped while still upcoming', () => {
    const prev = [show('a-berlin-2026-05', '2026-05-01', '2026-05-02')];
    const next = [show('b-berlin-2026-06', '2026-06-01', '2026-06-02')];
    const d = diffShows(prev, next, opts);
    expect(d.added.map((s) => s.id)).toEqual(['b-berlin-2026-06']);
    expect(d.removed.map((s) => s.id)).toEqual(['a-berlin-2026-05']);
    expect(d.changed).toHaveLength(0);
    expect(d.counts).toEqual({ added: 1, removed: 1, changed: 0, ended: 0, merged: 0 });
  });

  it('reports same-id date changes directly', () => {
    const prev = [show('a-berlin-2026-05', '2026-05-01', '2026-05-02')];
    const next = [show('a-berlin-2026-05', '2026-05-03', '2026-05-04')];
    const d = diffShows(prev, next, opts);
    expect(d.added).toHaveLength(0);
    expect(d.removed).toHaveLength(0);
    expect(d.changed[0]).toMatchObject({
      id: 'a-berlin-2026-05',
      from: { start: '2026-05-01', end: '2026-05-02' },
      to: { start: '2026-05-03', end: '2026-05-04' },
    });
  });

  it('pairs a cross-month move of an upcoming show as a date change, not add+remove', () => {
    const prev = [show('intersolar-munich-2026-05', '2026-05-07', '2026-05-09')];
    const next = [show('intersolar-munich-2026-06', '2026-06-23', '2026-06-25')];
    const d = diffShows(prev, next, opts);
    expect(d.added).toHaveLength(0);
    expect(d.removed).toHaveLength(0);
    expect(d.changed[0]).toMatchObject({
      id: 'intersolar-munich-2026-06',
      from: { start: '2026-05-07', end: '2026-05-09' },
      to: { start: '2026-06-23', end: '2026-06-25' },
    });
  });

  it('counts a show that is simply over as ended, not as removed', () => {
    const prev = [show('a-berlin-2026-05', '2026-05-01', '2026-05-02')];
    const d = diffShows(prev, [], { today: '2026-05-10' });
    expect(d.removed).toHaveLength(0);
    expect(d.counts).toEqual({ added: 0, removed: 0, changed: 0, ended: 1, merged: 0 });
  });

  it('counts a show that vanishes while under way as ended', () => {
    const prev = [show('a-berlin-2026-05', '2026-05-01', '2026-05-09')];
    const d = diffShows(prev, [], { today: '2026-05-03' });
    expect(d.removed).toHaveLength(0);
    expect(d.counts.ended).toBe(1);
  });

  it('does not treat next year\'s edition as a date change of one that already took place', () => {
    // The 2026 edition is over and drops out; the 2027 edition appears.
    const prev = [show('devlearn-vegas-2026-11', '2026-11-04', '2026-11-06')];
    const next = [show('devlearn-vegas-2027-10', '2027-10-06', '2027-10-08')];
    const d = diffShows(prev, next, { today: '2026-11-09' });
    expect(d.changed).toHaveLength(0);
    expect(d.added.map((s) => s.id)).toEqual(['devlearn-vegas-2027-10']);
    expect(d.counts.ended).toBe(1);
  });

  it('does not pair editions further apart than MAX_MOVE_DAYS', () => {
    // Both upcoming, but a year apart: the source swapped which edition it lists.
    const prev = [show('africarail-joburg-2028-06', '2028-06-27', '2028-06-28')];
    const next = [show('africarail-joburg-2027-07', '2027-07-06', '2027-07-07')];
    const d = diffShows(prev, next, opts);
    expect(d.changed).toHaveLength(0);
    expect(d.added).toHaveLength(1);
    expect(d.removed).toHaveLength(1);
    expect(MAX_MOVE_DAYS).toBeLessThan(180); // twice-a-year series must not pair with each other
  });

  it('pairs with the closest dropped edition when a series has several', () => {
    const prev = [
      show('fair-berlin-2026-05', '2026-05-10', '2026-05-12'),
      show('fair-berlin-2026-09', '2026-09-10', '2026-09-12'),
    ];
    const next = [show('fair-berlin-2026-10', '2026-10-01', '2026-10-03')];
    const d = diffShows(prev, next, opts);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0].from.start).toBe('2026-09-10');
    expect(d.removed.map((s) => s.id)).toEqual(['fair-berlin-2026-05']);
  });

  it('does not report a show as new when it is first listed after it is over', () => {
    const next = [
      show('late-berlin-2026-05', '2026-05-01', '2026-05-02'),
      show('running-berlin-2026-05', '2026-05-20', '2026-06-20'),
    ];
    const d = diffShows([], next, { today: '2026-06-01' });
    expect(d.added.map((s) => s.id)).toEqual(['running-berlin-2026-05']);
  });

  it('reports a show folded into a duplicate as merged, not dropped, and gives the pair', () => {
    const prev = [show('woc-las-vegas-2027-01', '2027-01-19'), show('world-of-concrete-las-vegas-nv-2027-01', '2027-01-19')];
    const next = [show('world-of-concrete-las-vegas-nv-2027-01', '2027-01-19')];
    const d = diffShows(prev, next, { today: TODAY, mergedInto: new Map([['woc-las-vegas-2027-01', 'world-of-concrete-las-vegas-nv-2027-01']]) });
    expect(d.removed).toHaveLength(0);
    expect(d.merged).toEqual([{ previous_id: 'woc-las-vegas-2027-01', id: 'world-of-concrete-las-vegas-nv-2027-01' }]);
    expect(d.counts.merged).toBe(1);
  });

  it('returns empty diff for identical datasets', () => {
    const shows = [show('a-berlin-2026-05', '2026-05-01', '2026-05-02')];
    const d = diffShows(shows, shows, opts);
    expect(d.counts).toEqual({ added: 0, removed: 0, changed: 0, ended: 0, merged: 0 });
  });

  it('caps each list but keeps true counts', () => {
    const next = Array.from({ length: 250 }, (_, i) => show(`n${i}-city-2026-05`, '2026-05-01', '2026-05-01'));
    const d = diffShows([], next, { cap: 200, today: TODAY });
    expect(d.added).toHaveLength(200);
    expect(d.counts.added).toBe(250);
  });
});
