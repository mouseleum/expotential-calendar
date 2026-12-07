import { useMemo, useState } from 'react';
import { layoutWeek, addDays } from '../utils/calendarLayout';
import { getISOWeek, formatDateRange } from '../utils/dateUtils';
import { INDUSTRY_SEGMENTS, INDUSTRY_COLORS } from '../utils/industries';

const SEGMENT_SET = new Set(INDUSTRY_SEGMENTS);
const FLAG_GLYPH = { interested: '★', attending: '✓', skip: '✕' };
const LANE_HEIGHT = 20;
const MAX_LANES = 10;
const PAGE = 26; // weeks rendered at a time

function mondayOf(dateStr) {
  const dow = new Date(`${dateStr}T00:00:00Z`).getUTCDay() || 7;
  return addDays(dateStr, -(dow - 1));
}

function barBorderColor(show) {
  const seg = (show.industry || []).find((t) => SEGMENT_SET.has(t));
  return (seg && INDUSTRY_COLORS[seg]?.border) || 'var(--border-strong)';
}

function shortDate(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`).toLocaleString('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// One row per ISO week that has shows, Monday to Sunday left to right. Shows
// that overlap sit in separate lanes, so clashes are visible at a glance.
export function WeeksView({ shows, flags, onOpen, onWeekSelect }) {
  const [limit, setLimit] = useState(PAGE);

  const weeks = useMemo(() => {
    const starts = new Set();
    for (const s of shows) {
      if (!s.start_date) continue;
      const end = s.end_date || s.start_date;
      for (let w = mondayOf(s.start_date); w <= end; w = addDays(w, 7)) starts.add(w);
    }
    return [...starts].sort();
  }, [shows]);

  const rows = useMemo(
    () => weeks.slice(0, limit).map((weekStart) => ({ weekStart, ...layoutWeek(shows, weekStart, MAX_LANES) })),
    [weeks, limit, shows],
  );

  if (shows.length === 0) {
    return <div className="empty">No shows match. Remove a filter above, or press Reset.</div>;
  }

  return (
    <div className="weeks">
      <div className="weeks__head">
        <div className="weeks__label" />
        <div className="weeks__days">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d}>{d}</div>)}
        </div>
      </div>
      {rows.map(({ weekStart, placed, overflow }) => {
        const iso = getISOWeek(new Date(`${weekStart}T00:00:00Z`));
        const lanes = placed.length ? Math.max(...placed.map((p) => p.lane)) + 1 : 0;
        const total = placed.length + overflow;
        return (
          <div key={weekStart} className="weeks__row">
            <button
              type="button"
              className="weeks__label"
              onClick={() => onWeekSelect(iso.year, iso.week)}
              title="Show this week in the list"
            >
              <strong>wk {iso.week}</strong>
              <span>{shortDate(weekStart)} – {shortDate(addDays(weekStart, 6))} {addDays(weekStart, 6).slice(0, 4)}</span>
              <span className={total > 1 ? 'weeks__count weeks__count--clash' : 'weeks__count'}>
                {total} {total === 1 ? 'show' : 'shows'}
              </span>
            </button>
            <div className="weeks__lanes" style={{ height: Math.max(lanes * LANE_HEIGHT + 6 + (overflow > 0 ? 18 : 0), 48) }}>
              {placed.map(({ show, col, span, lane }) => {
                const flag = flags[show.id]?.state;
                return (
                  <button
                    key={show.id}
                    type="button"
                    className="calendar__bar weeks__bar"
                    style={{
                      left: `calc(${(col / 7) * 100}% + 2px)`,
                      width: `calc(${(span / 7) * 100}% - 4px)`,
                      top: 3 + lane * LANE_HEIGHT,
                      borderLeft: `3px solid ${barBorderColor(show)}`,
                    }}
                    title={`${show.name}\n${formatDateRange(show.start_date, show.end_date)}\n${[show.city, show.country].filter(Boolean).join(', ')}`}
                    onClick={() => onOpen(show.id)}
                  >
                    {flag && <span className="calendar__bar-flag" data-state={flag}>{FLAG_GLYPH[flag]} </span>}
                    {show.name}
                  </button>
                );
              })}
              {overflow > 0 && (
                <button type="button" className="calendar__more" onClick={() => onWeekSelect(iso.year, iso.week)}>
                  +{overflow} more — open week in list
                </button>
              )}
            </div>
          </div>
        );
      })}
      {weeks.length > limit && (
        <div className="weeks__more">
          <button type="button" onClick={() => setLimit((l) => l + PAGE)}>
            Show {Math.min(PAGE, weeks.length - limit)} more weeks ({weeks.length - limit} left)
          </button>
        </div>
      )}
    </div>
  );
}
