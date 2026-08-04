import React from "react";
import { render, Box, Text } from "ink";
import { diffRepo, type DiffResult } from "../lib/git.js";
import { isInteractive } from "../lib/tty.js";
import { useRepoOperation } from "../hooks/useRepoOperation.js";
import { useCommandLifecycle } from "../hooks/useCommandLifecycle.js";
import { Summary, SummaryRow, ReturnHint } from "../components/Summary.js";
import {
  OperationHeader,
  FindingView,
  ErrorView,
  OperationProgress,
  CancelledNotice,
} from "../components/OperationView.js";
import { DiffHighlight } from "../components/DiffHighlight.js";
import { DEFAULT_CONFIG, type DiffOptions } from "../types.js";

interface DiffAppProps {
  options: DiffOptions;
  onComplete?: () => void;
}

function DiffOutput({
  result,
  showStat,
  maxLines,
}: {
  result: DiffResult;
  showStat: boolean;
  maxLines?: number;
}) {
  const content = showStat ? result.stat : result.diff;

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box>
        <Text bold color="cyan">
          {result.name}
        </Text>
      </Box>
      <Box paddingLeft={2}>
        <DiffHighlight content={content} maxLines={maxLines} />
      </Box>
    </Box>
  );
}

export function DiffApp({ options, onComplete }: DiffAppProps) {
  const {
    phase,
    repos,
    results,
    progress,
    error,
    parallel,
    config,
    startTime,
    cancel,
  } = useRepoOperation<DiffResult>({
    basePath: options.basePath,
    filter: options.filter,
    parallel: options.parallel,
    operation: async (repoPath) => {
      const result = await diffRepo(repoPath);
      return result.hasDiff ? result : null;
    },
  });

  useCommandLifecycle({
    canCancel: phase === "finding" || phase === "running",
    isDone: phase === "done" || phase === "cancelled",
    onCancel: cancel,
    onComplete,
  });

  if (error) {
    return <ErrorView error={error} showReturnHint={!!onComplete} />;
  }

  if (phase === "finding" || (phase === "cancelling" && repos.length === 0)) {
    return <FindingView cancelling={phase === "cancelling"} />;
  }

  const configuredMaxLines =
    options.maxLines ?? config?.diffMaxLines ?? DEFAULT_CONFIG.diffMaxLines;
  const maxLines = configuredMaxLines === 0 ? undefined : configuredMaxLines;

  const duration = Math.round((Date.now() - startTime) / 1000);

  if (phase === "running" || phase === "cancelling") {
    return (
      <Box flexDirection="column" padding={1}>
        <OperationHeader
          title="Repository Diff"
          repoCount={repos.length}
          parallel={parallel}
        />
        <OperationProgress
          progress={progress}
          cancelling={phase === "cancelling"}
        />
      </Box>
    );
  }

  const reposWithChanges = results.length;
  const reposProcessed =
    phase === "cancelled" ? progress.completed : repos.length;
  const cleanRepos = reposProcessed - reposWithChanges;

  return (
    <Box flexDirection="column" padding={1}>
      <OperationHeader
        title="Repository Diff"
        repoCount={repos.length}
        parallel={parallel}
      />

      {reposWithChanges === 0 && phase !== "cancelled" ? (
        <Box marginBottom={1}>
          <Text color="green">
            ✓ All repositories are clean (no uncommitted changes)
          </Text>
        </Box>
      ) : options.quiet ? (
        <Box flexDirection="column" marginBottom={1}>
          <Text bold color="yellow">
            Repositories with changes ({reposWithChanges}):
          </Text>
          {results.map((r) => (
            <Box key={r.name} paddingLeft={2}>
              <Text color="yellow">● </Text>
              <Text>{r.name}</Text>
            </Box>
          ))}
        </Box>
      ) : (
        <Box flexDirection="column">
          {results.map((r) => (
            <DiffOutput
              key={r.name}
              result={r}
              showStat={options.stat ?? false}
              maxLines={maxLines}
            />
          ))}
        </Box>
      )}

      <Summary title={phase === "cancelled" ? "Cancelled" : "Summary"}>
        <SummaryRow label="Repositories checked" value={reposProcessed} />
        {reposWithChanges > 0 && (
          <SummaryRow
            label="With changes"
            value={reposWithChanges}
            color="yellow"
          />
        )}
        <SummaryRow label="Clean" value={cleanRepos} color="green" />
        {phase === "cancelled" && repos.length - reposProcessed > 0 && (
          <SummaryRow
            label="Not processed"
            value={repos.length - reposProcessed}
            color="yellow"
          />
        )}
        <SummaryRow label="Duration" value={`${duration}s`} dimColor />
      </Summary>

      {phase === "cancelled" && (
        <CancelledNotice
          processed={reposProcessed}
          total={repos.length}
          verb="checked"
        />
      )}

      <ReturnHint visible={!!onComplete} />
    </Box>
  );
}

export async function runDiff(options: DiffOptions): Promise<void> {
  if (!isInteractive()) {
    const { ciDiff } = await import("../lib/ci.js");
    await ciDiff(options);
    return;
  }
  const { waitUntilExit } = render(<DiffApp options={options} />);
  await waitUntilExit();
}
