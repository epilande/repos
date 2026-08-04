import React, { useState, useEffect, useMemo, useCallback } from "react";
import { render, Box, Text } from "ink";
import { discoverRepos } from "../lib/repos.js";
import { fetchRepo, getRepoStatus } from "../lib/git.js";
import { loadConfig } from "../lib/config.js";
import { isInteractive } from "../lib/tty.js";
import { useParallelRun } from "../hooks/useParallelRun.js";
import { useCommandLifecycle } from "../hooks/useCommandLifecycle.js";
import { StatusTable, StatusSummary } from "../components/StatusTable.js";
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
  type StatusOptions,
  type RepoStatus,
  type RepoOperationResult,
} from "../types.js";

type Phase =
  | "finding"
  | "fetching"
  | "checking"
  | "cancelling"
  | "done"
  | "cancelled";

interface StatusAppProps {
  options: StatusOptions;
  onComplete?: () => void;
}

export function StatusApp({ options, onComplete }: StatusAppProps) {
  const [phase, setPhase] = useState<Phase>("finding");
  const [repoCount, setRepoCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [parallel, setParallel] = useState(DEFAULT_CONFIG.parallel);
  const [startTime] = useState(Date.now());
  const fetchRun = useParallelRun<RepoOperationResult>();
  const statusRun = useParallelRun<RepoStatus>();

  const repos = statusRun.results;
  const fetchErrors = useMemo(
    () => fetchRun.results.filter((r) => !r.success),
    [fetchRun.results],
  );

  const {
    run: runFetchPass,
    isCancelRequested,
    isMounted,
    requestCancel: requestFetchCancel,
  } = fetchRun;
  const { run: runStatusPass, requestCancel: requestStatusCancel } = statusRun;

  useEffect(() => {
    async function loadStatus() {
      try {
        const repoPaths = await discoverRepos({
          basePath: options.basePath,
          filter: options.filter,
        });

        const config = await loadConfig();
        const concurrency = config.parallel ?? DEFAULT_CONFIG.parallel;
        if (!isMounted()) return;
        setParallel(concurrency);
        setRepoCount(repoPaths.length);

        if (isCancelRequested()) {
          setPhase("cancelled");
          return;
        }

        if (options.fetch) {
          setPhase("fetching");
          const { cancelled } = await runFetchPass(
            repoPaths,
            (repoPath) => fetchRepo(repoPath),
            concurrency,
          );
          if (!isMounted()) return;
          if (cancelled) {
            setPhase("cancelled");
            return;
          }
        }

        setPhase("checking");
        const { cancelled } = await runStatusPass(
          repoPaths,
          (repoPath) => getRepoStatus(repoPath),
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

    loadStatus();
  }, [
    options.filter,
    options.fetch,
    options.basePath,
    runFetchPass,
    runStatusPass,
    isCancelRequested,
    isMounted,
  ]);

  const cancel = useCallback(() => {
    requestFetchCancel();
    requestStatusCancel();
    setPhase((p) =>
      p === "finding" || p === "fetching" || p === "checking"
        ? "cancelling"
        : p,
    );
  }, [requestFetchCancel, requestStatusCancel]);

  useCommandLifecycle({
    canCancel:
      phase === "finding" || phase === "fetching" || phase === "checking",
    isDone: phase === "done" || phase === "cancelled",
    onCancel: cancel,
    onComplete,
  });

  const { cleanRepos, dirtyRepos, aheadRepos, behindRepos } = useMemo(
    () => ({
      cleanRepos: repos.filter(
        (r) => r.isClean && r.ahead === 0 && r.behind === 0,
      ),
      dirtyRepos: repos.filter(
        (r) => !r.isClean || r.ahead > 0 || r.behind > 0,
      ),
      aheadRepos: repos.filter((r) => r.ahead > 0),
      behindRepos: repos.filter((r) => r.behind > 0),
    }),
    [repos],
  );

  const phaseLabel =
    phase === "fetching"
      ? "Fetching Remotes"
      : phase === "checking"
        ? "Checking Status"
        : "Repository Status";
  const duration = Math.round((Date.now() - startTime) / 1000);
  const progress =
    statusRun.progress.total > 0 ? statusRun.progress : fetchRun.progress;

  if (phase === "finding" || (phase === "cancelling" && repoCount === 0)) {
    return <FindingView cancelling={phase === "cancelling"} />;
  }

  if (phase === "fetching" || phase === "checking" || phase === "cancelling") {
    return (
      <Box flexDirection="column" padding={1}>
        <OperationHeader
          title={phaseLabel}
          repoCount={repoCount}
          parallel={parallel}
        />

        <OperationProgress
          progress={progress}
          cancelling={phase === "cancelling"}
        />

        {fetchErrors.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Divider marginTop={0} marginBottom={1} />
            <ResultList
              results={fetchErrors}
              maxShow={8}
              title="Errors"
              titleColor="red"
              columnar
            />
          </Box>
        )}
      </Box>
    );
  }

  if (phase === "cancelled") {
    return (
      <Box flexDirection="column" padding={1}>
        <OperationHeader
          title="Repository Status"
          repoCount={repoCount}
          parallel={parallel}
        />

        <ResultList
          results={fetchErrors}
          maxShow={30}
          title="Errors"
          titleColor="red"
          columnar
        />

        {repos.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor>Partial results:</Text>
            <Box marginTop={1}>
              <StatusTable repos={repos} showClean={!options.quiet} />
            </Box>
          </Box>
        )}

        <Summary title="Cancelled">
          <SummaryRow label="Repositories checked" value={repos.length} />
          {cleanRepos.length > 0 && (
            <SummaryRow label="Clean" value={cleanRepos.length} color="green" />
          )}
          {dirtyRepos.length > 0 && (
            <SummaryRow
              label="With changes"
              value={dirtyRepos.length}
              color="yellow"
            />
          )}
          {fetchErrors.length > 0 && (
            <SummaryRow
              label="Fetch errors"
              value={fetchErrors.length}
              color="red"
            />
          )}
          <SummaryRow
            label="Not processed"
            value={repoCount - repos.length}
            color="yellow"
          />
          <SummaryRow label="Duration" value={`${duration}s`} dimColor />
        </Summary>

        <CancelledNotice
          processed={repos.length}
          total={repoCount}
          verb="checked"
        />

        <ReturnHint visible={!!onComplete} />
      </Box>
    );
  }

  if (error) {
    return <ErrorView error={error} showReturnHint={!!onComplete} />;
  }

  if (options.quiet) {
    if (dirtyRepos.length === 0) {
      return (
        <Box flexDirection="column" padding={1}>
          <OperationHeader
            title="Repository Status"
            repoCount={repos.length}
            parallel={parallel}
          />

          <Text color="green">✓ All {repos.length} repositories are clean</Text>

          <Summary>
            <SummaryRow label="Repositories checked" value={repos.length} />
            <SummaryRow label="Clean" value={repos.length} color="green" />
            <SummaryRow label="Duration" value={`${duration}s`} dimColor />
          </Summary>

          <ReturnHint visible={!!onComplete} />
        </Box>
      );
    }

    return (
      <Box flexDirection="column" padding={1}>
        <OperationHeader
          title="Repository Status"
          repoCount={repos.length}
          parallel={parallel}
        />

        <ResultList
          results={fetchErrors}
          maxShow={10}
          title="Errors"
          titleColor="red"
          columnar
        />

        <StatusTable repos={dirtyRepos} showClean={false} />

        <Summary>
          <SummaryRow label="Repositories checked" value={repos.length} />
          <SummaryRow label="Clean" value={cleanRepos.length} color="green" />
          {dirtyRepos.length > 0 && (
            <SummaryRow
              label="With changes"
              value={dirtyRepos.length}
              color="yellow"
            />
          )}
          {fetchErrors.length > 0 && (
            <SummaryRow
              label="Fetch errors"
              value={fetchErrors.length}
              color="red"
            />
          )}
          <SummaryRow label="Duration" value={`${duration}s`} dimColor />
        </Summary>

        <ReturnHint visible={!!onComplete} />
      </Box>
    );
  }

  if (options.summary) {
    return (
      <Box flexDirection="column" padding={1}>
        <OperationHeader
          title="Repository Status Summary"
          repoCount={repos.length}
          parallel={parallel}
        />

        <StatusSummary repos={repos} />

        <Summary>
          <SummaryRow label="Repositories checked" value={repos.length} />
          <SummaryRow label="Clean" value={cleanRepos.length} color="green" />
          {dirtyRepos.length > 0 && (
            <SummaryRow
              label="With changes"
              value={dirtyRepos.length}
              color="yellow"
            />
          )}
          {aheadRepos.length > 0 && (
            <SummaryRow label="Ahead" value={aheadRepos.length} color="cyan" />
          )}
          {behindRepos.length > 0 && (
            <SummaryRow
              label="Behind"
              value={behindRepos.length}
              color="magenta"
            />
          )}
          {fetchErrors.length > 0 && (
            <SummaryRow
              label="Fetch errors"
              value={fetchErrors.length}
              color="red"
            />
          )}
          <SummaryRow label="Duration" value={`${duration}s`} dimColor />
        </Summary>

        <ReturnHint visible={!!onComplete} />
      </Box>
    );
  }

  return (
    <Box flexDirection="column" padding={1}>
      <OperationHeader
        title="Repository Status"
        repoCount={repos.length}
        parallel={parallel}
      />

      <ResultList
        results={fetchErrors}
        maxShow={10}
        title="Errors"
        titleColor="red"
        columnar
      />

      <Box marginTop={1}>
        <StatusTable repos={repos} showClean={true} />
      </Box>

      <Summary>
        <SummaryRow label="Repositories checked" value={repos.length} />
        <SummaryRow label="Clean" value={cleanRepos.length} color="green" />
        {dirtyRepos.length > 0 && (
          <SummaryRow
            label="With changes"
            value={dirtyRepos.length}
            color="yellow"
          />
        )}
        {aheadRepos.length > 0 && (
          <SummaryRow label="Ahead" value={aheadRepos.length} color="cyan" />
        )}
        {behindRepos.length > 0 && (
          <SummaryRow
            label="Behind"
            value={behindRepos.length}
            color="magenta"
          />
        )}
        {fetchErrors.length > 0 && (
          <SummaryRow
            label="Fetch errors"
            value={fetchErrors.length}
            color="red"
          />
        )}
        <SummaryRow label="Duration" value={`${duration}s`} dimColor />
      </Summary>

      <ReturnHint visible={!!onComplete} />
    </Box>
  );
}

export async function runStatus(options: StatusOptions): Promise<void> {
  if (!isInteractive()) {
    const { ciStatus } = await import("../lib/ci.js");
    await ciStatus(options);
    return;
  }
  const { waitUntilExit } = render(<StatusApp options={options} />);
  await waitUntilExit();
}
