import { useEffect, useMemo, useState } from 'react';
import { REGIONS } from '../utils/regions';
import { INDUSTRY_SEGMENTS } from '../utils/industries';
import { sourceLabel } from '../utils/sources';
import { normalizeText } from '../utils/search';
import { filterChips, countriesLabel, dateLabel, monthOffset } from '../utils/filterSummary';
import { FilterPresets } from './FilterPresets';
import { Popover } from './Popover';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AUDIENCES = [
  { id: 'b2b', label: 'B2B (trade)' },
  { id: 'b2c', label: 'B2C (consumer)' },
  { id: 'mixed', label: 'Mixed' },
  { id: 'unknown', label: 'Unknown' },
];
const MAX_VENUES_SHOWN = 40;

function splitYM(v) {
  if (!v || v.length < 7) return { year: '', month: '' };
  return { year: v.slice(0, 4), month: v.slice(5, 7) };
}

function CheckRow({ checked, indeterminate = false, onChange, label, count, disabled = false }) {
  return (
    <label className="filter-group__row" style={{ opacity: disabled ? 0.5 : 1 }}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        ref={(el) => { if (el) el.indeterminate = indeterminate; }}
        onChange={onChange}
      />
      <span>{label}</span>
      {count != null && <span className="filter-group__count">{count.toLocaleString()}</span>}
    </label>
  );
}

function MonthPicker({ label, value, years, fallbackYear, fallbackMonth, onChange }) {
  const { year, month } = splitYM(value);
  return (
    <div className="when__row">
      <span className="when__label">{label}</span>
      <select
        aria-label={`${label} month`}
        value={month}
        onChange={(e) => onChange(e.target.value ? `${year || fallbackYear}-${e.target.value}` : '')}
      >
        <option value="">Month</option>
        {MONTHS.map((m, i) => {
          const v = String(i + 1).padStart(2, '0');
          return <option key={v} value={v}>{m}</option>;
        })}
      </select>
      <select
        aria-label={`${label} year`}
        value={year}
        onChange={(e) => onChange(e.target.value ? `${e.target.value}-${month || fallbackMonth}` : '')}
      >
        <option value="">Year</option>
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
    </div>
  );
}

export function FilterBar({ allShows, filters, setFilters, defaults, flags, resultCount }) {
  // The search box keeps its own text and pushes it to the filter state after
  // a short pause, so typing never re-filters thousands of rows per keystroke.
  const [draft, setDraft] = useState(filters.query);
  const [lastQuery, setLastQuery] = useState(filters.query);
  if (filters.query !== lastQuery) {
    // The query changed from outside (chip removed, preset applied, reset).
    setLastQuery(filters.query);
    setDraft(filters.query);
  }
  useEffect(() => {
    if (draft === filters.query) return undefined;
    const t = setTimeout(() => {
      setLastQuery(draft);
      setFilters((p) => ({ ...p, query: draft }));
    }, 150);
    return () => clearTimeout(t);
  }, [draft, filters.query, setFilters]);

  const [countryQuery, setCountryQuery] = useState('');
  const [venueQuery, setVenueQuery] = useState('');

  const counts = useMemo(() => {
    const country = new Map();
    const venue = new Map();
    const industry = new Map();
    const source = new Map();
    const audience = { b2b: 0, b2c: 0, mixed: 0, unknown: 0 };
    const years = new Set();
    let major = 0;
    let scan2lead = 0;
    for (const s of allShows) {
      country.set(s.country, (country.get(s.country) || 0) + 1);
      if (s.venue) venue.set(s.venue, (venue.get(s.venue) || 0) + 1);
      const tags = Array.isArray(s.industry) ? s.industry : [];
      for (const seg of INDUSTRY_SEGMENTS) if (tags.includes(seg)) industry.set(seg, (industry.get(seg) || 0) + 1);
      for (const t of (s.source || '').split('+')) if (t) source.set(t, (source.get(t) || 0) + 1);
      audience[s.audience || 'unknown'] = (audience[s.audience || 'unknown'] || 0) + 1;
      if (s.start_date) years.add(s.start_date.slice(0, 4));
      if (s.major_city) major++;
      if (s.scan2lead) scan2lead++;
    }
    const byCount = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
    return {
      country,
      countries: byCount(country).filter(([c]) => c),
      venues: byCount(venue),
      industry,
      sources: byCount(source),
      audience,
      years: [...years].sort(),
      major,
      scan2lead,
    };
  }, [allShows]);

  const flaggedCount = useMemo(
    () => allShows.reduce((n, s) => n + (flags[s.id] ? 1 : 0), 0),
    [allShows, flags],
  );

  function toggleIn(field, value) {
    setFilters((prev) => {
      const next = new Set(prev[field]);
      if (next.has(value)) next.delete(value); else next.add(value);
      return { ...prev, [field]: next };
    });
  }

  function setRegion(region, select) {
    setFilters((prev) => {
      const next = new Set(prev.countries);
      for (const c of region.countries) {
        if (select) next.add(c); else next.delete(c);
      }
      return { ...prev, countries: next };
    });
  }

  function setDates(dateFrom, dateTo) {
    setFilters((p) => ({ ...p, dateFrom, dateTo, week: '', weekYear: '' }));
  }

  const now = new Date();
  const thisMonth = monthOffset(now, 0);
  const quickPicks = [
    { label: 'From this month', from: thisMonth, to: '' },
    { label: 'Next 3 months', from: thisMonth, to: monthOffset(now, 2) },
    { label: 'Next 6 months', from: thisMonth, to: monthOffset(now, 5) },
    { label: 'Next 12 months', from: thisMonth, to: monthOffset(now, 11) },
    { label: 'Any time', from: '', to: '' },
  ];

  const cq = normalizeText(countryQuery);
  const vq = normalizeText(venueQuery);
  const venueMatches = counts.venues.filter(([v]) => filters.venues.has(v) || (vq && normalizeText(v).includes(vq)));
  const years = counts.years;
  const currentYear = String(now.getUTCFullYear());

  const chips = filterChips(filters);
  const whereLabel = filters.countries.size > 0 ? countriesLabel(filters.countries) : 'Where';
  const weekActive = Boolean(filters.week && filters.weekYear);
  const whenLabel = weekActive
    ? `Week ${filters.week}, ${filters.weekYear}`
    : dateLabel(filters.dateFrom, filters.dateTo) || 'When';
  const industryLabel = filters.industries.size === 0
    ? 'Industry'
    : filters.industries.size === 1 ? [...filters.industries][0] : `${filters.industries.size} industries`;
  const moreCount = filters.audiences.size + filters.sources.size + filters.venues.size
    + (filters.minAttendees ? 1 : 0) + (filters.majorCitiesOnly ? 1 : 0)
    + (filters.scan2leadOnly ? 1 : 0) + (filters.flaggedOnly ? 1 : 0);

  return (
    <div className="filter-bar">
      <div className="filter-bar__row">
        <input
          type="search"
          className="filter-bar__search"
          placeholder="Search show, city, venue or country…"
          aria-label="Search show, city, venue or country"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />

        <Popover label={whereLabel} active={filters.countries.size > 0}>
          <div className="popover__section">
            <input
              type="text"
              placeholder="Find a country…"
              aria-label="Find a country"
              value={countryQuery}
              onChange={(e) => setCountryQuery(e.target.value)}
              style={{ width: '100%' }}
            />
          </div>
          <div className="popover__columns">
            {!cq && (
              <div className="popover__section">
                <div className="filter-group__title">Regions</div>
                {REGIONS.map((region) => {
                  const total = region.countries.reduce((sum, c) => sum + (counts.country.get(c) || 0), 0);
                  if (total === 0) return null;
                  const selected = region.countries.filter((c) => filters.countries.has(c)).length;
                  const all = selected === region.countries.length;
                  return (
                    <CheckRow
                      key={region.id}
                      checked={all}
                      indeterminate={selected > 0 && !all}
                      onChange={() => setRegion(region, !all)}
                      label={region.name}
                      count={total}
                    />
                  );
                })}
              </div>
            )}
            <div className="popover__section">
              <div className="filter-group__title" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Countries</span>
                {filters.countries.size > 0 && (
                  <button type="button" className="link-btn" onClick={() => setFilters((p) => ({ ...p, countries: new Set() }))}>
                    clear ({filters.countries.size})
                  </button>
                )}
              </div>
              <div className="popover__scroll">
                {counts.countries
                  .filter(([c]) => !cq || normalizeText(c).includes(cq))
                  .map(([country, count]) => (
                    <CheckRow
                      key={country}
                      checked={filters.countries.has(country)}
                      onChange={() => toggleIn('countries', country)}
                      label={country}
                      count={count}
                    />
                  ))}
              </div>
            </div>
          </div>
        </Popover>

        <Popover label={whenLabel} active={Boolean(filters.dateFrom || filters.dateTo || weekActive)}>
          <div className="popover__section">
            <div className="filter-group__title">Quick picks</div>
            <div className="quick-picks">
              {quickPicks.map((q) => {
                const on = !weekActive && filters.dateFrom === q.from && filters.dateTo === q.to;
                return (
                  <button
                    key={q.label}
                    type="button"
                    className={'chip-btn' + (on ? ' chip-btn--on' : '')}
                    aria-pressed={on}
                    onClick={() => setDates(q.from, q.to)}
                  >{q.label}</button>
                );
              })}
            </div>
          </div>
          <div className="popover__section">
            <div className="filter-group__title">Month range</div>
            <MonthPicker
              label="From"
              value={filters.dateFrom}
              years={years}
              fallbackYear={years.includes(currentYear) ? currentYear : years[0] || currentYear}
              fallbackMonth="01"
              onChange={(v) => setFilters((p) => ({ ...p, dateFrom: v }))}
            />
            <MonthPicker
              label="To"
              value={filters.dateTo}
              years={years}
              fallbackYear={years[years.length - 1] || currentYear}
              fallbackMonth="12"
              onChange={(v) => setFilters((p) => ({ ...p, dateTo: v }))}
            />
          </div>
          <details className="popover__section" open={weekActive}>
            <summary className="filter-group__title">Advanced: one ISO week</summary>
            <div className="when__row">
              <span className="when__label">Week</span>
              <input
                type="number"
                min="1"
                max="53"
                placeholder="1–53"
                aria-label="ISO week number"
                value={filters.week}
                onChange={(e) => setFilters((p) => ({
                  ...p,
                  week: e.target.value,
                  weekYear: e.target.value ? p.weekYear || (years.includes(currentYear) ? currentYear : years[0] || '') : '',
                }))}
              />
              <select
                aria-label="ISO week year"
                value={filters.weekYear}
                onChange={(e) => setFilters((p) => ({ ...p, weekYear: e.target.value }))}
              >
                <option value="">Year</option>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <div className="hint">Shows whose dates overlap that Mon–Sun week. Applies on top of the month range.</div>
          </details>
        </Popover>

        <Popover label={industryLabel} active={filters.industries.size > 0}>
          <div className="popover__section">
            {INDUSTRY_SEGMENTS.map((seg) => (
              <CheckRow
                key={seg}
                checked={filters.industries.has(seg)}
                onChange={() => toggleIn('industries', seg)}
                label={seg}
                count={counts.industry.get(seg) || 0}
              />
            ))}
            <div className="hint">About a third of shows have no industry tag yet, so an industry filter hides them.</div>
          </div>
        </Popover>

        <Popover label={moreCount > 0 ? `More (${moreCount})` : 'More'} active={moreCount > 0}>
          <div className="popover__columns">
            <div className="popover__section">
              <div className="filter-group__title">Audience</div>
              {AUDIENCES.map(({ id, label }) => (
                <CheckRow
                  key={id}
                  checked={filters.audiences.has(id)}
                  onChange={() => toggleIn('audiences', id)}
                  label={label}
                  count={counts.audience[id] || 0}
                  disabled={!counts.audience[id] && !filters.audiences.has(id)}
                />
              ))}
              <div className="filter-group__title" style={{ marginTop: 12 }}>Size</div>
              <input
                type="number"
                min="0"
                placeholder="Min attendees"
                aria-label="Minimum attendees"
                value={filters.minAttendees}
                onChange={(e) => setFilters((p) => ({ ...p, minAttendees: e.target.value }))}
                style={{ width: '100%' }}
              />
              <div className="hint">Only about a quarter of shows have an attendee figure.</div>
              <div className="filter-group__title" style={{ marginTop: 12 }}>Only show</div>
              <CheckRow
                checked={filters.majorCitiesOnly}
                onChange={(e) => setFilters((p) => ({ ...p, majorCitiesOnly: e.target.checked }))}
                label="Major cities"
                count={counts.major}
              />
              <CheckRow
                checked={filters.flaggedOnly}
                onChange={(e) => setFilters((p) => ({ ...p, flaggedOnly: e.target.checked }))}
                label="Flagged"
                count={flaggedCount}
              />
              <CheckRow
                checked={filters.scan2leadOnly}
                onChange={(e) => setFilters((p) => ({ ...p, scan2leadOnly: e.target.checked }))}
                label="Scan2Lead reference"
                count={counts.scan2lead}
              />
            </div>
            <div className="popover__section">
              <div className="filter-group__title">Source</div>
              {counts.sources.map(([id, count]) => (
                <CheckRow
                  key={id}
                  checked={filters.sources.has(id)}
                  onChange={() => toggleIn('sources', id)}
                  label={sourceLabel(id)}
                  count={count}
                />
              ))}
              <div className="filter-group__title" style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between' }}>
                <span>Venue</span>
                {filters.venues.size > 0 && (
                  <button type="button" className="link-btn" onClick={() => setFilters((p) => ({ ...p, venues: new Set() }))}>
                    clear ({filters.venues.size})
                  </button>
                )}
              </div>
              <input
                type="text"
                placeholder="Find a venue…"
                aria-label="Find a venue"
                value={venueQuery}
                onChange={(e) => setVenueQuery(e.target.value)}
                style={{ width: '100%', marginBottom: 4 }}
              />
              {venueMatches.slice(0, MAX_VENUES_SHOWN).map(([venue, count]) => (
                <CheckRow
                  key={venue}
                  checked={filters.venues.has(venue)}
                  onChange={() => toggleIn('venues', venue)}
                  label={venue}
                  count={count}
                />
              ))}
              {venueMatches.length > MAX_VENUES_SHOWN && (
                <div className="hint">{venueMatches.length - MAX_VENUES_SHOWN} more — keep typing to narrow.</div>
              )}
            </div>
          </div>
        </Popover>

        <div className="filter-bar__spacer" />

        <Popover label="Saved views" align="right">
          <FilterPresets filters={filters} setFilters={setFilters} />
        </Popover>
      </div>

      <div className="filter-bar__chips" aria-live="polite">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className="filter-chip"
            title="Remove this filter"
            aria-label={`Remove filter: ${chip.label}`}
            onClick={() => setFilters((p) => ({ ...p, ...chip.patch }))}
          >
            {chip.label} <span aria-hidden="true">×</span>
          </button>
        ))}
        {chips.length === 0 && <span className="hint" style={{ margin: 0 }}>No filters — showing every show, including past ones.</span>}
        <span className="filter-bar__count">
          {resultCount.toLocaleString()} of {allShows.length.toLocaleString()} shows
        </span>
        <button type="button" className="link-btn" onClick={() => setFilters(defaults)} title="Back to the default view">
          Reset
        </button>
      </div>
    </div>
  );
}
