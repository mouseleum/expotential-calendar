import { useCallback, useEffect, useMemo, useState } from 'react';
import './App.css';
import { StatsBar } from './components/StatsBar';
import { FilterBar } from './components/FilterBar';
import { ShowTable } from './components/ShowTable';
import { ShowDetail } from './components/ShowDetail';
import { WeeksView } from './components/WeeksView';
import { AddShowForm } from './components/AddShowForm';
import { CalendarView } from './components/CalendarView';
import { ChangelogPanel } from './components/ChangelogPanel';
import { filtersToParam, filtersFromParam, idsToParam, idsFromParam } from './utils/urlState';
import { useFlagged } from './hooks/useFlagged';
import { useExhibitorJobs } from './hooks/useExhibitorJobs';
import { isInDateRange, isInISOWeek } from './utils/dateUtils';
import { REGIONS } from './utils/regions';
import { INDUSTRY_SEGMENTS } from './utils/industries';
import { buildSearchText, queryTokens, matchesTokens } from './utils/search';

const INDUSTRY_CANON = new Set(INDUSTRY_SEGMENTS);

const EUROPE_MAIN_COUNTRIES = REGIONS.find((r) => r.id === 'europe-main')?.countries || [];

const INITIAL_FILTERS = {
  countries: new Set(EUROPE_MAIN_COUNTRIES),
  venues: new Set(),
  industries: new Set(),
  audiences: new Set(['b2b']),
  sources: new Set(),
  query: '',
  minAttendees: '',
  // Default to the current month — with no lower bound the ascending date
  // sort would open the table on long-past shows.
  dateFrom: new Date().toISOString().slice(0, 7),
  dateTo: '',
  week: '',
  weekYear: '',
  flaggedOnly: false,
  scan2leadOnly: false,
  majorCitiesOnly: false,
};

const VIEW_PARAM = { calendar: 'cal', weeks: 'wk' };
const PARAM_VIEW = { cal: 'calendar', wk: 'weeks' };
// Flag states that count as "on the shortlist" ('skip' is a deliberate no).
const SHORTLIST_STATES = new Set(['interested', 'attending']);

function sortShows(list, sort) {
  const out = [...list];
  out.sort((a, b) => {
    const k = sort.key;
    let va, vb;
    if (k === 'industry') {
      // Sort by first canonical segment; empty sorts last
      va = (Array.isArray(a.industry) ? a.industry : []).find((t) => INDUSTRY_CANON.has(t)) || '';
      vb = (Array.isArray(b.industry) ? b.industry : []).find((t) => INDUSTRY_CANON.has(t)) || '';
    } else {
      va = a[k]; vb = b[k];
    }
    if (va == null || va === '') return vb == null || vb === '' ? 0 : 1;
    if (vb == null || vb === '') return -1;
    const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
    return sort.dir === 'asc' ? cmp : -cmp;
  });
  return out;
}

function App() {
  // Filter + view state round-trips through the URL (?f=…&v=cal&s=<show id>)
  // so any view can be shared as a link; see src/utils/urlState.js. A link
  // with ?ids=… opens a read-only shared shortlist.
  const [initialParams] = useState(() => new URLSearchParams(window.location.search));
  const [filters, setFilters] = useState(() => filtersFromParam(initialParams.get('f')) || INITIAL_FILTERS);
  const [view, setView] = useState(() => PARAM_VIEW[initialParams.get('v')] || 'table');
  const [sharedIds] = useState(() => idsFromParam(initialParams.get('ids')));
  // 'all' = the filtered calendar, 'shortlist' = my flagged shows,
  // 'shared' = the shows named in an ?ids= link.
  const [scope, setScope] = useState(() => (sharedIds.length > 0 ? 'shared' : 'all'));
  const [openId, setOpenId] = useState(() => initialParams.get('s') || null);
  const [sort, setSort] = useState({ key: 'start_date', dir: 'asc' });
  const [copied, setCopied] = useState(false);
  const { flags, cycle } = useFlagged();
  const exhibitorJobs = useExhibitorJobs();
  // shows.json is served from /public/ at runtime instead of being bundled
  // into the JS — keeps the initial JS chunk small. null = not yet loaded.
  const [showsData, setShowsData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [manualShows, setManualShows] = useState([]);
  const [industryOverrides, setIndustryOverrides] = useState({});
  const [formOpen, setFormOpen] = useState(false);

  useEffect(() => {
    fetch('/shows.json')
      .then((r) => {
        if (!r.ok) throw new Error(`shows.json ${r.status}`);
        return r.json();
      })
      .then((d) => setShowsData(d))
      .catch((err) => setLoadError(err.message));
    fetch('/api/manual-shows')
      .then((r) => (r.ok ? r.json() : { shows: [] }))
      .then((d) => setManualShows(d.shows || []))
      .catch(() => setManualShows([]));
    fetch('/api/industry-overrides')
      .then((r) => (r.ok ? r.json() : { overrides: {} }))
      .then((d) => setIndustryOverrides(d.overrides || {}))
      .catch(() => setIndustryOverrides({}));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      const params = new URLSearchParams();
      if (scope === 'shared') {
        params.set('ids', idsToParam(sharedIds));
      } else {
        const f = filtersToParam(filters, INITIAL_FILTERS);
        if (f) params.set('f', f);
      }
      if (VIEW_PARAM[view]) params.set('v', VIEW_PARAM[view]);
      if (openId) params.set('s', openId);
      const qs = params.toString();
      window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
    }, 300);
    return () => clearTimeout(t);
  }, [filters, view, scope, sharedIds, openId]);

  const allShows = useMemo(() => {
    // Manual shows take priority on ID collisions; industry overrides replace
    // the show's canonical-segment portion of `industry`.
    const map = new Map((showsData?.shows ?? []).map((s) => [s.id, s]));
    // Manual shows are never auto-tagged major_city by the pipeline — treat
    // them as major by default so "Major cities only" never hides a show
    // someone deliberately added.
    for (const s of manualShows) map.set(s.id, { major_city: true, ...s });
    if (Object.keys(industryOverrides).length === 0) return [...map.values()];
    return [...map.values()].map((s) => {
      const override = industryOverrides[s.id];
      if (!override) return s;
      // Keep non-canonical (raw) industry tags, replace canonical ones with override
      const nonCanonical = (s.industry || []).filter((t) => !INDUSTRY_CANON.has(t));
      return { ...s, industry: [...nonCanonical, ...override] };
    });
  }, [showsData, manualShows, industryOverrides]);

  // Normalised "name city venue country" per show, built once per data load
  // so searching is a plain substring check per row.
  const searchIndex = useMemo(() => {
    const m = new Map();
    for (const s of allShows) m.set(s.id, buildSearchText(s));
    return m;
  }, [allShows]);

  function handleIndustryChange(showId, newIndustry) {
    setIndustryOverrides((prev) => {
      const next = { ...prev };
      if (newIndustry === null) delete next[showId];
      else next[showId] = newIndustry;
      return next;
    });
  }

  const filtered = useMemo(() => {
    const tokens = queryTokens(filters.query);
    const minAtt = filters.minAttendees ? parseInt(filters.minAttendees, 10) : null;
    const out = allShows.filter((s) => {
      if (filters.countries.size > 0 && !filters.countries.has(s.country)) return false;
      if (filters.venues.size > 0 && !filters.venues.has(s.venue)) return false;
      if (filters.industries.size > 0) {
        const tags = Array.isArray(s.industry) ? s.industry : [];
        if (!tags.some((t) => filters.industries.has(t))) return false;
      }
      if (filters.audiences.size > 0) {
        const aud = s.audience || 'unknown';
        if (!filters.audiences.has(aud)) return false;
      }
      if (filters.sources.size > 0) {
        const srcTokens = (s.source || '').split('+');
        if (!srcTokens.some((t) => filters.sources.has(t))) return false;
      }
      if (tokens.length > 0 && !matchesTokens(searchIndex.get(s.id) || '', tokens)) return false;
      if (minAtt != null && (s.attendees == null || s.attendees < minAtt)) return false;
      if (!isInDateRange(s.start_date, s.end_date, filters.dateFrom, filters.dateTo)) return false;
      if (filters.week && filters.weekYear) {
        const wk = parseInt(filters.week, 10);
        const yr = parseInt(filters.weekYear, 10);
        if (Number.isFinite(wk) && Number.isFinite(yr) && !isInISOWeek(s.start_date, s.end_date, yr, wk)) return false;
      }
      if (filters.flaggedOnly && !flags[s.id]) return false;
      if (filters.scan2leadOnly && !s.scan2lead) return false;
      if (filters.majorCitiesOnly && !s.major_city) return false;
      return true;
    });
    return sortShows(out, sort);
  }, [allShows, searchIndex, filters, sort, flags]);

  const shortlist = useMemo(
    () => sortShows(allShows.filter((s) => SHORTLIST_STATES.has(flags[s.id]?.state)), sort),
    [allShows, flags, sort],
  );

  const shared = useMemo(() => {
    const wanted = new Set(sharedIds);
    return sortShows(allShows.filter((s) => wanted.has(s.id)), sort);
  }, [allShows, sharedIds, sort]);

  const visible = scope === 'shortlist' ? shortlist : scope === 'shared' ? shared : filtered;
  const openShow = useMemo(
    () => (openId ? allShows.find((s) => s.id === openId) || null : null),
    [allShows, openId],
  );
  const closeDetail = useCallback(() => setOpenId(null), []);
  // Identity of "which list is on screen", for resetting the list's scroll.
  const listKey = useMemo(() => ({}), [filters, sort, scope]); // eslint-disable-line react-hooks/exhaustive-deps

  function showWeekInTable(year, week) {
    if (scope === 'all') {
      setFilters((prev) => ({ ...prev, week: String(week), weekYear: String(year), dateFrom: '', dateTo: '' }));
    }
    setView('table');
  }

  function findShowByName(name) {
    setFilters((prev) => ({ ...prev, query: name, dateFrom: '', dateTo: '', week: '', weekYear: '' }));
    setScope('all');
    setView('table');
  }

  function handleAdded(show) {
    setManualShows((prev) => {
      const without = prev.filter((s) => s.id !== show.id);
      return [...without, show];
    });
  }

  function copyShortlistLink() {
    const url = `${window.location.origin}${window.location.pathname}?ids=${idsToParam(shortlist.map((s) => s.id))}`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => window.prompt('Copy this link:', url));
  }

  const loaded = Boolean(showsData);

  return (
    <div className="app">
      <header className="app__header">
        <div className="app__title">
          Expotential Calendar
          <span className="dim">— global trade show database</span>
        </div>
        <div className="app__header-actions">
          <span className="desktop-only"><ChangelogPanel onShowClick={findShowByName} /></span>
          <button
            type="button"
            className={scope === 'shortlist' ? 'btn-accent btn-accent--on' : 'btn-accent'}
            aria-pressed={scope === 'shortlist'}
            onClick={() => setScope((s) => (s === 'shortlist' ? 'all' : 'shortlist'))}
            title="Shows you marked interested or attending"
          >★ Shortlist ({shortlist.length})</button>
          <button type="button" className="app__add desktop-only" onClick={() => setFormOpen(true)}>+ Add show</button>
        </div>
      </header>

      {scope === 'all' ? (
        <FilterBar
          allShows={allShows}
          filters={filters}
          setFilters={setFilters}
          defaults={INITIAL_FILTERS}
          flags={flags}
          resultCount={filtered.length}
        />
      ) : (
        <div className="scope-banner">
          {scope === 'shortlist' ? (
            <>
              <strong>Shortlist</strong>
              <span>
                {shortlist.length === 0
                  ? 'Nothing here yet. Press ☆ next to a show to add it.'
                  : `${shortlist.length} ${shortlist.length === 1 ? 'show' : 'shows'} marked interested or attending. Filters do not apply here.`}
              </span>
              {shortlist.length > 0 && (
                <button type="button" onClick={copyShortlistLink}>{copied ? 'Link copied' : 'Copy share link'}</button>
              )}
            </>
          ) : (
            <>
              <strong>Shared list</strong>
              <span>
                {loaded
                  ? `${shared.length} ${shared.length === 1 ? 'show' : 'shows'} from a shared link.`
                  : 'Loading…'}
                {loaded && shared.length < sharedIds.length
                  && ` ${sharedIds.length - shared.length} no longer in the calendar.`}
              </span>
            </>
          )}
          <button type="button" onClick={() => setScope('all')}>Open the full calendar</button>
        </div>
      )}

      <div className="app__body">
        <main className="app__main">
          {loadError && <div className="empty" style={{ color: 'var(--red)' }}>Failed to load shows: {loadError}</div>}
          {!loadError && !loaded && <div className="empty">Loading…</div>}
          <StatsBar
            filtered={visible}
            total={allShows.length}
            refreshedAt={showsData?.source_scraped_at}
            view={view}
            setView={setView}
            canCopyLink={scope !== 'shortlist'}
          />
          {loaded && view === 'calendar' && (
            <div className="scroll-pane">
              <CalendarView
                shows={visible}
                flags={flags}
                initialMonth={scope === 'all' && filters.dateFrom ? filters.dateFrom.slice(0, 7) : (visible[0]?.start_date || '').slice(0, 7)}
                onWeekSelect={showWeekInTable}
                onOpen={setOpenId}
              />
            </div>
          )}
          {loaded && view === 'weeks' && (
            <div className="scroll-pane">
              <WeeksView shows={visible} flags={flags} onOpen={setOpenId} onWeekSelect={showWeekInTable} />
            </div>
          )}
          {loaded && view === 'table' && (
            <ShowTable
              shows={visible}
              sort={sort}
              setSort={setSort}
              flags={flags}
              onFlag={cycle}
              onOpen={setOpenId}
              openId={openId}
              resetKey={listKey}
            />
          )}
        </main>
        {openShow && (
          <ShowDetail
            show={openShow}
            pool={allShows}
            flags={flags}
            onFlag={cycle}
            onOpen={setOpenId}
            onClose={closeDetail}
            industryOverrides={industryOverrides}
            onIndustryChange={handleIndustryChange}
            exhibitorJob={exhibitorJobs.jobs?.[openShow.id]}
            exhibitorJobsAvailable={exhibitorJobs.available}
            onRequestExhibitors={exhibitorJobs.request}
            onDownloadExhibitors={exhibitorJobs.download}
          />
        )}
      </div>
      {formOpen && <AddShowForm onClose={() => setFormOpen(false)} onAdded={handleAdded} />}
    </div>
  );
}

export default App;
