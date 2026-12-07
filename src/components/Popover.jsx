import { useEffect, useRef, useState } from 'react';

// A button that opens a panel below it. Closes on outside click or Escape.
// On phones the panel is styled as a bottom sheet (see App.css).
export function Popover({ label, active = false, align = 'left', children, title }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    function onDown(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    function onKey(e) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="popover" ref={ref}>
      <button
        type="button"
        className={'popover__button' + (active ? ' popover__button--active' : '')}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={title}
        onClick={() => setOpen((o) => !o)}
      >
        {label} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <>
          <div className="popover__scrim" onClick={() => setOpen(false)} />
          <div className={`popover__panel popover__panel--${align}`} role="dialog" aria-label={typeof label === 'string' ? label : undefined}>
            {typeof children === 'function' ? children(() => setOpen(false)) : children}
            <button type="button" className="popover__done" onClick={() => setOpen(false)}>Done</button>
          </div>
        </>
      )}
    </div>
  );
}
