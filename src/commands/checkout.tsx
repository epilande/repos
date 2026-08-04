import React, { useMemo } from "react";
import { render, Box, Text } from "ink";
import { checkoutBranch, getRepoStatus } from "../lib/git.js";
import { getRepoName } from "../lib/repos.js";
import { isInteractive } from "../lib/tty.js";
import { useRepoOperation } from "../hooks/useRepoOperation.js";
import { useCommandLifecycle } from "../hooks/useCommandLifecycle.js";
import { ResultList } from "../components/RepoList.js";
import { Summary, SummaryRow, ReturnHint } from "../components/Summary.js";
import {
  OperationHeader,
  FindingView,
  ErrorView,
  OperationProgress,
  CancelledNotice,
} from "../components/OperationView.js";
import type { CheckoutOptions, RepoOperationResult } from "../types.js";

interface CheckoutAppProps {
  options: CheckoutOptions;
  onComplete?: () => void;
}

export function CheckoutApp({ options, onComplete }: CheckoutAppProps) {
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
    validate: () =>
      !options.branch || options.branch.trim() === ""
        ? "Branch name is required"
        : null,
    operation: async (repoPath) => {
      if (!options.force) {
        const status = await getRepoStatus(repoPath);
        if (status.modified > 0 || status.staged > 0) {
          return {
            name: getRepoName(repoPath),
            success: false,
            message: "skipped",
            error: "Has uncommitted changes (use --force to skip)",
          };
        }
      }
      return checkoutBranch(repoPath, options.branch, {
        create: options.create,
      });
    },
  });

  useCommandLifecycle({
    canCancel: phase === "finding" || phase === "running",
    isDone: phase === "done" || phase === "cancelled",
    onCancel: cancel,
    onComplete,
  });

  const { switched, created, skipped, notFound, errors } = useMemo(
    () => ({
      switched: results.filter((r) => r.success && r.message === "switched")
        .length,
      created: results.filter((r) => r.success && r.message === "created")
        .length,
      skipped: results.filter((r) => r.message === "skipped").length,
      notFound: results.filter((r) => r.message === "not found").length,
      errors: results.filter(
        (r) =>
          !r.success && r.message !== "skipped" && r.message !== "not found",
      ).length,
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

  if (phase === "running" || phase === "cancelling") {
    return (
      <Box flexDirection="column" padding={1}>
        <OperationHeader
          title={`Checkout Branch: ${options.branch}`}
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

  return (
    <Box flexDirection="column" padding={1}>
      <OperationHeader
        title={`Checkout Branch: ${options.branch}`}
        repoCount={repos.length}
        parallel={parallel}
        suffix={options.create ? " • create if missing" : undefined}
      />

      <Box flexDirection="column" marginBottom={1}>
        <ResultList
          results={results}
          maxShow={results.length}
          columnar
          failureColor="yellow"
          detailsInParens={false}
        />
      </Box>

      <Summary title={phase === "cancelled" ? "Cancelled" : "Summary"}>
        <SummaryRow label="Repositories processed" value={results.length} />
        {switched > 0 && (
          <SummaryRow label="Switched" value={switched} color="green" />
        )}
        {created > 0 && (
          <SummaryRow label="Created" value={created} color="green" />
        )}
        {skipped > 0 && (
          <SummaryRow label="Skipped" value={skipped} color="yellow" />
        )}
        {notFound > 0 && (
          <SummaryRow
            label="Branch not found"
            value={notFound}
            color="yellow"
          />
        )}
        {errors > 0 && <SummaryRow label="Errors" value={errors} color="red" />}
        {phase === "cancelled" && repos.length - results.length > 0 && (
          <SummaryRow
            label="Not processed"
            value={repos.length - results.length}
            color="yellow"
          />
        )}
        <SummaryRow label="Duration" value={`${duration}s`} dimColor />
      </Summary>

      {phase === "cancelled" && (
        <CancelledNotice processed={results.length} total={repos.length} />
      )}

      {phase === "done" && notFound > 0 && !options.create && (
        <Box marginTop={1}>
          <Text color="yellow">
            Tip: Use --create (-b) to create the branch in repos where it
            doesn't exist.
          </Text>
        </Box>
      )}

      <ReturnHint visible={!!onComplete} />
    </Box>
  );
}

export async function runCheckout(options: CheckoutOptions): Promise<void> {
  if (!isInteractive()) {
    const { ciCheckout } = await import("../lib/ci.js");
    await ciCheckout(options);
    return;
  }
  const { waitUntilExit } = render(<CheckoutApp options={options} />);
  await waitUntilExit();
}
