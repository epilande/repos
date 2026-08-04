import React, { useState, useEffect, useCallback, useMemo } from "react";
import { render, Box, Text } from "ink";
import { discoverRepos, getRepoName } from "../lib/repos.js";
import { pullRepo, fetchRepo, getRepoStatus } from "../lib/git.js";
import { loadConfig } from "../lib/config.js";
import { isInteractive } from "../lib/tty.js";
import { useParallelRun } from "../hooks/useParallelRun.js";
import { useCommandLifecycle } from "../hooks/useCommandLifecycle.js";
import { Confirm } from "../components/Confirm.js";
import { Divider } from "../components/Divider.js";
import { ResultList } from "../components/RepoList.js";
import { Summary, SummaryRow, ReturnHint } from "../components/Summary.js";
import {
  OperationHeader,
  FindingView,
  ErrorView,
  OperationProgress,
  CancelledNotice,
} from "../components/OperationView.js";
import {
  DEFAULT_CONFIG,
  type UpdateOptions,
  type RepoOperationResult,
} from "../types.js";

interface PullAppProps {
  options: UpdateOptions;
  onComplete?: () => void;
}

type Phase =
  | "finding"
  | "updating"
  | "cancelling"
  | "done"
  | "confirmLiveRun"
  | "cancelled";

interface ResultBuckets {
  updated: RepoOperationResult[];
  upToDate: RepoOperationResult[];
  diverged: RepoOperationResult[];
  skipped: RepoOperationResult[];
  errors: RepoOperationResult[];
}

function bucketResults(results: RepoOperationResult[]): ResultBuckets {
  const buckets: ResultBuckets = {
    updated: [],
    upToDate: [],
    diverged: [],
    skipped: [],
    errors: [],
  };
  for (const r of results) {
    if (r.message === "skipped") buckets.skipped.push(r);
    else if (r.message === "would fail") buckets.diverged.push(r);
    else if (r.message === "up-to-date") buckets.upToDate.push(r);
    else if (r.message === "updated" || r.message === "would update")
      buckets.updated.push(r);
    else if (!r.success) buckets.errors.push(r);
  }
  return buckets;
}

function PullResults({
  buckets,
  showAll,
}: {
  buckets: ResultBuckets;
  showAll: boolean;
}) {
  const maxShow = showAll ? 100 : 8;

  return (
    <Box flexDirection="column">
      <ResultList
        results={buckets.updated}
        maxShow={maxShow}
        title="Updated"
        titleColor="green"
        columnar
        failureColor="yellow"
      />

      {buckets.upToDate.length > 0 && (
        <Box flexDirection="column" marginBottom={1}>
          <Text color="green">
            Already up-to-date: {buckets.upToDate.length} repos
          </Text>
          {showAll && (
            <ResultList
              results={buckets.upToDate}
              maxShow={20}
              columnar
              failureColor="yellow"
            />
          )}
        </Box>
      )}

      <ResultList
        results={buckets.diverged}
        maxShow={maxShow}
        title="Diverged"
        titleColor="yellow"
        columnar
        failureColor="yellow"
      />

      <ResultList
        results={buckets.skipped}
        maxShow={maxShow}
        title="Skipped"
        titleColor="yellow"
        columnar
        failureColor="yellow"
      />

      <ResultList
        results={buckets.errors}
        maxShow={maxShow}
        title="Errors"
        titleColor="red"
        columnar
        failureColor="yellow"
      />
    </Box>
  );
}

export function PullApp({ options, onComplete }: PullAppProps) {
  const [phase, setPhase] = useState<Phase>("finding");
  const [repos, setRepos] = useState<string[]>([]);
  const [reposToUpdate, setReposToUpdate] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [startTime, setStartTime] = useState(Date.now());
  const [parallel, setParallel] = useState(DEFAULT_CONFIG.parallel);
  const [isDryRun, setIsDryRun] = useState(options.dryRun ?? false);
  const pullRun = useParallelRun<RepoOperationResult>();

  const { run, isCancelRequested, isMounted, requestCancel, resetCancel } =
    pullRun;
  const results = pullRun.results;

  const runLiveUpdate = useCallback(
    async (repoPaths: string[], concurrency: number) => {
      try {
        const { cancelled } = await run(
          repoPaths,
          (repoPath) => pullRepo(repoPath),
          concurrency,
        );
        if (!isMounted()) return;
        setPhase(cancelled ? "cancelled" : "done");
      } catch (err) {
        if (!isMounted()) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhase("done");
      }
    },
    [run, isMounted],
  );

  useEffect(() => {
    async function runUpdate() {
      try {
        const config = await loadConfig();
        const concurrency =
          options.parallel ?? config.parallel ?? DEFAULT_CONFIG.parallel;
        if (!isMounted()) return;
        setParallel(concurrency);

        const repoPaths = await discoverRepos({
          basePath: options.basePath,
          filter: options.filter,
        });
        if (!isMounted()) return;
        setRepos(repoPaths);

        if (isCancelRequested()) {
          setPhase("cancelled");
          return;
        }

        setPhase("updating");

        if (options.dryRun) {
          const needsUpdate: string[] = [];
          const { cancelled } = await run(
            repoPaths,
            async (repoPath) => {
              const name = getRepoName(repoPath);

              await fetchRepo(repoPath);
              const status = await getRepoStatus(repoPath);

              if (!status.hasUpstream) {
                return {
                  name,
                  success: false,
                  message: "skipped",
                  error: "No upstream configured",
                };
              }
              if (status.behind > 0 && status.ahead > 0) {
                return {
                  name,
                  success: false,
                  message: "would fail",
                  error: `diverged: ${status.ahead} ahead, ${status.behind} behind`,
                };
              }
              if (status.behind > 0) {
                needsUpdate.push(repoPath);
                return {
                  name,
                  success: true,
                  message: "would update",
                  details: `${status.behind} commit(s) behind`,
                };
              }
              return { name, success: true, message: "up-to-date" };
            },
            concurrency,
          );
          if (!isMounted()) return;
          setReposToUpdate(needsUpdate);

          if (cancelled) {
            setPhase("cancelled");
            return;
          }

          if (options.interactive && needsUpdate.length > 0) {
            setPhase("confirmLiveRun");
          } else {
            setPhase("done");
          }
        } else {
          await runLiveUpdate(repoPaths, concurrency);
        }
      } catch (err) {
        if (!isMounted()) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhase("done");
      }
    }

    runUpdate();
  }, [options, run, runLiveUpdate, isCancelRequested, isMounted]);

  const handleProceedWithLiveRun = useCallback(() => {
    resetCancel();
    setError(null);
    setStartTime(Date.now());
    setIsDryRun(false);
    setPhase("updating");
    runLiveUpdate(reposToUpdate, parallel);
  }, [resetCancel, reposToUpdate, parallel, runLiveUpdate]);

  const handleCancelLiveRun = useCallback(() => {
    if (onComplete) {
      onComplete();
    } else {
      setPhase("done");
    }
  }, [onComplete]);

  const cancel = useCallback(() => {
    requestCancel();
    setPhase((p) => (p === "finding" || p === "updating" ? "cancelling" : p));
  }, [requestCancel]);

  useCommandLifecycle({
    canCancel: phase === "finding" || phase === "updating",
    isDone: phase === "done" || phase === "cancelled",
    onCancel: cancel,
    onComplete,
  });

  const buckets = useMemo(() => bucketResults(results), [results]);

  if (error) {
    return <ErrorView error={error} showReturnHint={!!onComplete} />;
  }

  if (phase === "finding" || (phase === "cancelling" && repos.length === 0)) {
    return <FindingView cancelling={phase === "cancelling"} />;
  }

  const updated = buckets.updated.length;
  const upToDate = buckets.upToDate.length;
  const diverged = buckets.diverged.length;
  const skipped = buckets.skipped.length;
  const errors = buckets.errors.length;
  const duration = Math.round((Date.now() - startTime) / 1000);

  const showingDryRunResults = isDryRun || phase === "confirmLiveRun";

  return (
    <Box flexDirection="column" padding={1}>
      <OperationHeader
        title={
          showingDryRunResults
            ? "Update Check (Dry Run)"
            : "Updating Repositories"
        }
        repoCount={repos.length}
        parallel={parallel}
      />

      {(phase === "updating" || phase === "cancelling") && (
        <OperationProgress
          progress={pullRun.progress}
          cancelling={phase === "cancelling"}
        />
      )}

      {(phase === "updating" || phase === "cancelling") &&
        !options.quiet &&
        results.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Divider marginTop={0} marginBottom={1} />
            <PullResults buckets={buckets} showAll={false} />
          </Box>
        )}

      {(phase === "done" ||
        phase === "confirmLiveRun" ||
        phase === "cancelled") &&
        !options.quiet && <PullResults buckets={buckets} showAll={true} />}

      {phase === "confirmLiveRun" && (
        <Box flexDirection="column">
          <Summary>
            <SummaryRow label="Repositories processed" value={repos.length} />
            {updated > 0 && (
              <SummaryRow label="Would update" value={updated} color="green" />
            )}
            <SummaryRow label="Already up-to-date" value={upToDate} />
            {diverged > 0 && (
              <SummaryRow label="Diverged" value={diverged} color="yellow" />
            )}
            {skipped > 0 && (
              <SummaryRow label="Skipped" value={skipped} color="yellow" />
            )}
          </Summary>
          <Box marginTop={1}>
            <Confirm
              message="Would you like to proceed with the actual update?"
              onConfirm={handleProceedWithLiveRun}
              onCancel={handleCancelLiveRun}
              defaultValue={true}
            />
          </Box>
        </Box>
      )}

      {(phase === "done" || phase === "cancelled") && (
        <Summary title={phase === "cancelled" ? "Cancelled" : "Summary"}>
          <SummaryRow label="Repositories processed" value={results.length} />
          {updated > 0 && (
            <SummaryRow
              label={isDryRun ? "Would update" : "Updated"}
              value={updated}
              color="green"
            />
          )}
          <SummaryRow label="Already up-to-date" value={upToDate} />
          {diverged > 0 && (
            <SummaryRow label="Diverged" value={diverged} color="yellow" />
          )}
          {skipped > 0 && (
            <SummaryRow label="Skipped" value={skipped} color="yellow" />
          )}
          {errors > 0 && (
            <SummaryRow label="Errors" value={errors} color="red" />
          )}
          {phase === "cancelled" && repos.length - results.length > 0 && (
            <SummaryRow
              label="Not processed"
              value={repos.length - results.length}
              color="yellow"
            />
          )}
          <SummaryRow label="Duration" value={`${duration}s`} dimColor />
        </Summary>
      )}

      {phase === "cancelled" && (
        <CancelledNotice processed={results.length} total={repos.length} />
      )}

      {phase === "done" && isDryRun && (
        <Box marginTop={1}>
          <Text color={updated > 0 || diverged > 0 ? "yellow" : "green"}>
            {updated > 0
              ? "Run without --dry-run to actually update."
              : diverged > 0
                ? "Some repositories have diverged and cannot be fast-forwarded."
                : "✓ All repositories are already up-to-date!"}
          </Text>
        </Box>
      )}

      {(phase === "done" || phase === "cancelled") && (
        <ReturnHint visible={!!onComplete} />
      )}
    </Box>
  );
}

export async function runPull(options: UpdateOptions): Promise<void> {
  if (!isInteractive()) {
    const { ciPull } = await import("../lib/ci.js");
    await ciPull(options);
    return;
  }
  const { waitUntilExit } = render(<PullApp options={options} />);
  await waitUntilExit();
}
