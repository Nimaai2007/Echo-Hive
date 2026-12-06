import { useEffect, useMemo, useRef } from 'react';

/**
 * Tracks IDs already rendered for a given context key (e.g., chat session ID).
 * Switching keys or initial hydration seeds existing IDs silently so historical
 * entries never trigger entrance animations; only newly arriving IDs are returned.
 */
export function useSeenIds(
  contextKey: string | null | undefined,
  ids: string[],
  options: { animatePendingArrival?: boolean } = {},
): Set<string> {
  const { animatePendingArrival = false } = options;
  const seenRef = useRef<Set<string>>(new Set());
  const prevKeyRef = useRef<string | null | undefined>(contextKey);
  const initializedRef = useRef(false);

  const newIds = useMemo(() => {
    const keyChanged = prevKeyRef.current !== contextKey;
    if (!initializedRef.current || keyChanged) {
      if (keyChanged && animatePendingArrival) {
        return new Set(ids);
      }
      return new Set<string>();
    }
    const fresh = new Set<string>();
    for (const id of ids) {
      if (!seenRef.current.has(id)) {
        fresh.add(id);
      }
    }
    return fresh;
  }, [contextKey, ids, animatePendingArrival]);

  useEffect(() => {
    const keyChanged = prevKeyRef.current !== contextKey;
    prevKeyRef.current = contextKey;
    initializedRef.current = true;

    if (keyChanged) {
      seenRef.current = new Set(ids);
      return;
    }

    for (const id of ids) {
      seenRef.current.add(id);
    }
  }, [contextKey, ids]);

  return newIds;
}
