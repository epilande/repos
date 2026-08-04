import { describe, test, expect } from "bun:test";
import React, { useEffect } from "react";
import { Text } from "ink";
import { render } from "ink-testing-library";
import { useRepoOperation } from "./useRepoOperation.js";
import { createTempRepoDir } from "../../tests/helpers/temp-repos.js";
import { waitFor } from "../../tests/helpers/ink-test-utils.js";

interface HarnessProps {
  basePath: string;
  cancelOnMount?: boolean;
  onOperation?: (repoPath: string) => void;
}

function RepoOperationHarness({
  basePath,
  cancelOnMount = false,
  onOperation,
}: HarnessProps) {
  const { phase, repos, results, cancel } = useRepoOperation<string>({
    basePath,
    operation: async (repoPath) => {
      onOperation?.(repoPath);
      return repoPath;
    },
  });

  useEffect(() => {
    if (cancelOnMount) cancel();
  }, [cancelOnMount, cancel]);

  return (
    <Text>
      phase:{phase} repos:{repos.length} results:{results.length}
    </Text>
  );
}

describe("useRepoOperation", () => {
  test("runs the operation over every discovered repo", async () => {
    const { basePath, cleanup } = await createTempRepoDir([
      { name: "repo-a" },
      { name: "repo-b" },
    ]);

    try {
      const { lastFrame, unmount } = render(
        <RepoOperationHarness basePath={basePath} />,
      );

      await waitFor(() => lastFrame()?.includes("phase:done") ?? false, 5000);
      expect(lastFrame()).toContain("repos:2");
      expect(lastFrame()).toContain("results:2");
      unmount();
    } finally {
      await cleanup();
    }
  });

  test("cancelling while finding skips the operation entirely", async () => {
    const { basePath, cleanup } = await createTempRepoDir([
      { name: "repo-a" },
      { name: "repo-b" },
    ]);

    const operated: string[] = [];

    try {
      const { lastFrame, unmount } = render(
        <RepoOperationHarness
          basePath={basePath}
          cancelOnMount
          onOperation={(repoPath) => operated.push(repoPath)}
        />,
      );

      await waitFor(
        () => lastFrame()?.includes("phase:cancelled") ?? false,
        5000,
      );
      expect(lastFrame()).toContain("results:0");
      expect(operated).toEqual([]);
      unmount();
    } finally {
      await cleanup();
    }
  });
});
