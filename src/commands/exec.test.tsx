import { describe, test, expect } from "bun:test";
import React from "react";
import { render } from "ink-testing-library";
import { ExecApp } from "./exec.js";
import {
  createTempRepoDir,
  createEmptyTempDir,
} from "../../tests/helpers/temp-repos.js";
import { waitFor } from "../../tests/helpers/ink-test-utils.js";

describe("ExecApp", () => {
  describe("rendering phases", () => {
    test("shows finding phase initially", async () => {
      const { path, cleanup } = await createEmptyTempDir();
      try {
        const { lastFrame, unmount } = render(
          <ExecApp
            options={{ basePath: path, command: "echo hello" }}
            onComplete={() => {}}
          />,
        );
        expect(lastFrame()).toContain("Finding repositories");
        unmount();
      } finally {
        await cleanup();
      }
    });

    test("shows error when no repos found", async () => {
      const { path, cleanup } = await createEmptyTempDir();
      try {
        const { lastFrame, unmount } = render(
          <ExecApp
            options={{ basePath: path, command: "echo hello" }}
            onComplete={() => {}}
          />,
        );
        await waitFor(() => lastFrame()?.includes("No repositories") ?? false);
        expect(lastFrame()).toContain("No repositories found");
        unmount();
      } finally {
        await cleanup();
      }
    });
  });

  describe("command execution", () => {
    test("executes command successfully", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
      ]);

      try {
        const { lastFrame, unmount } = render(
          <ExecApp
            options={{ basePath, command: "echo hello" }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Summary") ?? false, 5000);

        const frame = lastFrame();
        expect(frame).toContain("repo-a");
        expect(frame).toContain("hello");
        expect(frame).toContain("Successful:");
        unmount();
      } finally {
        await cleanup();
      }
    });

    test("shows command output for each repo", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
        { name: "repo-b" },
      ]);

      try {
        const { lastFrame, unmount } = render(
          <ExecApp
            options={{ basePath, command: "pwd" }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Summary") ?? false, 5000);

        const frame = lastFrame();
        expect(frame).toContain("repo-a");
        expect(frame).toContain("repo-b");
        unmount();
      } finally {
        await cleanup();
      }
    });

    test("handles command failures", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
      ]);

      try {
        const { lastFrame, unmount } = render(
          <ExecApp
            options={{ basePath, command: "exit 1" }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Summary") ?? false, 5000);

        const frame = lastFrame();
        expect(frame).toContain("Failed:");
        unmount();
      } finally {
        await cleanup();
      }
    });
  });

  describe("filter option", () => {
    test("filters repos by pattern", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "api-server" },
        { name: "webapp" },
      ]);

      try {
        const { lastFrame, unmount } = render(
          <ExecApp
            options={{ basePath, command: "echo test", filter: "api-*" }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Summary") ?? false, 5000);

        const frame = lastFrame();
        expect(frame).toContain("api-server");
        expect(frame).not.toContain("webapp");
        unmount();
      } finally {
        await cleanup();
      }
    });
  });

  describe("parallel option", () => {
    test("respects parallel count in header", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
      ]);

      try {
        const { lastFrame, unmount } = render(
          <ExecApp
            options={{ basePath, command: "echo test", parallel: 2 }}
            onComplete={() => {}}
          />,
        );

        await waitFor(
          () => lastFrame()?.includes("parallel: 2") ?? false,
          5000,
        );

        const frame = lastFrame();
        expect(frame).toContain("parallel: 2");
        unmount();
      } finally {
        await cleanup();
      }
    });
  });

  describe("interactive mode", () => {
    test("shows escape hint and handles escape key", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
      ]);

      let onCompleteCalled = false;

      try {
        const { lastFrame, stdin, unmount } = render(
          <ExecApp
            options={{ basePath, command: "echo hello" }}
            onComplete={() => {
              onCompleteCalled = true;
            }}
          />,
        );

        await waitFor(() => lastFrame()?.includes("⌫/Esc Back") ?? false, 5000);
        expect(lastFrame()).toContain("⌫/Esc Back");

        await new Promise((r) => setTimeout(r, 50));

        for (let attempt = 0; attempt < 5 && !onCompleteCalled; attempt++) {
          stdin.write("\x1B");
          await new Promise((r) => setTimeout(r, 100));
        }

        expect(onCompleteCalled).toBe(true);
        unmount();
      } finally {
        await cleanup();
      }
    });

    test("cancellation via escape stops execution", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
        { name: "repo-b" },
        { name: "repo-c" },
      ]);

      try {
        const { lastFrame, stdin, unmount } = render(
          <ExecApp
            options={{ basePath, command: "sleep 2", parallel: 1 }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Esc Cancel") ?? false, 5000);

        await new Promise((r) => setTimeout(r, 50));
        stdin.write("\x1B");

        await waitFor(() => lastFrame()?.includes("Cancelled") ?? false, 15000);

        const frame = lastFrame()!;
        expect(frame).toContain("Operation cancelled");
        unmount();
      } finally {
        await cleanup();
      }
    }, 30000);
  });
});
