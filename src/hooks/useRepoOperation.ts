import { useState, useEffect, useRef, useCallback } from "react";
import { discoverRepos } from "../lib/repos.js";
import { loadConfig } from "../lib/config.js";
import { DEFAULT_CONFIG, type ReposConfig } from "../types.js";
import { useParallelRun, type ProgressState } from "./useParallelRun.js";

export type OperationPhase =
  | "finding"
  | "running"
  | "cancelling"
  | "done"
  | "cancelled";

interface UseRepoOperationConfig<T> {
  basePath?: string;
  filter?: string;
  parallel?: number;
  validate?: () => string | null;
  operation: (repoPath: string, config: ReposConfig) => Promise<T | null>;
}

interface RepoOperationState<T> {
  phase: OperationPhase;
  repos: string[];
  results: T[];
  progress: ProgressState;
  error: string | null;
  parallel: number;
  config: ReposConfig | null;
  startTime: number;
  cancel: () => void;
}

export function useRepoOperation<T>({
  basePath,
  filter,
  parallel: parallelOverride,
  validate,
  operation,
}: UseRepoOperationConfig<T>): RepoOperationState<T> {
  const [phase, setPhase] = useState<OperationPhase>("finding");
  const [repos, setRepos] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [parallel, setParallel] = useState(DEFAULT_CONFIG.parallel);
  const [config, setConfig] = useState<ReposConfig | null>(null);
  const [startTime] = useState(Date.now());
  const parallelRun = useParallelRun<T>();

  const operationRef = useRef(operation);
  operationRef.current = operation;
  const validateRef = useRef(validate);
  validateRef.current = validate;
  const { run, isCancelRequested, isMounted, requestCancel } = parallelRun;

  useEffect(() => {
    async function runOperation() {
      try {
        const validationError = validateRef.current?.();
        if (validationError) {
          setError(validationError);
          setPhase("done");
          return;
        }

        const loadedConfig = await loadConfig();
        const concurrency =
          parallelOverride ?? loadedConfig.parallel ?? DEFAULT_CONFIG.parallel;
        if (!isMounted()) return;
        setConfig(loadedConfig);
        setParallel(concurrency);

        const repoPaths = await discoverRepos({ basePath, filter });
        if (!isMounted()) return;
        setRepos(repoPaths);

        if (isCancelRequested()) {
          setPhase("cancelled");
          return;
        }

        setPhase("running");

        const { cancelled } = await run(
          repoPaths,
          (repoPath) => operationRef.current(repoPath, loadedConfig),
          concurrency,
        );
        if (!isMounted()) return;
        setPhase(cancelled ? "cancelled" : "done");
      } catch (err) {
        if (!isMounted()) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhase("done");
      }
    }

    runOperation();
  }, [basePath, filter, parallelOverride, run, isCancelRequested, isMounted]);

  const cancel = useCallback(() => {
    requestCancel();
    setPhase((p) => (p === "finding" || p === "running" ? "cancelling" : p));
  }, [requestCancel]);

  return {
    phase,
    repos,
    results: parallelRun.results,
    progress: parallelRun.progress,
    error,
    parallel,
    config,
    startTime,
    cancel,
  };
}
