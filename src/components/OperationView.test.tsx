import { describe, test, expect } from "bun:test";
import React from "react";
import { render } from "ink-testing-library";
import { FindingView, OperationProgress } from "./OperationView.js";

describe("FindingView", () => {
  test("shows the message and the cancel hint while finding", () => {
    const { lastFrame } = render(<FindingView />);

    expect(lastFrame()).toContain("Finding repositories...");
    expect(lastFrame()).toContain("Esc Cancel");
  });

  test("shows a cancelling notice instead of the message", () => {
    const { lastFrame } = render(
      <FindingView message="Finding repositories with changes..." cancelling />,
    );

    expect(lastFrame()).toContain("Cancelling...");
    expect(lastFrame()).not.toContain("Finding repositories with changes...");
    expect(lastFrame()).not.toContain("Esc Cancel");
  });
});

describe("OperationProgress", () => {
  test("swaps the cancel hint for a cancelling notice", () => {
    const running = render(
      <OperationProgress
        progress={{ completed: 1, total: 4 }}
        cancelling={false}
      />,
    );
    expect(running.lastFrame()).toContain("Esc Cancel");

    const cancelling = render(
      <OperationProgress progress={{ completed: 1, total: 4 }} cancelling />,
    );
    expect(cancelling.lastFrame()).toContain("Cancelling...");
    expect(cancelling.lastFrame()).not.toContain("Esc Cancel");
  });
});
