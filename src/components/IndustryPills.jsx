import { INDUSTRY_SEGMENTS, INDUSTRY_COLORS } from '../utils/industries';

const SEGMENT_SET = new Set(INDUSTRY_SEGMENTS);
const SHORT = {
  'Industrial / Manufacturing': 'Industrial',
  'Automotive & Transportation': 'Auto & Transport',
  'Construction & Building': 'Construction',
  'Professional Services': 'Prof. Services',
  'Technology & IT': 'Tech & IT',
  'Medical & Pharma': 'Medical',
};

// Read-only industry chips for the list. Editing lives in the detail panel.
export function IndustryPills({ show }) {
  const segments = (show.industry || []).filter((t) => SEGMENT_SET.has(t));
  if (segments.length === 0) return <span className="dimmer">—</span>;
  return segments.map((seg) => {
    const c = INDUSTRY_COLORS[seg];
    return (
      <span
        key={seg}
        className="industry-pill"
        title={seg}
        style={{ background: c.bg, color: c.fg, border: `1px solid ${c.border}`, marginRight: 3 }}
      >
        {SHORT[seg] || seg}
      </span>
    );
  });
}
