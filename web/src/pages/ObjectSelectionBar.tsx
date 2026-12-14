import { useCallback, useMemo, useState } from 'react';
import { errorMessage } from '../api/client';
import { useObjectDetails } from '../api/hooks';
import type { ObjectKind, ObjectSummaryView } from '../api/types';
import { CopyMenu } from '../components/CopyMenu';
import { refLabel } from '../components/ObjectChip';
import { Badge, Callout } from '../components/ui';
import { objectSections, renderObjects, unionSections } from '../lib/copy';
import { fmtNumber } from '../lib/format';
import { KIND_META } from '../lib/kinds';
import { compareObjects, kindBreakdown, objectKey } from '../lib/selection';
import { endpointLabel, useCurrentConnection } from '../shell/connection';
import { useObjectSelection } from '../shell/ObjectSelection';

/** Most objects in one copy. */
const MAX_OBJECTS = 200;

/* The cells read the selection themselves, so a tick does not render the whole list again. */

export function SelectCell({ o }: { o: ObjectSummaryView }) {
  const { selected, select } = useObjectSelection();
  return (
    <label className="check" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" checked={selected.has(objectKey(o))} onChange={(e) => select([o], e.target.checked)} aria-label={`Select ${refLabel(o)}`} data-testid="select-object" />
    </label>
  );
}

/** Ticks or clears the rows that match the current filter; the rest of the selection stays. */
export function SelectAllCell({ kind, rows }: { kind: ObjectKind; rows: ObjectSummaryView[] }) {
  const { selected, select } = useObjectSelection();
  const n = rows.filter((o) => selected.has(objectKey(o))).length;
  const all = n > 0 && n === rows.length;
  const label = `Select all ${rows.length} listed ${KIND_META[kind].plural.toLowerCase()}`;
  return (
    <label className="check" title={label}>
      <input
        type="checkbox"
        ref={(el) => {
          if (el) el.indeterminate = n > 0 && !all;
        }}
        checked={all}
        onChange={() => select(rows, !all)}
        disabled={!rows.length}
        aria-label={label}
        data-testid="select-all"
      />
    </label>
  );
}

/** What is selected in all lists of the connection, with the copy menu. `rows`: the rows of the list on this page. */
export function SelectionBar({ connId, rows }: { connId: string; rows: ObjectSummaryView[] }) {
  const { selected, clear } = useObjectSelection();
  const { connection } = useCurrentConnection();
  const [menuOpen, setMenuOpen] = useState(false);
  const objects = useMemo(() => [...selected.values()].sort(compareObjects), [selected]);
  const hidden = useMemo(() => objects.length - rows.filter((o) => selected.has(objectKey(o))).length, [objects, rows, selected]);
  const { loaded, failed, done, loading, retry } = useObjectDetails(connId, objects, menuOpen);
  const perObject = useMemo(() => (loading ? [] : loaded.map(objectSections)), [loading, loaded]);
  const sections = useMemo(() => unionSections(perObject), [perObject]);
  const copyNote = useCallback(
    (ids: string[]) => {
      const n = perObject.filter((list) => list.some((s) => ids.includes(s.id))).length;
      return n < objects.length ? `(${n} of ${objects.length})` : '';
    },
    [perObject, objects],
  );

  if (!objects.length) return null;
  const tooMany = objects.length > MAX_OBJECTS;

  const status = loading ? (
    <div className="copy-menu-status" data-testid="copy-loading">
      <span className="small">
        Loading {done} of {objects.length}
      </span>
      <div className="progress" role="progressbar" aria-label="Loading the selected objects" aria-valuemin={0} aria-valuemax={objects.length} aria-valuenow={done}>
        <div style={{ width: `${(done / objects.length) * 100}%` }} />
      </div>
    </div>
  ) : failed.length ? (
    <div className="copy-menu-status" data-testid="copy-failed">
      <Callout
        tone="danger"
        title={`${failed.length} of ${objects.length} could not be loaded`}
        action={
          <button type="button" className="btn btn-sm" onClick={retry} data-testid="copy-retry">
            Retry
          </button>
        }
      />
      <div className="copy-menu-failed small">
        {failed.map(({ object, error }) => (
          <div key={objectKey(object)}>
            <span className="mono">{refLabel(object)}</span>: {errorMessage(error)}
          </div>
        ))}
      </div>
    </div>
  ) : null;

  return (
    <div className="selection-bar" role="region" aria-label="Selected objects" data-testid="selection-bar">
      <span role="status">
        <strong>{fmtNumber(objects.length)} selected</strong>: {kindBreakdown(objects)}
      </span>
      {hidden ? (
        <Badge tone="info" title="Ticked in another list or outside the current filter. They are copied too.">
          {hidden === objects.length ? 'none in this list' : `${fmtNumber(hidden)} not in this list`}
        </Badge>
      ) : null}
      {tooMany ? (
        <Badge tone="warn">Too many to copy: the limit is {MAX_OBJECTS} objects</Badge>
      ) : null}
      <div className="row" style={{ flex: 'none', marginLeft: 'auto' }}>
        <CopyMenu
          sections={sections}
          render={(ids, format) => renderObjects(loaded, ids, format, { connectionLabel: connection ? endpointLabel(connection) : undefined })}
          title={tooMany ? `One copy can hold at most ${MAX_OBJECTS} objects` : 'Copy the selected objects'}
          disabled={tooMany}
          status={status}
          copyNote={copyNote}
          onOpenChange={setMenuOpen}
        />
        <button type="button" className="btn btn-ghost btn-sm" onClick={clear} data-testid="selection-clear">
          Clear
        </button>
      </div>
    </div>
  );
}
