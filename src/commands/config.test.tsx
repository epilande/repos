import { describe, test, expect } from "bun:test";
import React from "react";
import { render } from "ink-testing-library";
import { join } from "path";
import { ConfigApp } from "./config.js";
import { createEmptyTempDir } from "../../tests/helpers/temp-repos.js";
import { waitFor } from "../../tests/helpers/ink-test-utils.js";

// ConfigApp reads and writes .reposrc.json relative to the cwd, so each test
// runs inside a throwaway directory.
async function inTempCwd(run: (path: string) => Promise<void>): Promise<void> {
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

describe("ConfigApp", () => {
  describe("listing", () => {
    test("shows every supported value", async () => {
      await inTempCwd(async () => {
        const { lastFrame, unmount } = render(
          <ConfigApp options={{ list: true }} onComplete={() => {}} />,
        );

        await waitFor(
          () => lastFrame()?.includes("Current Configuration") ?? false,
        );

        const frame = lastFrame();
        expect(frame).toContain("github.host");
        expect(frame).toContain("github.apiUrl");
        expect(frame).toContain("org");
        expect(frame).toContain("daysThreshold");
        expect(frame).toContain("parallel");
        expect(frame).toContain("timeout");
        expect(frame).toContain("diffMaxLines");
        unmount();
      });
    });
  });

  describe("--set", () => {
    test("saves a valid value", async () => {
      await inTempCwd(async (path) => {
        const { lastFrame, unmount } = render(
          <ConfigApp
            options={{ set: "parallel", value: "20" }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Set parallel") ?? false);

        expect(lastFrame()).toContain("Set parallel = 20");
        const saved = await Bun.file(join(path, ".reposrc.json")).json();
        expect(saved.parallel).toBe(20);
        unmount();
      });
    });

    test("shows an error and saves nothing for an unsupported key", async () => {
      await inTempCwd(async (path) => {
        const { lastFrame, unmount } = render(
          <ConfigApp
            options={{ set: "notARealKey", value: "x" }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Error:") ?? false);

        const frame = lastFrame();
        expect(frame).toContain("Unsupported config key");
        expect(frame).toContain("notARealKey");
        expect(frame).not.toContain("Set notARealKey");
        expect(await Bun.file(join(path, ".reposrc.json")).exists()).toBe(
          false,
        );
        unmount();
      });
    });

    test("shows an error and saves nothing for an invalid value", async () => {
      await inTempCwd(async (path) => {
        const { lastFrame, unmount } = render(
          <ConfigApp
            options={{ set: "parallel", value: "abc" }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Error:") ?? false);

        const frame = lastFrame();
        expect(frame).toContain("Invalid value for parallel");
        expect(frame).not.toContain("Unsupported config key");
        expect(await Bun.file(join(path, ".reposrc.json")).exists()).toBe(
          false,
        );
        unmount();
      });
    });

    test("accepts a github object", async () => {
      await inTempCwd(async (path) => {
        const { lastFrame, unmount } = render(
          <ConfigApp
            options={{
              set: "github",
              value: '{"host":"ghe.example.com"}',
            }}
            onComplete={() => {}}
          />,
        );

        await waitFor(() => lastFrame()?.includes("Set github") ?? false);

        const saved = await Bun.file(join(path, ".reposrc.json")).json();
        expect(saved.github.host).toBe("ghe.example.com");
        unmount();
      });
    });
  });
});
