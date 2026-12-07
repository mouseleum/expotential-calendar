import { useEffect, useRef, useState } from 'react';
import { formatDateRange, getISOWeek } from '../utils/dateUtils';
import { IndustryPills } from './IndustryPills';
import { FlagButton } from './FlagButton';

// Rows have a fixed height so the list can be windowed: only the rows near
// the viewport are in the DOM, which keeps "no filters" (thousands of shows)
// as fast as a short list. Heights must match .show-table tr in App.css.
const ROW_HEIGHT = 34;
const CARD_HEIGHT = 76; // phone layout, where each row is a card
const OVERSCAN = 12;
const NARROW = '(max-width: 800px)';

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(NARROW).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW);
    if (!mq) return undefined;
    const onChange = (e) => setNarrow(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

function weekOf(dateStr) {
  if (!dateStr) return '';
  return `wk ${getISOWeek(new Date(`${dateStr}T00:00:00Z`)).week}`;
}

const COLUMNS = [
  { key: 'start_date', label: 'Dates', className: 'col-dates' },
  { key: 'name', label: 'Show', className: 'col-name' },
  { key: 'city', label: 'City', className: 'col-city' },
  { key: 'country', label: 'Country', className: 'col-country' },
  { key: 'industry', label: 'Industry', className: 'col-industry' },
];

// `resetKey` changes when the list is a different list (new filters, sort or
// scope) — the scroll position then goes back to the top. Starring a show
// keeps the key, so the list stays where it is.
export function ShowTable({ shows, sort, setSort, flags, onFlag, onOpen, openId, resetKey }) {
  const wrapRef = useRef(null);
  const narrow = useNarrow();
  const rowHeight = narrow ? CARD_HEIGHT : ROW_HEIGHT;
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(800);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const measure = () => setViewHeight(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    // The scroll event this triggers brings `scrollTop` state back in step.
    if (wrapRef.current) wrapRef.current.scrollTop = 0;
  }, [resetKey]);

  if (shows.length === 0) {
    return <div className="empty">No shows match. Remove a filter above, or press Reset.</div>;
  }

  // Clamp: the list can shrink (a show un-starred in the shortlist) before the
  // browser reports the new, smaller scroll position.
  const top = Math.min(scrollTop, Math.max(0, shows.length * rowHeight - viewHeight));
  const first = Math.max(0, Math.floor(top / rowHeight) - OVERSCAN);
  const last = Math.min(shows.length, Math.ceil((top + viewHeight) / rowHeight) + OVERSCAN);
  const visible = shows.slice(first, last);

  function toggleSort(key) {
    setSort((prev) => ({ key, dir: prev.key === key && prev.dir === 'asc' ? 'desc' : 'asc' }));
  }

  return (
    <div
      className="show-table-wrap"
      ref={wrapRef}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <table className="show-table" aria-rowcount={shows.length}>
        <thead>
          <tr>
            <th className="col-flag" scope="col"><span className="sr-only">Shortlist</span></th>
            {COLUMNS.map((col) => {
              const active = sort.key === col.key;
              return (
                <th
                  key={col.key}
                  scope="col"
                  className={col.className}
                  aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <button type="button" className="sort-btn" onClick={() => toggleSort(col.key)}>
                    {col.label}
                    {active && <span className="sort-arrow" aria-hidden="true">{sort.dir === 'asc' ? '▲' : '▼'}</span>}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <tr className="spacer" aria-hidden="true" style={{ height: first * rowHeight }}><td colSpan={6} /></tr>}
          {visible.map((s, i) => (
            <tr
              key={s.id}
              className={'show-row' + (s.id === openId ? ' show-row--open' : '')}
              aria-rowindex={first + i + 2}
              onClick={() => onOpen(s.id)}
            >
              <td className="col-flag">
                <FlagButton flag={flags[s.id]} onFlag={() => onFlag(s.id)} />
              </td>
              <td className="col-dates">
                {formatDateRange(s.start_date, s.end_date)}
                <span className="week-tag">{weekOf(s.start_date)}</span>
              </td>
              <td className="col-name">
                <button type="button" className="show-row__name" onClick={(e) => { e.stopPropagation(); onOpen(s.id); }}>
                  {s.name}
                </button>
              </td>
              <td className="col-city" title={s.venue || undefined}>
                {s.city || '—'}<span className="phone-only">{s.country ? `, ${s.country}` : ''}</span>
              </td>
              <td className="col-country">{s.country}</td>
              <td className="col-industry"><IndustryPills show={s} /></td>
            </tr>
          ))}
          {last < shows.length && (
            <tr className="spacer" aria-hidden="true" style={{ height: (shows.length - last) * rowHeight }}><td colSpan={6} /></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
