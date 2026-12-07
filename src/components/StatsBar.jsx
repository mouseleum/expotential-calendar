import { useMemo } from 'react';
import { isInMonth } from '../utils/dateUtils';
import { showsToCSV, downloadCSV, downloadFile } from '../utils/csvExport';
import { showsToICS } from '../utils/icsExport';

export function StatsBar({ filtered, total, refreshedAt, view, setView, canCopyLink = true }) {
  const stats = useMemo(() => {
    const now = new Date();
    const thisYear = now.getUTCFullYear();
    const thisMonth = now.getUTCMonth();
    const nextDate = new Date(Date.UTC(thisYear, thisMonth + 1, 1));
    const nextYear = nextDate.getUTCFullYear();
    const nextMonth = nextDate.getUTCMonth();
    return {
      countries: new Set(filtered.map((s) => s.country)).size,
      thisMonth: filtered.filter((s) => isInMonth(s.start_date, thisYear, thisMonth)).length,
      nextMonth: filtered.filter((s) => isInMonth(s.start_date, nextYear, nextMonth)).length,
    };
  }, [filtered]);

  const refreshedText = refreshedAt && refreshedAt !== '1970-01-01T00:00:00.000Z'
    ? new Date(refreshedAt).toISOString().slice(0, 10)
    : 'never';

  function handleExport() {
    const csv = showsToCSV(filtered);
    const date = new Date().toISOString().slice(0, 10);
    downloadCSV(`expotential-calendar-${date}.csv`, csv);
  }

  function handleExportICS() {
    const ics = showsToICS(filtered);
    const date = new Date().toISOString().slice(0, 10);
    downloadFile(`expotential-calendar-${date}.ics`, ics, 'text/calendar;charset=utf-8');
  }

  function handleCopyLink() {
    navigator.clipboard?.writeText(window.location.href);
  }

  return (
    <div className="stats-bar">
      <div className="stats-bar__item">
        <span className="stats-bar__label">Shows</span>
        <span className="stats-bar__value">
          {filtered.length.toLocaleString()}
          {filtered.length !== total && (
            <span style={{ color: 'var(--text-dim)', fontSize: 12 }}> / {total.toLocaleString()}</span>
          )}
        </span>
      </div>
      <div className="stats-bar__item">
        <span className="stats-bar__label">Countries</span>
        <span className="stats-bar__value">{stats.countries}</span>
      </div>
      <div className="stats-bar__item">
        <span className="stats-bar__label">This month</span>
        <span className="stats-bar__value">{stats.thisMonth}</span>
      </div>
      <div className="stats-bar__item">
        <span className="stats-bar__label">Next month</span>
        <span className="stats-bar__value">{stats.nextMonth}</span>
      </div>
      <div className="stats-bar__item">
        <span className="stats-bar__label">Last refresh</span>
        <span className="stats-bar__value" style={{ fontSize: 13 }}>{refreshedText}</span>
      </div>
      <div className="stats-bar__actions">
        <div className="view-tabs" role="tablist" aria-label="View">
          {[['table', 'List'], ['weeks', 'Weeks'], ['calendar', 'Month']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className={view === id ? 'view-tabs__tab view-tabs__tab--on' : 'view-tabs__tab'}
              onClick={() => setView(id)}
            >{label}</button>
          ))}
        </div>
        {canCopyLink && <button className="desktop-only" onClick={handleCopyLink} title="Copy a link to this filtered view">Copy link</button>}
        <button className="desktop-only" onClick={handleExportICS} disabled={filtered.length === 0} title="All-day calendar events for the filtered shows">Export .ics</button>
        <button className="desktop-only" onClick={handleExport} disabled={filtered.length === 0}>Export CSV</button>
      </div>
    </div>
  );
}
