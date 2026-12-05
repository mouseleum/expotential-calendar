import { describe, it, expect, vi, beforeEach } from 'vitest';
import { updateAliases, carryOver } from '../scripts/lib/id-aliases.js';
import { diffShows } from '../scripts/lib/diff.js';

const moved = (previous_id, id) => ({ previous_id, id });

describe('updateAliases', () => {
  it('records a move from the old id to the new one', () => {
    const a = updateAliases({}, [moved('fair-berlin-2027-05', 'fair-berlin-2027-06')], new Set(['fair-berlin-2027-06']));
    expect(a).toEqual({ 'fair-berlin-2027-05': 'fair-berlin-2027-06' });
  });

  it('ignores date changes that kept the same id', () => {
    expect(updateAliases({}, [{ id: 'a-2027-05' }], new Set(['a-2027-05']))).toEqual({});
  });

  it('keeps chains flat when a show moves twice', () => {
    const first = updateAliases({}, [moved('f-2027-05', 'f-2027-06')], new Set(['f-2027-06']));
    const second = updateAliases(first, [moved('f-2027-06', 'f-2027-09')], new Set(['f-2027-09']));
    expect(second).toEqual({ 'f-2027-05': 'f-2027-09', 'f-2027-06': 'f-2027-09' });
  });

  it('drops an alias once its target is gone', () => {
    const a = updateAliases({ 'f-2027-05': 'f-2027-06' }, [], new Set(['other-2027-01']));
    expect(a).toEqual({});
  });

  it('never redirects an id that is in use again', () => {
    // The show moved 05 → 06 and then back to 05.
    const a = updateAliases({ 'f-2027-05': 'f-2027-06' }, [moved('f-2027-06', 'f-2027-05')], new Set(['f-2027-05']));
    expect(a).toEqual({ 'f-2027-06': 'f-2027-05' });
  });

  it('takes its input straight from diffShows', () => {
    const show = (id, start) => ({ id, name: 'Fair', city: 'Berlin', country: 'Germany', start_date: start, end_date: start });
    const prev = [show('fair-berlin-2027-05', '2027-05-20')];
    const next = [show('fair-berlin-2027-06', '2027-06-03')];
    const { changed } = diffShows(prev, next, { today: '2026-12-05' });
    expect(changed[0].previous_id).toBe('fair-berlin-2027-05');
    expect(updateAliases({}, changed, new Set(next.map((s) => s.id)))).toEqual({ 'fair-berlin-2027-05': 'fair-berlin-2027-06' });
  });

  it('diffShows leaves previous_id off when the id did not change', () => {
    const show = (start) => ({ id: 'fair-berlin-2027-05', name: 'Fair', city: 'Berlin', country: 'Germany', start_date: start, end_date: start });
    const { changed } = diffShows([show('2027-05-20')], [show('2027-05-27')], { today: '2026-12-05' });
    expect(changed).toHaveLength(1);
    expect('previous_id' in changed[0]).toBe(false);
  });
});

describe('carryOver', () => {
  it('moves a cached value to the current id and drops the old key', () => {
    const cache = { old: 'b2b', other: 'b2c' };
    expect(carryOver(cache, { old: 'new' })).toBe(1);
    expect(cache).toEqual({ new: 'b2b', other: 'b2c' });
  });
  it('does not overwrite a value the current id already has', () => {
    const cache = { old: 'b2b', new: 'mixed' };
    expect(carryOver(cache, { old: 'new' })).toBe(0);
    expect(cache).toEqual({ new: 'mixed' });
  });
});

// The store's alias following, against an in-memory stand-in for Vercel KV.
const hashes = new Map();
vi.mock('@vercel/kv', () => ({
  kv: {
    hgetall: async (key) => ({ ...(hashes.get(key) || {}) }),
    hset: async (key, fields) => { hashes.set(key, { ...(hashes.get(key) || {}), ...fields }); },
    hdel: async (key, field) => { const h = { ...(hashes.get(key) || {}) }; delete h[field]; hashes.set(key, h); },
    hlen: async (key) => Object.keys(hashes.get(key) || {}).length,
    get: async () => null,
    del: async () => {},
  },
}));

describe('createHashStore alias following', () => {
  beforeEach(() => hashes.clear());

  it('moves a record stored under an old show id to the current id, in KV too', async () => {
    const { createHashStore } = await import('../api/_lib/kv-hash-store.js');
    hashes.set('flags', { 'fair-berlin-2027-05': { state: 'attending', by: 'Mikael' }, 'other-2027-01': { state: 'skip' } });
    const store = createHashStore({ hashKey: 'flags', aliases: { 'fair-berlin-2027-05': 'fair-berlin-2027-06' } });
    const all = await store.all();
    expect(all).toEqual({ 'fair-berlin-2027-06': { state: 'attending', by: 'Mikael' }, 'other-2027-01': { state: 'skip' } });
    expect(hashes.get('flags')).toEqual(all);
    expect(await store.all()).toEqual(all); // second read: nothing left to move
  });

  it('keeps the record already on the current id and drops the old one', async () => {
    const { createHashStore } = await import('../api/_lib/kv-hash-store.js');
    hashes.set('flags', { old: { state: 'skip' }, cur: { state: 'attending' } });
    const store = createHashStore({ hashKey: 'flags', aliases: { old: 'cur' } });
    expect(await store.all()).toEqual({ cur: { state: 'attending' } });
    expect(hashes.get('flags')).toEqual({ cur: { state: 'attending' } });
  });

  it('leaves stores without aliases untouched', async () => {
    const { createHashStore } = await import('../api/_lib/kv-hash-store.js');
    hashes.set('presets', { a: 1 });
    expect(await createHashStore({ hashKey: 'presets' }).all()).toEqual({ a: 1 });
  });
});
