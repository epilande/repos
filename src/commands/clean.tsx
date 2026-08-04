import React, { useState, useEffect, useCallback, useMemo } from "react";
import { render, Box, Text } from "ink";
import { discoverRepos, getAllRepoStatuses } from "../lib/repos.js";
import { cleanRepo } from "../lib/git.js";
import { isInteractive } from "../lib/tty.js";
import { useParallelRun } from "../hooks/useParallelRun.js";
import { useCommandLifecycle } from "../hooks/useCommandLifecycle.js";
import { Confirm } from "../components/Confirm.js";
import { RepoList, ResultList } from "../components/RepoList.js";
import { Divider } from "../components/Divider.js";
import { Summary, SummaryRow, ReturnHint } from "../components/Summary.js";
import {
  FindingView,
  ErrorView,
  OperationProgress,
  CancelledNotice,
} from "../components/OperationView.js";
import type {
  CleanupOptions,
  RepoStatus,
  RepoOperationResult,
} from "../types.js";

interface CleanAppProps {
  options: CleanupOptions;
  onComplete?: () => void;
}

type Phase =
  | "finding"
  | "confirming"
  | "cleaning"
  | "cancelling"
  | "done"
  | "confirmLiveRun"
  | "cancelled";

export function CleanApp({ options, onComplete }: CleanAppProps) {
  const [phase, setPhase] = useState<Phase>("finding");
  const [dirtyRepos, setDirtyRepos] = useState<RepoStatus[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [startTime, setStartTime] = useState(Date.now());
  const [isDryRun, setIsDryRun] = useState(options.dryRun ?? false);
  const cleanRun = useParallelRun<RepoOperationResult>();

  const { run, isCancelRequested, isMounted, requestCancel, resetCancel } =
    cleanRun;
  const results = cleanRun.results;

  const runCleanup = useCallback(
    async (repos: RepoStatus[]) => {
      try {
        const { cancelled } = await run(
          repos,
          (repo) => cleanRepo(repo.path, options.all),
          1,
        );
        if (!isMounted()) return;
        setPhase(cancelled ? "cancelled" : "done");
      } catch (err) {
        if (!isMounted()) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhase("done");
      }
    },
    [run, isMounted, options.all],
  );

  useEffect(() => {
    async function findDirtyRepos() {
      try {
        const repoPaths = await discoverRepos({
          basePath: options.basePath,
          filter: options.filter,
        });

        const statuses = await getAllRepoStatuses(repoPaths);
        if (!isMounted()) return;

        const dirty = statuses.filter((s) => {
          if (s.modified > 0 || s.staged > 0 || s.deleted > 0) return true;
          if (options.all && s.untracked > 0) return true;
          return false;
        });

        if (isCancelRequested()) {
          setDirtyRepos(dirty);
          setPhase("cancelled");
          return;
        }

        if (dirty.length === 0) {
          setDirtyRepos([]);
          setPhase("done");
          return;
        }

        setDirtyRepos(dirty);

        if (options.dryRun) {
          if (options.interactive) {
            setPhase("confirmLiveRun");
          } else {
            setPhase("done");
          }
        } else if (options.force) {
          setPhase("cleaning");
          await runCleanup(dirty);
        } else if (!isInteractive()) {
          setError(
            "Cannot confirm destructive operation in non-interactive mode. Use --force to skip confirmation or --dry-run to preview.",
          );
          setPhase("done");
        } else {
          setPhase("confirming");
        }
      } catch (err) {
        if (!isMounted()) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhase("done");
      }
    }

    findDirtyRepos();
  }, [options, runCleanup, isCancelRequested, isMounted]);

  const handleConfirm = useCallback(() => {
    resetCancel();
    setPhase("cleaning");
    runCleanup(dirtyRepos);
  }, [resetCancel, runCleanup, dirtyRepos]);

  const handleCancel = useCallback(() => {
    if (onComplete) {
      onComplete();
    } else {
      setPhase("cancelled");
    }
  }, [onComplete]);

  const handleProceedWithLiveRun = useCallback(() => {
    resetCancel();
    setError(null);
    setStartTime(Date.now());
    setIsDryRun(false);
    if (options.force) {
      setPhase("cleaning");
      runCleanup(dirtyRepos);
    } else {
      setPhase("confirming");
    }
  }, [resetCancel, options.force, runCleanup, dirtyRepos]);

  const handleCancelLiveRun = useCallback(() => {
    if (onComplete) {
      onComplete();
    } else {
      setPhase("done");
    }
  }, [onComplete]);

  const cancel = useCallback(() => {
    requestCancel();
    setPhase((p) => (p === "finding" || p === "cleaning" ? "cancelling" : p));
  }, [requestCancel]);

  useCommandLifecycle({
    canCancel: phase === "finding" || phase === "cleaning",
    isDone: phase === "done" || phase === "cancelled",
    onCancel: cancel,
    onComplete,
  });

  const { successful, failed } = useMemo(
    () => ({
      successful: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
    }),
    [results],
  );

  if (error) {
    return <ErrorView error={error} showReturnHint={!!onComplete} />;
  }

  if (
    phase === "finding" ||
    (phase === "cancelling" && dirtyRepos.length === 0)
  ) {
    return (
      <FindingView
        message="Finding repositories with changes..."
        cancelling={phase === "cancelling"}
      />
    );
  }

  // Cancelled before any cleaning started (Esc while finding, or declining the
  // destructive prompt): a summary here would claim repositories were cleaned.
  if (phase === "cancelled" && results.length === 0) {
    return (
      <Box flexDirection="column" padding={1}>
        <Text color="yellow">Cleanup cancelled.</Text>
        <ReturnHint visible={!!onComplete} />
      </Box>
    );
  }

  if (phase === "done" && dirtyRepos.length === 0 && results.length === 0) {
    return (
      <Box flexDirection="column" padding={1}>
        <Text color="green">✓ All repositories are already clean!</Text>
        <ReturnHint visible={!!onComplete} />
      </Box>
    );
  }

  const renderDryRunPreview = () => (
    <Box flexDirection="column">
      <Text bold color="yellow">
        Cleanup Preview (Dry Run)
      </Text>
      <Box marginTop={1} flexDirection="column">
        <Text color="yellow">
          Would clean {dirtyRepos.length} repositories:
        </Text>
        <Box marginTop={1} paddingLeft={2} flexDirection="column">
          {dirtyRepos.map((repo) => {
            const changes: string[] = [];
            if (repo.modified > 0) changes.push(`${repo.modified} modified`);
            if (repo.staged > 0) changes.push(`${repo.staged} staged`);
            if (repo.deleted > 0) changes.push(`${repo.deleted} deleted`);
            if (options.all && repo.untracked > 0)
              changes.push(`${repo.untracked} untracked`);

            return (
              <Text key={repo.path}>
                <Text color="yellow">•</Text> {repo.name}{" "}
                <Text dimColor>({changes.join(", ")})</Text>
              </Text>
            );
          })}
        </Box>
      </Box>
    </Box>
  );

  if (phase === "confirmLiveRun") {
    return (
      <Box flexDirection="column" padding={1}>
        {renderDryRunPreview()}
        <Box marginTop={1}>
          <Confirm
            message="Would you like to proceed with the actual cleanup?"
            onConfirm={handleProceedWithLiveRun}
            onCancel={handleCancelLiveRun}
            defaultValue={false}
            isDestructive={true}
          />
        </Box>
      </Box>
    );
  }

  if (isDryRun && phase === "done") {
    return (
      <Box flexDirection="column" padding={1}>
        {renderDryRunPreview()}
        <Box marginTop={1}>
          <Text dimColor>
            Run without --dry-run to actually clean these repositories.
          </Text>
        </Box>
      </Box>
    );
  }

  if (phase === "confirming") {
    const repoNames = dirtyRepos.map((r) => r.name);
    const totalChanges = dirtyRepos.reduce(
      (sum, r) =>
        sum +
        r.modified +
        r.staged +
        r.deleted +
        (options.all ? r.untracked : 0),
      0,
    );

    return (
      <Box flexDirection="column" padding={1}>
        <Box marginBottom={1}>
          <Text bold color="red">
            ⚠ WARNING: Destructive Operation
          </Text>
        </Box>
        <Text>
          This will {options.all ? "clean" : "revert changes in"}{" "}
          <Text bold>{dirtyRepos.length}</Text> repositories
          {options.all && " (including untracked files)"}:
        </Text>
        <Box marginY={1} paddingLeft={2}>
          <RepoList repos={repoNames} maxShow={10} />
        </Box>
        <Text dimColor>Total files affected: ~{totalChanges}</Text>
        <Box marginTop={1}>
          <Confirm
            message="Are you sure you want to proceed?"
            onConfirm={handleConfirm}
            onCancel={handleCancel}
            isDestructive={true}
          />
        </Box>
      </Box>
    );
  }

  const duration = Math.round((Date.now() - startTime) / 1000);
  const notProcessed =
    phase === "cancelled" ? dirtyRepos.length - results.length : 0;

  return (
    <Box flexDirection="column" padding={1}>
      <Box marginBottom={1}>
        <Text bold color="cyan">
          Cleaning Repositories
        </Text>
      </Box>

      {(phase === "cleaning" || phase === "cancelling") && (
        <OperationProgress
          progress={cleanRun.progress}
          cancelling={phase === "cancelling"}
          width={30}
          label="Progress:"
        />
      )}

      {results.length > 0 && (
        <Box flexDirection="column" marginBottom={1}>
          {(phase === "cleaning" || phase === "cancelling") && (
            <Divider marginTop={1} marginBottom={1} />
          )}
          <ResultList
            results={results}
            maxShow={
              phase === "done" ||
              phase === "cancelled" ||
              phase === "cancelling"
                ? 50
                : 10
            }
          />
        </Box>
      )}

      {(phase === "done" || phase === "cancelled") && (
        <>
          <Summary
            title={phase === "cancelled" ? "Cancelled" : "Summary"}
            width={40}
          >
            <SummaryRow
              label="Repositories cleaned"
              value={dirtyRepos.length}
            />
            <SummaryRow label="Successful" value={successful} color="green" />
            {notProcessed > 0 && (
              <SummaryRow
                label="Not processed"
                value={notProcessed}
                color="yellow"
              />
            )}
            {failed > 0 && (
              <SummaryRow label="Failed" value={failed} color="red" />
            )}
            <SummaryRow label="Duration" value={`${duration}s`} dimColor />
          </Summary>
          {phase === "cancelled" && (
            <CancelledNotice
              processed={results.length}
              total={dirtyRepos.length}
            />
          )}
          <ReturnHint visible={!!onComplete} />
        </>
      )}
    </Box>
  );
}

export async function runClean(options: CleanupOptions): Promise<void> {
  if (!isInteractive()) {
    const { ciClean } = await import("../lib/ci.js");
    await ciClean(options);
    return;
  }
  const { waitUntilExit } = render(<CleanApp options={options} />);
  await waitUntilExit();
}
