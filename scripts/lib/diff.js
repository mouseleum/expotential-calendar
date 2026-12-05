// Diff two show datasets for the "what's new" changelog.
//
// Show ids embed the start month ('…-city-YYYY-MM'), so a show whose dates
// move across a month boundary looks like a removal plus an addition. Those
// are re-paired on the id stem (id minus the trailing -YYYY-MM) and reported
// as date changes — but only when it really is the same edition moving:
//   - the old edition had not started yet (a show that took place and whose
//     next edition then appears is a new show, not a date change), and
//   - the two start dates are at most MAX_MOVE_DAYS apart (further than that
//     it is a different edition of the series, e.g. the source swapped which
//     year it lists).
//
// Shows that disappear once they have started are not "no longer listed":
// sources drop past and running events as a matter of course. They are only
// counted (counts.ended); `removed` holds shows that vanished before their
// start date, which is the signal worth reading (cancelled, or dropped by its
// source).

const ID_MONTH_RE = /-\d{4}-\d{2}$/;
export const MAX_MOVE_DAYS = 120;

function pick(s) {
  return {
    id: s.id, name: s.name, city: s.city, country: s.country,
    start_date: s.start_date, end_date: s.end_date,
  };
}

function dateChange(oldShow, newShow) {
  return {
    id: newShow.id,
    // Set only when the move changed the show's id (it crossed a month
    // boundary); scripts/lib/id-aliases.js turns these into old → new aliases.
    ...(oldShow.id !== newShow.id ? { previous_id: oldShow.id } : {}),
    name: newShow.name,
    city: newShow.city,
    country: newShow.country,
    from: { start: oldShow.start_date, end: oldShow.end_date },
    to: { start: newShow.start_date, end: newShow.end_date },
  };
}

const daysApart = (a, b) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

// `today` (YYYY-MM-DD) is the date of the refresh; injectable for tests and
// for recomputing past entries. `mergedInto` (Map: id → id) names shows that
// the merge folded into a duplicate this run: those are reported in `merged`
// (as { previous_id, id }) rather than as dropped or ended.
export function diffShows(prevShows, nextShows, { cap = 200, today = new Date().toISOString().slice(0, 10), mergedInto } = {}) {
  const prevById = new Map(prevShows.map((s) => [s.id, s]));
  const nextById = new Map(nextShows.map((s) => [s.id, s]));

  const changed = [];
  for (const s of nextShows) {
    const old = prevById.get(s.id);
    if (old && (old.start_date !== s.start_date || old.end_date !== s.end_date)) {
      changed.push(dateChange(old, s));
    }
  }

  // Shows gone from the new dataset: already started, or dropped before starting.
  let ended = 0;
  const merged = [];
  const droppedByStem = new Map();
  for (const s of prevShows) {
    if (nextById.has(s.id)) continue;
    const into = mergedInto?.get(s.id);
    if (into && nextById.has(into)) { merged.push({ previous_id: s.id, id: into }); continue; }
    if (s.start_date <= today) { ended++; continue; } // over, or already under way
    const stem = s.id.replace(ID_MONTH_RE, '');
    if (!droppedByStem.has(stem)) droppedByStem.set(stem, []);
    droppedByStem.get(stem).push(s);
  }

  const added = [];
  for (const s of nextShows) {
    if (prevById.has(s.id)) continue;
    const bucket = droppedByStem.get(s.id.replace(ID_MONTH_RE, '')) || [];
    // Closest dropped edition of the same series, if it is close enough.
    let best = -1;
    for (let i = 0; i < bucket.length; i++) {
      const d = daysApart(bucket[i].start_date, s.start_date);
      if (d <= MAX_MOVE_DAYS && (best === -1 || d < daysApart(bucket[best].start_date, s.start_date))) best = i;
    }
    if (best !== -1) changed.push(dateChange(bucket.splice(best, 1)[0], s));
    // A show first listed after it is over (sources add some late, or re-list
    // one under a slightly different name) is not news.
    else if ((s.end_date || s.start_date) >= today) added.push(pick(s));
  }
  const removed = [...droppedByStem.values()].flat().map(pick);

  return {
    added: added.slice(0, cap),
    removed: removed.slice(0, cap),
    changed: changed.slice(0, cap),
    merged,
    counts: { added: added.length, removed: removed.length, changed: changed.length, ended, merged: merged.length },
  };
}
