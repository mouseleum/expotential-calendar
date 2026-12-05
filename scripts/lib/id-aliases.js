// Show ids embed the start month ('…-city-YYYY-MM'), so a show that moves to
// another month gets a new id. Everything keyed by the old id would be left
// behind: the team's flags, industry edits and exhibitor-list jobs in KV, and
// the pipeline's own classification caches.
//
// merge.js records each such move in data/id-aliases.json as
// { [oldId]: currentId }. The API moves stored records across on read
// (api/_lib/kv-hash-store.js) and merge.js carries the caches over, so a
// rescheduled show keeps what was attached to it.
//
// Only moves that diffShows recognises as the same edition are recorded (see
// scripts/lib/diff.js). A show whose name or city changes at its source still
// gets an unrelated new id.

// Returns the alias map after a refresh. `changed` is diffShows().changed;
// entries carry previous_id when the id changed. `liveIds` is the set of ids
// in the new dataset.
export function updateAliases(prevAliases, changed, liveIds) {
  const next = { ...prevAliases };
  for (const c of changed) {
    if (!c.previous_id || c.previous_id === c.id) continue;
    // Keep chains flat: anything that pointed at the old id now points here.
    for (const [from, to] of Object.entries(next)) {
      if (to === c.previous_id) next[from] = c.id;
    }
    next[c.previous_id] = c.id;
  }
  for (const [from, to] of Object.entries(next)) {
    // An id that is in use again must not redirect; an alias to a show that
    // is gone (usually because it took place) is no longer needed.
    if (from === to || liveIds.has(from) || !liveIds.has(to)) delete next[from];
  }
  return next;
}

// Moves cache entries from old ids to their current id, in place, unless the
// current id already has one. Returns how many were carried over.
export function carryOver(cache, aliases) {
  let moved = 0;
  for (const [from, to] of Object.entries(aliases)) {
    if (!(from in cache)) continue;
    if (!(to in cache)) { cache[to] = cache[from]; moved++; }
    delete cache[from];
  }
  return moved;
}
