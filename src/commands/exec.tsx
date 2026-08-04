import React, { useMemo } from "react";
import { render, Box, Text } from "ink";
import { execInRepo, type ExecResult } from "../lib/git.js";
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
import type { ExecOptions } from "../types.js";

interface ExecAppProps {
  options: ExecOptions;
  onComplete?: () => void;
}

function ResultOutput({
  result,
  quiet,
}: {
  result: ExecResult;
  quiet: boolean;
}) {
  if (quiet && !result.output) {
    return null;
  }

  const statusColor = result.success ? "green" : "red";
  const statusIcon = result.success ? "✓" : "✗";

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box>
        <Text color={statusColor}>{statusIcon} </Text>
        <Text bold color="cyan">
          {result.name}
        </Text>
        {result.exitCode !== 0 && (
          <Text dimColor> (exit code: {result.exitCode})</Text>
        )}
      </Box>
      {result.output && (
        <Box paddingLeft={2}>
          <Text color={result.success ? undefined : "red"}>
            {result.output}
          </Text>
        </Box>
      )}
    </Box>
  );
}

export function ExecApp({ options, onComplete }: ExecAppProps) {
  const {
    phase,
    repos,
    results,
    progress,
    error,
    parallel,
    startTime,
    cancel,
  } = useRepoOperation<ExecResult>({
    basePath: options.basePath,
    filter: options.filter,
    parallel: options.parallel,
    validate: () => (!options.command ? "No command specified" : null),
    operation: (repoPath) => execInRepo(repoPath, options.command),
  });

  useCommandLifecycle({
    canCancel: phase === "finding" || phase === "running",
    isDone: phase === "done" || phase === "cancelled",
    onCancel: cancel,
    onComplete,
  });

  const { successful, failed, withOutput } = useMemo(
    () => ({
      successful: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      withOutput: results.filter((r) => r.output).length,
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

  const displayCmd = options.command
    ? options.command.length > 40
      ? options.command.slice(0, 37) + "..."
      : options.command
    : "(no command)";

  return (
    <Box flexDirection="column" padding={1}>
      <OperationHeader
        title={`Exec: ${displayCmd}`}
        repoCount={repos.length}
        parallel={parallel}
      />

      {(phase === "running" || phase === "cancelling") && (
        <OperationProgress
          progress={progress}
          cancelling={phase === "cancelling"}
        />
      )}

      {(phase === "done" || phase === "cancelled") && (
        <Box flexDirection="column">
          {results.map((r) => (
            <ResultOutput
              key={r.name}
              result={r}
              quiet={options.quiet ?? false}
            />
          ))}
        </Box>
      )}

      {(phase === "done" || phase === "cancelled") && (
        <Summary title={phase === "cancelled" ? "Cancelled" : "Summary"}>
          <SummaryRow label="Repositories processed" value={results.length} />
          {successful > 0 && (
            <SummaryRow label="Successful" value={successful} color="green" />
          )}
          {failed > 0 && (
            <SummaryRow label="Failed" value={failed} color="red" />
          )}
          {options.quiet && (
            <SummaryRow label="With output" value={withOutput} dimColor />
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

      {(phase === "done" || phase === "cancelled") && (
        <ReturnHint visible={!!onComplete} />
      )}
    </Box>
  );
}

export async function runExec(options: ExecOptions): Promise<void> {
  if (!isInteractive()) {
    const { ciExec } = await import("../lib/ci.js");
    await ciExec(options);
    return;
  }
  const { waitUntilExit } = render(<ExecApp options={options} />);
  await waitUntilExit();
}
