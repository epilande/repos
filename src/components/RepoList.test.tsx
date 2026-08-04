import { describe, test, expect } from "bun:test";
import React from "react";
import { render } from "ink-testing-library";
import { RepoList, ResultList, getResultStyle } from "./RepoList.js";
import type { RepoOperationResult } from "../types.js";

function result(
  overrides: Partial<RepoOperationResult> & { name: string },
): RepoOperationResult {
  return { success: true, message: "fetched", ...overrides };
}

describe("getResultStyle", () => {
  test("marks created repos with +", () => {
    expect(getResultStyle(result({ name: "a", message: "created" }))).toEqual({
      icon: "+",
      color: "green",
    });
  });

  test("marks updated repos with ↓", () => {
    expect(getResultStyle(result({ name: "a", message: "updated" }))).toEqual({
      icon: "↓",
      color: "green",
    });
    expect(
      getResultStyle(result({ name: "a", message: "would update" })),
    ).toEqual({ icon: "↓", color: "green" });
  });

  test("marks other successes with ✓", () => {
    expect(
      getResultStyle(result({ name: "a", message: "up-to-date" })),
    ).toEqual({ icon: "✓", color: "green" });
  });

  test("marks skipped and diverged repos with ⚠", () => {
    expect(
      getResultStyle(result({ name: "a", success: false, message: "skipped" })),
    ).toEqual({ icon: "⚠", color: "yellow" });
    expect(
      getResultStyle(
        result({ name: "a", success: false, message: "would fail" }),
      ),
    ).toEqual({ icon: "⚠", color: "yellow" });
  });

  test("marks a missing branch with ?", () => {
    expect(
      getResultStyle(
        result({ name: "a", success: false, message: "not found" }),
      ),
    ).toEqual({ icon: "?", color: "yellow" });
  });

  test("marks failures with ✗", () => {
    expect(
      getResultStyle(result({ name: "a", success: false, message: "error" })),
    ).toEqual({ icon: "✗", color: "red" });
  });
});

describe("RepoList", () => {
  test("truncates the list at maxShow", () => {
    const { lastFrame } = render(
      <RepoList repos={["a", "b", "c"]} maxShow={2} />,
    );

    expect(lastFrame()).toContain("• a");
    expect(lastFrame()).toContain("• b");
    expect(lastFrame()).toContain("... and 1 more");
  });
});

describe("ResultList", () => {
  test("renders message and details inline by default", () => {
    const { lastFrame } = render(
      <ResultList
        results={[
          result({
            name: "repo-a",
            message: "cleaned",
            details: "3 files",
          }),
          result({
            name: "repo-b",
            success: false,
            message: "error",
            error: "boom",
          }),
        ]}
      />,
    );

    const frame = lastFrame()!;
    expect(frame).toContain("- cleaned (3 files)");
    expect(frame).toContain("repo-b");
    // The error gets its own line in the inline layout.
    expect(frame.split("\n").some((line) => line.trim() === "boom")).toBe(true);
  });

  test("renders fixed-width columns with the error inline when columnar", () => {
    const { lastFrame } = render(
      <ResultList
        results={[
          result({
            name: "repo-with-a-very-long-name-here",
            success: false,
            message: "error",
            error: "boom",
          }),
        ]}
        columnar
      />,
    );

    const frame = lastFrame()!;
    expect(frame).toContain("repo-with-a-very-long-name…");
    expect(frame).toContain("(boom)");
    expect(frame).not.toContain("- error");
  });

  test("renders columnar details bare when detailsInParens is false", () => {
    const { lastFrame } = render(
      <ResultList
        results={[
          result({ name: "repo-a", message: "switched", details: "main" }),
        ]}
        columnar
        detailsInParens={false}
      />,
    );

    const frame = lastFrame()!;
    expect(frame).toContain("switched");
    expect(frame).toContain("main");
    expect(frame).not.toContain("(main)");
  });

  test("indents the overflow line only in the columnar layout", () => {
    const results = [
      result({ name: "repo-a" }),
      result({ name: "repo-b" }),
      result({ name: "repo-c" }),
    ];

    const columnar = render(
      <ResultList results={results} maxShow={2} columnar />,
    ).lastFrame()!;
    const inline = render(
      <ResultList results={results} maxShow={2} />,
    ).lastFrame()!;

    expect(columnar).toContain("\n ... and 1 more");
    expect(inline).toContain("\n... and 1 more");
    expect(inline).not.toContain("\n ... and 1 more");
  });

  test("hides a titled section when nothing matches the filter", () => {
    const { lastFrame } = render(
      <ResultList
        results={[result({ name: "repo-a" })]}
        showOnly={["error"]}
        title="Errors"
        titleColor="red"
      />,
    );

    expect(lastFrame()).toBe("");
  });

  test("counts filtered results in the title", () => {
    const { lastFrame } = render(
      <ResultList
        results={[
          result({ name: "repo-a" }),
          result({ name: "repo-b", success: false, message: "error" }),
        ]}
        showOnly={["error"]}
        title="Errors"
        titleColor="red"
      />,
    );

    expect(lastFrame()).toContain("Errors (1):");
    expect(lastFrame()).not.toContain("repo-a");
  });
});
