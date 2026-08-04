import React, { useMemo } from "react";
import { render, Box, Text } from "ink";
import { fetchRepo } from "../lib/git.js";
import { getRepoName } from "../lib/repos.js";
import { isInteractive } from "../lib/tty.js";
import { useRepoOperation } from "../hooks/useRepoOperation.js";
import { useCommandLifecycle } from "../hooks/useCommandLifecycle.js";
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
import type { FetchOptions, RepoOperationResult } from "../types.js";

interface FetchAppProps {
  options: FetchOptions;
  onComplete?: () => void;
}

function FetchResults({
  fetched,
  failed,
  showAll,
}: {
  fetched: RepoOperationResult[];
  failed: RepoOperationResult[];
  showAll: boolean;
}) {
  const maxShow = showAll ? 100 : 8;

  return (
    <Box flexDirection="column">
      {fetched.length > 0 &&
        (showAll ? (
          <ResultList
            results={fetched}
            maxShow={maxShow}
            title="Fetched"
            titleColor="green"
            columnar
          />
        ) : (
          <Box flexDirection="column" marginBottom={1}>
            <Text color="green" bold>
              Fetched ({fetched.length}):
            </Text>
            <Text color="green">
              {" "}
              {fetched.length} repositories fetched successfully
            </Text>
          </Box>
        ))}

      <ResultList
        results={failed}
        maxShow={maxShow}
        title="Errors"
        titleColor="red"
        columnar
      />
    </Box>
  );
}

export function FetchApp({ options, onComplete }: FetchAppProps) {
  const {
    phase,
    repos,
    results,
    progress,
    error,
    parallel,
    startTime,
    cancel,
  } = useRepoOperation<RepoOperationResult>({
    basePath: options.basePath,
    filter: options.filter,
    parallel: options.parallel,
    operation: async (repoPath) => {
      if (options.dryRun) {
        return {
          name: getRepoName(repoPath),
          success: true,
          message: "would fetch",
        };
      }
      return fetchRepo(repoPath, { prune: options.prune, all: options.all });
    },
  });

  useCommandLifecycle({
    canCancel: phase === "finding" || phase === "running",
    isDone: phase === "done" || phase === "cancelled",
    onCancel: cancel,
    onComplete,
  });

  const { fetched, failed } = useMemo(
    () => ({
      fetched: results.filter((r) => r.success),
      failed: results.filter((r) => !r.success),
    }),
    [results],
  );

  if (error) {
    return <ErrorView error={error} showReturnHint={!!onComplete} />;
  }

  if (phase === "finding" || (phase === "cancelling" && repos.length === 0)) {
    return <FindingView cancelling={phase === "cancelling"} />;
  }

  const duration = Math.round((Date.now() - startTime) / 1000);

  const fetchFlags: string[] = [];
  if (options.prune) fetchFlags.push("--prune");
  if (options.all) fetchFlags.push("--all");
  const flagsStr = fetchFlags.length > 0 ? ` (${fetchFlags.join(" ")})` : "";

  return (
    <Box flexDirection="column" padding={1}>
      <OperationHeader
        title={
          options.dryRun ? "Fetch Check (Dry Run)" : "Fetching Repositories"
        }
        repoCount={repos.length}
        parallel={parallel}
        suffix={flagsStr}
      />

      {(phase === "running" || phase === "cancelling") && (
        <OperationProgress
          progress={progress}
          cancelling={phase === "cancelling"}
        />
      )}

      {(phase === "running" || phase === "cancelling") &&
        !options.quiet &&
        results.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Divider marginTop={0} marginBottom={1} />
            <FetchResults fetched={fetched} failed={failed} showAll={false} />
          </Box>
        )}

      {(phase === "done" || phase === "cancelled") && !options.quiet && (
        <FetchResults fetched={fetched} failed={failed} showAll={true} />
      )}

      {(phase === "done" || phase === "cancelled") && (
        <Summary title={phase === "cancelled" ? "Cancelled" : "Summary"}>
          <SummaryRow label="Repositories processed" value={results.length} />
          {fetched.length > 0 && (
            <SummaryRow
              label={options.dryRun ? "Would fetch" : "Fetched"}
              value={fetched.length}
              color="green"
            />
          )}
          {failed.length > 0 && (
            <SummaryRow label="Errors" value={failed.length} color="red" />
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

      {phase === "done" && options.dryRun && (
        <Box marginTop={1}>
          <Text color="cyan">Run without --dry-run to actually fetch.</Text>
        </Box>
      )}

      {(phase === "done" || phase === "cancelled") && (
        <ReturnHint visible={!!onComplete} />
      )}
    </Box>
  );
}

export async function runFetch(options: FetchOptions): Promise<void> {
  if (!isInteractive()) {
    const { ciFetch } = await import("../lib/ci.js");
    await ciFetch(options);
    return;
  }
  const { waitUntilExit } = render(<FetchApp options={options} />);
  await waitUntilExit();
}
