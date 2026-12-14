import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CopyFormat, CopySection } from '../lib/copy';
import { readStored, writeStored } from '../lib/storage';
import { CopyButton } from './CopyButton';
import { Icon } from './Icon';
import { Segmented } from './ui';

const FORMAT_KEY = 'copyFormat';
const MARGIN = 8;
/** below this height the popover opens on the other side of the button if there is more room */
const MIN_HEIGHT = 280;

/** Under the button, right-aligned with it, always inside the viewport. */
function popoverStyle(button: DOMRect, width: number): CSSProperties {
  const left = Math.max(MARGIN, Math.min(button.right - width, window.innerWidth - width - MARGIN));
  const below = window.innerHeight - button.bottom - 4 - MARGIN;
  const above = button.top - 4 - MARGIN;
  if (below < MIN_HEIGHT && above > below) return { left, bottom: window.innerHeight - button.top + 4, maxHeight: above };
  return { left, top: button.bottom + 4, maxHeight: below };
}

/**
 * "Copy" button with a popover to choose sections and the format (remembered). `render` must build the text synchronously
 * from loaded data: browsers only allow clipboard access during the click.
 */
export function CopyMenu({
  sections,
  render,
  label = 'Copy',
  title = 'Copy sections',
  disabled,
  status,
  copyNote,
  onOpenChange,
}: {
  sections: CopySection[];
  render: (ids: string[], format: CopyFormat) => string;
  /** text of the button */
  label?: string;
  /** tooltip of the button and name of the popover */
  title?: string;
  disabled?: boolean;
  /** shown above the sections, e.g. loading progress; nothing can be copied while `sections` is empty */
  status?: ReactNode;
  /** added to the label of a copy button for the sections it copies, e.g. "(38 of 40)" */
  copyNote?: (ids: string[]) => string;
  /** for data that is only loaded while the popover is open; must be stable */
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<CopyFormat>(() => (readStored(FORMAT_KEY) === 'sql' ? 'sql' : 'markdown'));
  // the cleared ones are kept, so a section that appears later starts ticked
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [style, setStyle] = useState<CSSProperties>();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const id = useId();
  const shown = open && !disabled;

  useEffect(() => {
    if (!shown) return;
    onOpenChange?.(true);
    return () => onOpenChange?.(false);
  }, [shown, onOpenChange]);

  useEffect(() => {
    if (!shown) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [shown]);

  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      if (button.current && popover.current) setStyle(popoverStyle(button.current.getBoundingClientRect(), popover.current.offsetWidth));
    };
    const onScroll = (e: Event) => {
      if (!popover.current?.contains(e.target as Node)) place();
    };
    place();
    window.addEventListener('resize', place);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [shown]);

  const all = sections.map((s) => s.id);
  const selected = all.filter((s) => !off.has(s));
  const toggle = (s: string) => {
    const next = new Set(off);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    setOff(next);
  };
  const withNote = (text: string, ids: string[]) => {
    const note = ids.length ? copyNote?.(ids) : undefined;
    return note ? `${text} ${note}` : text;
  };
  const changeFormat = (f: CopyFormat) => {
    setFormat(f);
    writeStored(FORMAT_KEY, f);
  };

  return (
    <div ref={root}>
      <button
        ref={button}
        type="button"
        className="btn btn-sm"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={shown}
        aria-controls={shown ? id : undefined}
        data-testid="copy-menu-button"
      >
        <Icon name="copy" size={13} /> {label}
      </button>
      {shown ? (
        <div ref={popover} id={id} className="menu copy-menu" style={style} role="dialog" aria-label={title} data-testid="copy-menu">
          <div className="copy-menu-bar">
            <Segmented<CopyFormat>
              label="Format"
              value={format}
              onChange={changeFormat}
              options={[
                { value: 'markdown', label: 'Markdown' },
                { value: 'sql', label: 'SQL' },
              ]}
            />
            <span className="spacer" />
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setOff(new Set())} disabled={!all.length}>
              Select all
            </button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setOff(new Set(all))} disabled={!all.length}>
              Clear
            </button>
          </div>
          {status}
          <div className="copy-menu-sections" role="group" aria-label="Sections">
            {sections.map((s) => (
              <label key={s.id} className="check">
                <input type="checkbox" checked={!off.has(s.id)} onChange={() => toggle(s.id)} data-testid={`copy-section-${s.id}`} />
                <span>
                  {s.label}
                  {s.note ? (
                    <span className="xsmall muted" style={{ display: 'block' }}>
                      {s.note}
                    </span>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
          <div className="copy-menu-bar">
            <CopyButton
              label={withNote('Copy selected', selected)}
              title="Copy the ticked sections"
              className="btn btn-sm btn-primary"
              text={() => render(selected, format)}
              disabled={!selected.length}
              testId="copy-selected"
            />
            <CopyButton
              label={withNote('Copy all', all)}
              title="Copy every section"
              className="btn btn-sm"
              text={() => render(all, format)}
              disabled={!all.length}
              testId="copy-all"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
