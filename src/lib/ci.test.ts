import { describe, test, expect, spyOn } from "bun:test";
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
import {
  createTempRepoDir,
  createEmptyTempDir,
} from "../../tests/helpers/temp-repos.js";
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
        expect(output).toContain("diffMaxLines:");
      } finally {
        out.restore();
      }
    });

    describe("--set", () => {
      // ciConfig reads and writes .reposrc.json relative to the cwd, so each
      // test runs inside a throwaway directory.
      async function inTempCwd(
        run: (path: string) => Promise<void>,
      ): Promise<void> {
        const { path, cleanup } = await createEmptyTempDir();
        const originalCwd = process.cwd();
        process.chdir(path);
        try {
          await run(path);
        } finally {
          process.chdir(originalCwd);
          await cleanup();
        }
      }

      function mockExit() {
        return spyOn(process, "exit").mockImplementation((() => {
          throw new Error("process.exit called");
        }) as never);
      }

      test("saves a valid value", async () => {
        await inTempCwd(async (path) => {
          const out = captureOutput();
          try {
            await ciConfig({ set: "parallel", value: "20" });
            expect(out.output()).toContain("Set parallel = 20");

            const saved = await Bun.file(join(path, ".reposrc.json")).json();
            expect(saved.parallel).toBe(20);
          } finally {
            out.restore();
          }
        });
      });

      test("errors and exits non-zero for an unsupported key", async () => {
        await inTempCwd(async (path) => {
          const out = captureOutput();
          const exitSpy = mockExit();
          try {
            await expect(
              ciConfig({ set: "notARealKey", value: "x" }),
            ).rejects.toThrow("process.exit called");

            expect(out.errorOutput()).toContain(
              "Unsupported config key: notARealKey",
            );
            expect(out.errorOutput()).toContain("Supported keys:");
            expect(exitSpy).toHaveBeenCalledWith(1);
            expect(await Bun.file(join(path, ".reposrc.json")).exists()).toBe(
              false,
            );
          } finally {
            out.restore();
            exitSpy.mockRestore();
          }
        });
      });

      test("errors and exits non-zero for an invalid value", async () => {
        await inTempCwd(async (path) => {
          const out = captureOutput();
          const exitSpy = mockExit();
          try {
            await expect(
              ciConfig({ set: "parallel", value: "abc" }),
            ).rejects.toThrow("process.exit called");

            expect(out.errorOutput()).toContain("Invalid value for parallel");
            expect(out.errorOutput()).not.toContain("Unsupported config key");
            expect(exitSpy).toHaveBeenCalledWith(1);
            expect(await Bun.file(join(path, ".reposrc.json")).exists()).toBe(
              false,
            );
          } finally {
            out.restore();
            exitSpy.mockRestore();
          }
        });
      });

      test("accepts a github object", async () => {
        await inTempCwd(async (path) => {
          const out = captureOutput();
          try {
            await ciConfig({
              set: "github",
              value:
                '{"host":"ghe.example.com","apiUrl":"https://ghe.example.com/api/v3"}',
            });

            const saved = await Bun.file(join(path, ".reposrc.json")).json();
            expect(saved.github).toEqual({
              host: "ghe.example.com",
              apiUrl: "https://ghe.example.com/api/v3",
            });
          } finally {
            out.restore();
          }
        });
      });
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
});
