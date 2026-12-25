import { useCallback, useRef, useState } from "react";
import type { MouseEvent } from "react";
import type { AnyClip } from "../types";

export function useClipboardSelection() {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selection, setSelection] = useState<Set<number>>(new Set());

  const selectedIdRef = useRef<number | null>(selectedId);
  const selectionRef = useRef<Set<number>>(selection);
  selectedIdRef.current = selectedId;
  selectionRef.current = selection;

  const clearSelection = useCallback(() => {
    setSelection(new Set());
    setSelectedId(null);
  }, []);

  const selectOnly = useCallback((id: number) => {
    setSelection(new Set([id]));
    setSelectedId(id);
  }, []);

  const selectAll = useCallback((ids: number[]) => {
    setSelection(new Set(ids));
    setSelectedId(ids[0] ?? null);
  }, []);

  const handleSelect = useCallback((id: number, e: MouseEvent, list: AnyClip[]) => {
    const isMulti = e.ctrlKey || e.metaKey;
    const isShift = e.shiftKey;
    const curSelected = selectedIdRef.current;
    const curSet = selectionRef.current;

    if (isShift && curSelected !== null) {
      const idxA = list.findIndex((c) => c.id === curSelected);
      const idxB = list.findIndex((c) => c.id === id);
      if (idxA !== -1 && idxB !== -1) {
        const start = Math.min(idxA, idxB);
        const end = Math.max(idxA, idxB);
        setSelection(new Set(list.slice(start, end + 1).map((c) => c.id)));
      }
      return;
    }

    if (isMulti) {
      const next = new Set(curSet);
      if (next.has(id)) {
        next.delete(id);
        setSelection(next);
        if (curSelected === id) {
          setSelectedId(list.find((item) => next.has(item.id))?.id ?? null);
        }
      } else {
        next.add(id);
        setSelection(next);
        setSelectedId(id);
      }
      return;
    }

    if (curSet.size === 1 && curSet.has(id)) {
      setSelection(new Set());
      setSelectedId(null);
      return;
    }
    setSelection(new Set([id]));
    setSelectedId(id);
  }, []);

  return {
    selectedId,
    selection,
    clearSelection,
    selectOnly,
    selectAll,
    handleSelect,
  };
}
