import { useEffect, useMemo, useRef } from 'react';
import { formatDateRange, getISOWeek } from '../utils/dateUtils';
import { sourceLabel } from '../utils/sources';
import { otherEditions, overlapping } from '../utils/related';
import { IndustryEditor } from './IndustryEditor';
import { ExhibitorJobButton } from './ExhibitorJobButton';
import { FlagButton } from './FlagButton';

const AUDIENCE = { b2b: 'B2B (trade)', b2c: 'B2C (consumer)', mixed: 'Mixed' };
const MAX_RELATED = 8;

function Field({ label, children }) {
  return (
    <div className="detail__field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function RelatedList({ title, shows, total, onOpen, emptyText }) {
  return (
    <section className="detail__section">
      <h3>{title}{total > 0 && <span className="dimmer"> · {total}</span>}</h3>
      {shows.length === 0 && <div className="hint">{emptyText}</div>}
      {shows.map((s) => (
        <button key={s.id} type="button" className="detail__related" onClick={() => onOpen(s.id)}>
          <span className="detail__related-name">{s.name}</span>
          <span className="dimmer">{formatDateRange(s.start_date, s.end_date)} · {[s.city, s.country].filter(Boolean).join(', ')}</span>
        </button>
      ))}
      {total > shows.length && <div className="hint">and {total - shows.length} more</div>}
    </section>
  );
}

export function ShowDetail({
  show, pool, flags, onFlag, onOpen, onClose,
  industryOverrides, onIndustryChange,
  exhibitorJob, exhibitorJobsAvailable, onRequestExhibitors, onDownloadExhibitors,
}) {
  const closeRef = useRef(null);

  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => { closeRef.current?.focus(); }, [show.id]);

  const editions = useMemo(() => otherEditions(show, pool), [show, pool]);
  const overlaps = useMemo(() => overlapping(show, pool), [show, pool]);
  const sameCountry = overlaps.filter((s) => s.country === show.country);

  const week = show.start_date ? getISOWeek(new Date(`${show.start_date}T00:00:00Z`)) : null;
  const sources = (show.source || '').split('+').filter(Boolean);
  const today = new Date().toISOString().slice(0, 10);
  const ended = (show.end_date || show.start_date || '') < today;

  return (
    <aside className="detail" role="dialog" aria-label={`Details for ${show.name}`}>
      <header className="detail__header">
        <div>
          <h2>{show.name}</h2>
          <div className="detail__sub">
            {formatDateRange(show.start_date, show.end_date)}
            {week && <span className="week-tag">wk {week.week}</span>}
            {ended && <span className="detail__badge">ended</span>}
          </div>
          <div className="detail__sub">{[show.city, show.country].filter(Boolean).join(', ') || '—'}</div>
        </div>
        <button type="button" ref={closeRef} className="detail__close" onClick={onClose} aria-label="Close details">✕</button>
      </header>

      <div className="detail__actions">
        <FlagButton flag={flags[show.id]} onFlag={() => onFlag(show.id)} showLabel />
        {show.website && (
          <a className="detail__link" href={show.website} target="_blank" rel="noopener noreferrer">Official site ↗</a>
        )}
      </div>

      <dl className="detail__fields">
        <Field label="Venue">{show.venue || '—'}</Field>
        <Field label="Audience">{AUDIENCE[show.audience] || '—'}</Field>
        <Field label="Attendees">{show.attendees != null ? show.attendees.toLocaleString() : '—'}</Field>
        <Field label="Exhibitors">{show.exhibitors != null ? show.exhibitors.toLocaleString() : '—'}</Field>
        <Field label="Industry">
          <IndustryEditor show={show} overrides={industryOverrides} onChange={onIndustryChange} />
        </Field>
        {show.source_categories?.length > 0 && (
          <Field label="Source category">{show.source_categories.join(', ')}</Field>
        )}
        {show.notes && <Field label="Notes">{show.notes}</Field>}
        <Field label="Source">
          {sources.map(sourceLabel).join(' + ') || '—'}
          {show.source_url && (
            <> · <a href={show.source_url} target="_blank" rel="noopener noreferrer">listing ↗</a></>
          )}
          {show.scan2lead && <div className="dimmer">Scan2Lead reference show</div>}
        </Field>
        {exhibitorJobsAvailable && (
          <Field label="Exhibitor list">
            <ExhibitorJobButton
              job={exhibitorJob}
              onRequest={() => onRequestExhibitors(show)}
              onDownload={() => onDownloadExhibitors(show.id)}
            />
          </Field>
        )}
      </dl>
      <div className="hint detail__caveat">Dates come from listing sites. Check the official site before booking.</div>

      <RelatedList
        title="Other editions"
        shows={editions.slice(0, MAX_RELATED)}
        total={editions.length}
        onOpen={onOpen}
        emptyText="No other editions in the calendar."
      />
      <RelatedList
        title={`Same dates in ${show.country || 'this country'}`}
        shows={sameCountry.slice(0, MAX_RELATED)}
        total={sameCountry.length}
        onOpen={onOpen}
        emptyText="Nothing else in this country on these dates."
      />
      <div className="hint">{overlaps.length.toLocaleString()} shows worldwide overlap these dates.</div>
    </aside>
  );
}
