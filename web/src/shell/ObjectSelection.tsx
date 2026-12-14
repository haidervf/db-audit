import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { objectKey, type ObjectId } from '../lib/selection';

type Selected = ReadonlyMap<string, ObjectId>;

interface SelectionCtx {
  /** by objectKey */
  selected: Selected;
  select: (objects: readonly ObjectId[], on: boolean) => void;
  clear: () => void;
}

const NONE: Selected = new Map();
const Ctx = createContext<SelectionCtx>({ selected: NONE, select: () => undefined, clear: () => undefined });

export function useObjectSelection(): SelectionCtx {
  return useContext(Ctx);
}

/** Objects ticked in the object lists, across kinds and filters. In memory only; another connection starts empty. */
export function ObjectSelectionProvider({ connId, children }: { connId: string | null; children: ReactNode }) {
  const [state, setState] = useState({ connId, selected: NONE });
  if (state.connId !== connId) setState({ connId, selected: NONE });

  const select = useCallback((objects: readonly ObjectId[], on: boolean) => {
    setState((s) => {
      const selected = new Map(s.selected);
      for (const { kind, schema, name } of objects) {
        const key = objectKey({ kind, schema, name });
        if (on) selected.set(key, { kind, schema, name });
        else selected.delete(key);
      }
      return { ...s, selected };
    });
  }, []);
  const clear = useCallback(() => setState((s) => ({ ...s, selected: NONE })), []);
  const value = useMemo(() => ({ selected: state.selected, select, clear }), [state.selected, select, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
