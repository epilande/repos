import { describe, test, expect, spyOn, afterEach } from "bun:test";
import { mkdir, rm } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import {
  ciStatus,
  ciFetch,
  ciDiff,
  ciCheckout,
  ciExec,
  ciClean,
  ciConfig,
  ciPull,
  ciClone,
} from "./ci.js";
import * as github from "./github.js";
import * as cloneActions from "./clone-actions.js";
import { createTempRepoDir } from "../../tests/helpers/temp-repos.js";
import { makeGitHubRepo } from "../../tests/helpers/github-fixtures.js";

// Capture console.log and console.error output
function captureOutput() {
  const lines: string[] = [];
  const errors: string[] = [];

  const logSpy = spyOn(console, "log").mockImplementation(
    (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    },
  );
  const errorSpy = spyOn(console, "error").mockImplementation(
    (...args: unknown[]) => {
      errors.push(args.map(String).join(" "));
    },
  );

  return {
    lines,
    errors,
    output: () => lines.join("\n"),
    errorOutput: () => errors.join("\n"),
    restore: () => {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    },
  };
}

describe("CI output", () => {
  describe("ciStatus", () => {
    test("shows table with repo status", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "clean-repo" },
        { name: "dirty-repo", dirty: true },
      ]);
      const out = captureOutput();

      try {
        await ciStatus({ basePath });
        const output = out.output();

        expect(output).toContain("Repository");
        expect(output).toContain("Branch");
        expect(output).toContain("clean-repo");
        expect(output).toContain("dirty-repo");
        expect(output).toContain("Repositories:");
      } finally {
        out.restore();
        await cleanup();
      }
    });

    test("summary mode shows counts", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
        { name: "repo-b", dirty: true },
      ]);
      const out = captureOutput();

      try {
        await ciStatus({ basePath, summary: true });
        const output = out.output();

        expect(output).toContain("Total: 2 repositories");
        expect(output).toContain("Clean: 1");
        expect(output).toContain("With changes: 1");
        // Should not contain repo table rows
        expect(output).not.toContain("repo-a");
      } finally {
        out.restore();
        await cleanup();
      }
    });

    test("quiet mode only shows dirty repos", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "clean-repo" },
        { name: "dirty-repo", dirty: true },
      ]);
      const out = captureOutput();

      try {
        await ciStatus({ basePath, quiet: true });
        const output = out.output();

        expect(output).toContain("dirty-repo");
        expect(output).not.toContain("clean-repo");
      } finally {
        out.restore();
        await cleanup();
      }
    });

    test("quiet mode shows all-clean message", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "clean-repo" },
      ]);
      const out = captureOutput();

      try {
        await ciStatus({ basePath, quiet: true });
        const output = out.output();
        expect(output).toContain("All 1 repositories are clean");
      } finally {
        out.restore();
        await cleanup();
      }
    });

    test("filter limits repos", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "api-service" },
        { name: "web-app" },
      ]);
      const out = captureOutput();

      try {
        await ciStatus({ basePath, filter: "api-*" });
        const output = out.output();

        expect(output).toContain("api-service");
        expect(output).not.toContain("web-app");
      } finally {
        out.restore();
        await cleanup();
      }
    });
  });

  describe("ciDiff", () => {
    test("shows clean message when no diffs", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "clean-repo" },
      ]);
      const out = captureOutput();

      try {
        await ciDiff({ basePath });
        expect(out.output()).toContain("All repositories are clean");
      } finally {
        out.restore();
        await cleanup();
      }
    });

    test("quiet mode lists repos with changes", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "clean-repo" },
        { name: "dirty-repo" },
      ]);
      // Modify a tracked file to create an unstaged diff
      const { writeFile } = await import("fs/promises");
      const { join } = await import("path");
      await writeFile(
        join(basePath, "dirty-repo", "README.md"),
        "modified content",
      );

      const out = captureOutput();

      try {
        await ciDiff({ basePath, quiet: true });
        const output = out.output();
        expect(output).toContain("dirty-repo");
        expect(output).not.toContain("clean-repo");
      } finally {
        out.restore();
        await cleanup();
      }
    });
  });

  describe("ciExec", () => {
    test("runs command across repos", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
        { name: "repo-b" },
      ]);
      const out = captureOutput();

      try {
        await ciExec({ command: "echo hello", basePath });
        const output = out.output();

        expect(output).toContain("✓ repo-a");
        expect(output).toContain("✓ repo-b");
        expect(output).toContain("hello");
        expect(output).toContain("Successful: 2");
      } finally {
        out.restore();
        await cleanup();
      }
    });

    test("quiet mode suppresses empty output", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
      ]);
      const out = captureOutput();

      try {
        await ciExec({ command: "true", basePath, quiet: true });
        const output = out.output();
        // Should only have the summary line, not the repo name
        expect(output).not.toContain("✓ repo-a");
        expect(output).toContain("Successful: 1");
      } finally {
        out.restore();
        await cleanup();
      }
    });
  });

  describe("ciClean", () => {
    test("shows all-clean message when nothing to clean", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "clean-repo" },
      ]);
      const out = captureOutput();

      try {
        await ciClean({ basePath });
        expect(out.output()).toContain("All repositories are already clean");
      } finally {
        out.restore();
        await cleanup();
      }
    });

    test("dry-run lists what would be cleaned", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "dirty-repo", staged: true },
      ]);
      const out = captureOutput();

      try {
        await ciClean({ basePath, dryRun: true });
        const output = out.output();
        expect(output).toContain("Would clean 1 repositories");
        expect(output).toContain("dirty-repo");
      } finally {
        out.restore();
        await cleanup();
      }
    });

    test("refuses without --force in non-interactive mode", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "dirty-repo", staged: true },
      ]);
      const out = captureOutput();

      // Mock process.exit to prevent test from exiting
      const exitSpy = spyOn(process, "exit").mockImplementation((() => {}) as (
        code?: number,
      ) => never);

      try {
        await ciClean({ basePath });
        expect(out.errorOutput()).toContain("--force");
        expect(exitSpy).toHaveBeenCalledWith(1);
      } finally {
        out.restore();
        exitSpy.mockRestore();
        await cleanup();
      }
    });
  });

  describe("ciConfig", () => {
    test("lists config with defaults", async () => {
      const out = captureOutput();

      try {
        await ciConfig({ list: true });
        const output = out.output();
        expect(output).toContain("github.host:");
        expect(output).toContain("parallel:");
        expect(output).toContain("timeout:");
      } finally {
        out.restore();
      }
    });
  });

  describe("ciCheckout", () => {
    test("switches branches across repos", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
        { name: "repo-b" },
      ]);
      const out = captureOutput();

      try {
        await ciCheckout({ basePath, branch: "main" });
        const output = out.output();
        expect(output).toContain("repo-a");
        expect(output).toContain("repo-b");
        expect(output).toContain("Switched:");
        expect(output).toContain("Errors:");
      } finally {
        out.restore();
        await cleanup();
      }
    });
  });

  describe("ciFetch", () => {
    test("dry-run lists repos", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "repo-a" },
        { name: "repo-b" },
      ]);
      const out = captureOutput();

      try {
        await ciFetch({ basePath, dryRun: true });
        const output = out.output();
        expect(output).toContain("Would fetch 2 repositories");
        expect(output).toContain("repo-a");
        expect(output).toContain("repo-b");
      } finally {
        out.restore();
        await cleanup();
      }
    });
  });

  describe("ciPull", () => {
    test("dry-run skips no-upstream repos and shows summary", async () => {
      const { basePath, cleanup } = await createTempRepoDir([
        { name: "no-upstream-a" },
        { name: "no-upstream-b" },
      ]);
      const out = captureOutput();

      try {
        await ciPull({ basePath, dryRun: true });
        const output = out.output();

        expect(output).toContain("no-upstream-a");
        expect(output).toContain("no-upstream-b");
        expect(output).toContain("skipped (no upstream)");
        expect(output).toContain(
          "Would update: 0  Up-to-date: 0  Diverged: 0  Skipped: 2",
        );
      } finally {
        out.restore();
        await cleanup();
      }
    });
  });

  describe("ciClone", () => {
    test("skips existing repos with skipExisting instead of pulling", async () => {
      const tempDir = join(
        tmpdir(),
        `repos-ciclone-${randomUUID().slice(0, 8)}`,
      );
      await mkdir(join(tempDir, "existing-repo"), { recursive: true });
      const originalCwd = process.cwd();
      process.chdir(tempDir);

      const listReposSpy = spyOn(github, "listRepos").mockResolvedValue([
        makeGitHubRepo("existing-repo"),
      ]);
      const getGitHubConfigSpy = spyOn(
        github,
        "getGitHubConfig",
      ).mockResolvedValue({
        host: "github.com",
        apiUrl: "https://api.github.com",
      });
      const exitSpy = spyOn(process, "exit").mockImplementation((() => {
        throw new Error("process.exit called");
      }) as never);
      const out = captureOutput();

      try {
        await ciClone({ org: "test-org", skipExisting: true });
        const output = out.output();

        expect(output).toContain("skipped");
        expect(output).toContain("Skipped: 1");
        expect(output).not.toContain("Pulled: 1");
      } finally {
        out.restore();
        listReposSpy.mockRestore();
        getGitHubConfigSpy.mockRestore();
        exitSpy.mockRestore();
        process.chdir(originalCwd);
        await rm(tempDir, { recursive: true, force: true });
      }
    });

    test("dry run with skipExisting previews existing repos as 'would skip'", async () => {
      const tempDir = join(
        tmpdir(),
        `repos-ciclone-${randomUUID().slice(0, 8)}`,
      );
      await mkdir(join(tempDir, "existing-repo"), { recursive: true });
      const originalCwd = process.cwd();
      process.chdir(tempDir);

      const listReposSpy = spyOn(github, "listRepos").mockResolvedValue([
        makeGitHubRepo("existing-repo"),
      ]);
      const getGitHubConfigSpy = spyOn(
        github,
        "getGitHubConfig",
      ).mockResolvedValue({
        host: "github.com",
        apiUrl: "https://api.github.com",
      });
      const exitSpy = spyOn(process, "exit").mockImplementation((() => {
        throw new Error("process.exit called");
      }) as never);
      const out = captureOutput();

      try {
        await ciClone({ org: "test-org", skipExisting: true, dryRun: true });
        const output = out.output();

        expect(output).toContain("would skip");
        expect(output).not.toContain("would pull");
      } finally {
        out.restore();
        listReposSpy.mockRestore();
        getGitHubConfigSpy.mockRestore();
        exitSpy.mockRestore();
        process.chdir(originalCwd);
        await rm(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe("exit codes in non-interactive mode", () => {
    afterEach(() => {
      // Prevent a failing-operation test from leaking a non-zero exit
      // code into the rest of the test run. Note: assigning `undefined`
      // does not actually clear a previously-set process.exitCode, so
      // reset to 0 explicitly.
      process.exitCode = 0;
    });

    describe("ciExec", () => {
      test("sets process.exitCode = 1 when a repo command fails", async () => {
        const { basePath, cleanup } = await createTempRepoDir([
          { name: "repo-a" },
          { name: "repo-b" },
        ]);
        const out = captureOutput();

        try {
          await ciExec({ command: "exit 1", basePath });
          expect(out.output()).toContain("Failed: 2");
          expect(process.exitCode).toBe(1);
        } finally {
          out.restore();
          await cleanup();
        }
      });

      test("leaves process.exitCode at 0/undefined when all repos succeed", async () => {
        const { basePath, cleanup } = await createTempRepoDir([
          { name: "repo-a" },
          { name: "repo-b" },
        ]);
        const out = captureOutput();

        try {
          await ciExec({ command: "true", basePath });
          expect(out.output()).toContain("Successful: 2");
          expect(process.exitCode).toBeFalsy();
        } finally {
          out.restore();
          await cleanup();
        }
      });
    });

    describe("ciClone", () => {
      test("sets process.exitCode = 1 when a repo fails to clone", async () => {
        const tempDir = join(
          tmpdir(),
          `repos-ciclone-${randomUUID().slice(0, 8)}`,
        );
        await mkdir(tempDir, { recursive: true });
        const originalCwd = process.cwd();
        process.chdir(tempDir);

        const listReposSpy = spyOn(github, "listRepos").mockResolvedValue([
          makeGitHubRepo("new-repo"),
        ]);
        const getGitHubConfigSpy = spyOn(
          github,
          "getGitHubConfig",
        ).mockResolvedValue({
          host: "github.com",
          apiUrl: "https://api.github.com",
        });
        const cloneOrPullSpy = spyOn(
          cloneActions,
          "cloneOrPullRepo",
        ).mockResolvedValue({
          name: "new-repo",
          success: false,
          message: "error",
          error: "Clone failed",
        });
        const out = captureOutput();

        try {
          await ciClone({ org: "test-org" });
          const output = out.output();

          expect(output).toContain("Failed: 1");
          expect(process.exitCode).toBe(1);
        } finally {
          out.restore();
          listReposSpy.mockRestore();
          getGitHubConfigSpy.mockRestore();
          cloneOrPullSpy.mockRestore();
          process.chdir(originalCwd);
          await rm(tempDir, { recursive: true, force: true });
        }
      });

      test("leaves process.exitCode at 0/undefined when all repos clone successfully", async () => {
        const tempDir = join(
          tmpdir(),
          `repos-ciclone-${randomUUID().slice(0, 8)}`,
        );
        await mkdir(tempDir, { recursive: true });
        const originalCwd = process.cwd();
        process.chdir(tempDir);

        const listReposSpy = spyOn(github, "listRepos").mockResolvedValue([
          makeGitHubRepo("new-repo"),
        ]);
        const getGitHubConfigSpy = spyOn(
          github,
          "getGitHubConfig",
        ).mockResolvedValue({
          host: "github.com",
          apiUrl: "https://api.github.com",
        });
        const cloneOrPullSpy = spyOn(
          cloneActions,
          "cloneOrPullRepo",
        ).mockResolvedValue({
          name: "new-repo",
          success: true,
          message: "cloned",
        });
        const out = captureOutput();

        try {
          await ciClone({ org: "test-org" });
          const output = out.output();

          expect(output).toContain("Cloned: 1");
          expect(process.exitCode).toBeFalsy();
        } finally {
          out.restore();
          listReposSpy.mockRestore();
          getGitHubConfigSpy.mockRestore();
          cloneOrPullSpy.mockRestore();
          process.chdir(originalCwd);
          await rm(tempDir, { recursive: true, force: true });
        }
      });
    });
  });
});
