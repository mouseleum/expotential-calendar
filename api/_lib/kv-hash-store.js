// Shared per-id Redis HASH store for the KV-backed API endpoints.
// (Vercel skips underscore-prefixed paths in /api, so this is not an endpoint.)
//
// Each endpoint stores its records as one HASH (field=id → value=JSON);
// per-field HSET/HDEL is atomic, so concurrent writes don't race like a
// read-array-modify-write round-trip would.
//
// Legacy migration: a store can name an older single-key value that gets
// migrated into the hash on the first read per serverless instance. The
// module-level flag spares warm instances the extra KV round-trip; cold
// starts re-check, which is harmless (migration is idempotent).

import { kv } from '@vercel/kv';

export function getQueryId(req) {
  return req.query?.id || new URL(req.url, 'http://x').searchParams.get('id');
}

// `aliases` ({ [oldShowId]: currentShowId }, from data/id-aliases.json) is for
// stores keyed by calendar show id. A show that moves to another month gets a
// new id; on read, a record still stored under the old id is moved to the
// current one, so flags, industry edits and list jobs follow the show. If the
// current id already has a record, that one wins and the old one is dropped.
// The move is idempotent, so two instances doing it at once is harmless.
export function createHashStore({ hashKey, legacyKey, legacyToFields, aliases }) {
  let legacyMigrated = !legacyKey;

  async function followAliases(all) {
    if (!aliases) return all;
    for (const from of Object.keys(all)) {
      const to = aliases[from];
      if (!to || to === from) continue;
      if (!(to in all)) {
        await kv.hset(hashKey, { [to]: all[from] });
        all[to] = all[from];
      }
      await kv.hdel(hashKey, from);
      delete all[from];
    }
    return all;
  }

  async function migrateLegacyIfPresent() {
    if (legacyMigrated) return;
    const legacy = await kv.get(legacyKey);
    if (legacy != null) {
      const fields = legacyToFields(legacy) || {};
      if (Object.keys(fields).length > 0) await kv.hset(hashKey, fields);
      await kv.del(legacyKey);
    }
    legacyMigrated = true;
  }

  // Every operation migrates first — otherwise a write that lands on a cold
  // instance before any read could later be clobbered when the migration
  // hsets the legacy values over the hash.
  return {
    async all() {
      await migrateLegacyIfPresent();
      return followAliases((await kv.hgetall(hashKey)) || {});
    },
    async set(id, value) {
      await migrateLegacyIfPresent();
      return kv.hset(hashKey, { [id]: value });
    },
    async remove(id) {
      await migrateLegacyIfPresent();
      return kv.hdel(hashKey, id);
    },
    async count() {
      await migrateLegacyIfPresent();
      return kv.hlen(hashKey);
    },
  };
}
