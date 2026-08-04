import React, { useState, useEffect, useCallback } from "react";
import { render, Box, Text, useStdout } from "ink";
import Spinner from "ink-spinner";
import { loadConfig } from "../lib/config.js";
import { isInteractive } from "../lib/tty.js";
import {
  listRepos,
  filterActiveRepos,
  getGitHubConfig,
} from "../lib/github.js";
import { cloneOrPullRepo, previewCloneAction } from "../lib/clone-actions.js";
import { directoryExists } from "../lib/repos.js";
import { useParallelRun } from "../hooks/useParallelRun.js";
import { useCommandLifecycle } from "../hooks/useCommandLifecycle.js";
import { ProgressBar } from "../components/ProgressBar.js";
import { ResultList } from "../components/RepoList.js";
import { Confirm } from "../components/Confirm.js";
import { Summary, SummaryRow, ReturnHint } from "../components/Summary.js";
import {
  FindingView,
  ErrorView,
  CancelledNotice,
} from "../components/OperationView.js";
import {
  DEFAULT_CONFIG,
  type CloneOptions,
  type GitHubRepo,
  type RepoOperationResult,
} from "../types.js";

interface CloneAppProps {
  options: CloneOptions;
  onComplete?: () => void;
}

type Phase =
  | "checking"
  | "fetching"
  | "cloning"
  | "cancelling"
  | "done"
  | "confirmLiveRun"
  | "cancelled";

export function CloneApp({ options, onComplete }: CloneAppProps) {
  const [phase, setPhase] = useState<Phase>("checking");
  const [org, setOrg] = useState<string>("");
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [activeReposSet, setActiveReposSet] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [startTime, setStartTime] = useState(Date.now());
  const [isDryRun, setIsDryRun] = useState(options.dryRun ?? false);
  const cloneRun = useParallelRun<RepoOperationResult>();
  const { write } = useStdout();

  const {
    run,
    setResults,
    isCancelRequested,
    isMounted,
    requestCancel,
    resetCancel,
  } = cloneRun;
  const results = cloneRun.results;

  const runCloneOperations = useCallback(
    async (reposToClone: GitHubRepo[]) => {
      try {
        const config = await loadConfig();
        const concurrency =
          options.parallel ?? config.parallel ?? DEFAULT_CONFIG.parallel;
        const currentlyActive = new Set<string>();

        const { cancelled } = await run(
          reposToClone,
          async (repo) => {
            currentlyActive.add(repo.name);
            if (isMounted()) setActiveReposSet(new Set(currentlyActive));

            const result = await cloneOrPullRepo(repo, options);

            currentlyActive.delete(repo.name);
            if (isMounted()) setActiveReposSet(new Set(currentlyActive));

            return result;
          },
          concurrency,
        );

        if (!isMounted()) return;
        setActiveReposSet(new Set());
        setPhase(cancelled ? "cancelled" : "done");
      } catch (err) {
        if (!isMounted()) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhase("done");
      }
    },
    [run, isMounted, options],
  );

  useEffect(() => {
    async function runClone() {
      try {
        const config = await loadConfig();
        const ghConfig = await getGitHubConfig();

        const targetOrg = options.org || config.org;
        if (!targetOrg) {
          setError(
            "No organization specified. Use --org flag or run 'repos init' to configure.",
          );
          setPhase("done");
          return;
        }
        setOrg(targetOrg);

        const host = options.host || ghConfig.host;

        if (isCancelRequested()) {
          setPhase("cancelled");
          return;
        }

        setPhase("fetching");
        const allRepos = await listRepos(targetOrg, {
          config: { host, apiUrl: ghConfig.apiUrl },
          timeout: config.timeout,
        });
        if (!isMounted()) return;

        if (allRepos.length === 0) {
          setError(`No repositories found for ${targetOrg}`);
          setPhase("done");
          return;
        }

        const daysThreshold = options.days ?? config.daysThreshold ?? 90;
        const activeRepos = filterActiveRepos(allRepos, daysThreshold);

        if (activeRepos.length === 0) {
          setError(
            `No active repositories found (activity threshold: ${daysThreshold} days)`,
          );
          setPhase("done");
          return;
        }

        setRepos(activeRepos);

        if (isCancelRequested()) {
          setPhase("cancelled");
          return;
        }

        if (options.dryRun) {
          const dryRunResults: RepoOperationResult[] = [];
          for (const repo of activeRepos) {
            const exists = await directoryExists(repo.name);
            const action = previewCloneAction(exists, options.skipExisting);
            dryRunResults.push({
              name: repo.name,
              success: true,
              message: `would ${action}`,
              details: `Last activity: ${repo.pushedAt.slice(0, 10)}`,
            });
          }
          if (!isMounted()) return;
          setResults(dryRunResults);
          if (isCancelRequested()) {
            setPhase("cancelled");
            return;
          }
          if (options.interactive) {
            setPhase("confirmLiveRun");
          } else {
            setPhase("done");
          }
          return;
        }

        setPhase("cloning");
        await runCloneOperations(activeRepos);
      } catch (err) {
        if (!isMounted()) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhase("done");
      }
    }

    runClone();
  }, [options, runCloneOperations, setResults, isCancelRequested, isMounted]);

  const handleProceedWithLiveRun = useCallback(() => {
    write("\x1B[2J\x1B[H");
    resetCancel();
    setError(null);
    setStartTime(Date.now());
    setIsDryRun(false);
    setPhase("cloning");
    runCloneOperations(repos);
  }, [write, resetCancel, runCloneOperations, repos]);

  const handleCancelLiveRun = useCallback(() => {
    if (onComplete) {
      onComplete();
    } else {
      setPhase("done");
    }
  }, [onComplete]);

  const cancel = useCallback(() => {
    requestCancel();
    setPhase((p) =>
      p === "checking" || p === "fetching" || p === "cloning"
        ? "cancelling"
        : p,
    );
  }, [requestCancel]);

  useCommandLifecycle({
    canCancel:
      phase === "checking" || phase === "fetching" || phase === "cloning",
    isDone: phase === "done" || phase === "cancelled",
    onCancel: cancel,
    onComplete,
  });

  if (error) {
    return (
      <ErrorView error={error} showReturnHint={!!onComplete}>
        {!options.org && (
          <Box marginTop={1}>
            <Text dimColor>
              Tip: Run 'repos init' to set up your configuration.
            </Text>
          </Box>
        )}
      </ErrorView>
    );
  }

  // The clone run sets a total as it starts, so no total means Esc landed
  // before it: keep the finding view instead of an empty 0/0 progress bar.
  const cancellingBeforeClone =
    phase === "cancelling" && cloneRun.progress.total === 0;

  if (phase === "checking" || (cancellingBeforeClone && !org)) {
    return (
      <FindingView
        message="Checking configuration..."
        cancelling={phase === "cancelling"}
      />
    );
  }

  if (phase === "fetching" || cancellingBeforeClone) {
    return (
      <FindingView
        message={`Fetching repositories from ${org}...`}
        cancelling={phase === "cancelling"}
      />
    );
  }

  const cloned = results.filter((r) => r.message === "cloned").length;
  const pulled = results.filter(
    (r) => r.message === "pulled" || r.message === "already up-to-date",
  ).length;
  const skipped = results.filter(
    (r) => r.success && r.message === "skipped",
  ).length;
  const failed = results.filter((r) => !r.success).length;
  const duration = Math.round((Date.now() - startTime) / 1000);

  const showingDryRunResults = isDryRun || phase === "confirmLiveRun";

  return (
    <Box flexDirection="column" padding={1}>
      <Box marginBottom={1}>
        <Text bold color="cyan">
          {showingDryRunResults
            ? "Clone Preview (Dry Run)"
            : "Cloning Repositories"}
        </Text>
        <Text dimColor> from {org}</Text>
        {options.shallow && <Text color="yellow"> (shallow)</Text>}
      </Box>

      {(phase === "cloning" || phase === "cancelling") && (
        <>
          <Box marginBottom={1}>
            <ProgressBar
              value={cloneRun.progress.completed}
              total={cloneRun.progress.total}
              label="Progress:"
            />
          </Box>
          {phase === "cancelling" && (
            <Box marginBottom={1}>
              <Text color="yellow">
                <Spinner type="dots" />
              </Text>
              <Box marginLeft={1}>
                <Text color="yellow">
                  Cancelling... waiting for in-progress operations to finish
                </Text>
              </Box>
            </Box>
          )}
          <Box flexDirection="column" marginBottom={1} height={12}>
            {activeReposSet.size > 0 ? (
              <>
                <Box>
                  <Text dimColor>
                    <Spinner type="dots" />
                  </Text>
                  <Box marginLeft={1}>
                    <Text dimColor>
                      Processing {activeReposSet.size} repo
                      {activeReposSet.size > 1 ? "s" : ""}:{" "}
                    </Text>
                  </Box>
                </Box>
                <Box marginLeft={3} flexDirection="column">
                  {Array.from(activeReposSet)
                    .slice(0, 10)
                    .map((repoName) => (
                      <Text key={repoName} color="cyan">
                        • {repoName}
                      </Text>
                    ))}
                  {activeReposSet.size > 10 && (
                    <Text dimColor>
                      {" "}
                      ...and {activeReposSet.size - 10} more
                    </Text>
                  )}
                </Box>
              </>
            ) : (
              <Box>
                <Text dimColor>
                  <Spinner type="dots" />
                </Text>
                <Box marginLeft={1}>
                  <Text dimColor>Starting...</Text>
                </Box>
              </Box>
            )}
          </Box>
          {phase === "cloning" && isInteractive() && (
            <Box marginTop={1}>
              <Text dimColor>Esc Cancel</Text>
            </Box>
          )}
        </>
      )}

      {results.length > 0 &&
        (phase === "done" ||
          phase === "confirmLiveRun" ||
          phase === "cancelled") && (
          <Box flexDirection="column" marginBottom={1}>
            <ResultList results={results} maxShow={50} />
          </Box>
        )}

      {phase === "confirmLiveRun" && (
        <>
          <Summary width={40}>
            <SummaryRow
              label="Active repositories"
              value={`${repos.length} (of ${options.days ?? 90} day threshold)`}
            />
          </Summary>

          <Box marginTop={1}>
            <Confirm
              message="Would you like to proceed with the actual clone?"
              onConfirm={handleProceedWithLiveRun}
              onCancel={handleCancelLiveRun}
              defaultValue={true}
            />
          </Box>
        </>
      )}

      {(phase === "done" || phase === "cancelled") && (
        <>
          <Summary
            title={phase === "cancelled" ? "Cancelled" : "Summary"}
            width={40}
          >
            <SummaryRow
              label="Active repositories"
              value={`${repos.length} (of ${options.days ?? 90} day threshold)`}
            />
            {!isDryRun && (
              <>
                <SummaryRow label="Cloned" value={cloned} color="green" />
                <SummaryRow label="Pulled" value={pulled} color="cyan" />
                {skipped > 0 && (
                  <SummaryRow label="Skipped" value={skipped} color="yellow" />
                )}
                {failed > 0 && (
                  <SummaryRow label="Failed" value={failed} color="red" />
                )}
                {phase === "cancelled" && (
                  <SummaryRow
                    label="Not processed"
                    value={repos.length - results.length}
                    color="yellow"
                  />
                )}
                <SummaryRow label="Duration" value={`${duration}s`} dimColor />
              </>
            )}
          </Summary>

          {phase === "cancelled" && (
            <CancelledNotice processed={results.length} total={repos.length} />
          )}

          {isDryRun && phase === "done" && (
            <Box marginTop={1}>
              <Text color="yellow">
                Dry run complete! Run without --dry-run to actually clone.
              </Text>
            </Box>
          )}

          <ReturnHint visible={!!onComplete} />
        </>
      )}
    </Box>
  );
}

export async function runClone(options: CloneOptions): Promise<void> {
  if (!isInteractive()) {
    const { ciClone } = await import("../lib/ci.js");
    await ciClone(options);
    return;
  }
  const { waitUntilExit } = render(<CloneApp options={options} />);
  await waitUntilExit();
}
