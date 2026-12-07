const GLYPH = { interested: '★', attending: '✓', skip: '✕' };
const LABEL = { interested: 'Interested', attending: 'Attending', skip: 'Skip' };
const NEXT = { '': 'interested', interested: 'attending', attending: 'skip', skip: 'none' };

// Cycles none → interested → attending → skip. Interested and attending
// shows make up the shortlist.
export function FlagButton({ flag, onFlag, showLabel = false }) {
  const state = flag?.state || '';
  const by = flag?.by ? ` (by ${flag.by})` : '';
  const title = state
    ? `${LABEL[state]}${by} — click for: ${NEXT[state]}`
    : 'Add to shortlist';
  return (
    <button
      type="button"
      className={'flag-btn' + (showLabel ? ' flag-btn--labelled' : '')}
      data-state={state}
      aria-label={title}
      title={title}
      onClick={(e) => { e.stopPropagation(); onFlag(); }}
    >
      {state ? GLYPH[state] : '☆'}{showLabel && <span> {state ? LABEL[state] : 'Add to shortlist'}</span>}
    </button>
  );
}
