import { useState, useEffect, useRef, useCallback } from "react";
import { runParallel } from "../lib/repos.js";

export interface ProgressState {
  completed: number;
  total: number;
}

export interface ParallelRun<T> {
  results: T[];
  setResults: (results: T[]) => void;
  progress: ProgressState;
  /**
   * Runs `operation` over `items` and resolves once every item settled or a
   * cancel was requested.
   *
   * Cancellation is sticky: `run` never resets the cancel flag, so a cancel
   * requested before (or during) a run keeps applying to it. Callers starting a
   * second run after a cancel must call `resetCancel` themselves, right before
   * calling `run`. Resetting inside `run` would swallow a cancel that arrived
   * between the caller's `isCancelRequested` check and the run starting.
   */
  run: <U>(
    items: U[],
    operation: (item: U, index: number) => Promise<T | null>,
    concurrency: number,
  ) => Promise<{ results: T[]; cancelled: boolean }>;
  /** Requests cancellation. Sticky until `resetCancel` is called. */
  requestCancel: () => void;
  /** Clears a requested cancel. Call before starting a follow-up run. */
  resetCancel: () => void;
  isCancelRequested: () => boolean;
  isMounted: () => boolean;
}

export function useParallelRun<T>(): ParallelRun<T> {
  const [results, setResults] = useState<T[]>([]);
  const [progress, setProgress] = useState<ProgressState>({
    completed: 0,
    total: 0,
  });
  const cancelRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const safeSetResults = useCallback((next: T[]) => {
    if (mountedRef.current) setResults(next);
  }, []);

  const run = useCallback(
    async <U>(
      items: U[],
      operation: (item: U, index: number) => Promise<T | null>,
      concurrency: number,
    ): Promise<{ results: T[]; cancelled: boolean }> => {
      const slots: (T | null | undefined)[] = [];
      const compact = () => slots.filter((r): r is T => r != null);

      if (mountedRef.current) {
        setResults([]);
        setProgress({ completed: 0, total: items.length });
      }

      const { cancelled } = await runParallel(
        items,
        async (item, index) => {
          const result = await operation(item, index);
          slots[index] = result;
          return result;
        },
        concurrency,
        (completed, total) => {
          if (!mountedRef.current) return;
          setProgress({ completed, total });
          setResults(compact());
        },
        () => cancelRef.current,
      );

      const finalResults = compact();
      if (mountedRef.current) {
        setResults(finalResults);
      }
      return { results: finalResults, cancelled };
    },
    [],
  );

  const requestCancel = useCallback(() => {
    cancelRef.current = true;
  }, []);

  const resetCancel = useCallback(() => {
    cancelRef.current = false;
  }, []);

  const isCancelRequested = useCallback(() => cancelRef.current, []);

  const isMounted = useCallback(() => mountedRef.current, []);

  return {
    results,
    setResults: safeSetResults,
    progress,
    run,
    requestCancel,
    resetCancel,
    isCancelRequested,
    isMounted,
  };
}
