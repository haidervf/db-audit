import { sliceLines } from '../lib/copy';
import type { CodeSelection, LineRange } from './CodeView';
import { CopyButton } from './CopyButton';

/** Copy actions of a code panel header. `code` is the original text; the editor's own text has its line endings normalized. */
export function CopyCodeButtons({ code, range, selection }: { code: string; range?: LineRange | null; selection: CodeSelection | null }) {
  const lines = range ? `L${range[0]}${range[1] !== range[0] ? `–${range[1]}` : ''}` : '';
  return (
    // no focus change on mouse down: the text selection in the editor stays as it is
    <span className="row" style={{ gap: 2 }} onMouseDown={(e) => e.preventDefault()}>
      {selection ? (
        <CopyButton key="selection" label="Copy selection" title="Copy the selected text" text={selection.text} testId="copy-partial" />
      ) : range ? (
        <CopyButton key={lines} label={`Copy ${lines}`} title="Copy the highlighted lines" text={() => sliceLines(code, range[0], range[1])} testId="copy-partial" />
      ) : null}
      <CopyButton label="Copy code" title="Copy the whole code" text={code} disabled={!code} testId="copy-code" />
    </span>
  );
}
