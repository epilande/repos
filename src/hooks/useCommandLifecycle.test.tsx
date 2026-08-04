import { describe, test, expect } from "bun:test";
import React from "react";
import { Text } from "ink";
import { render } from "ink-testing-library";
import { useCommandLifecycle } from "./useCommandLifecycle.js";
import { waitFor } from "../../tests/helpers/ink-test-utils.js";

const ESCAPE = "\x1B";
const DELETE = "\x7F";

interface HarnessProps {
  canCancel: boolean;
  isDone: boolean;
  onCancel: () => void;
  onComplete: () => void;
}

function LifecycleHarness(props: HarnessProps) {
  useCommandLifecycle(props);
  return <Text>lifecycle ready</Text>;
}

/**
 * Ink processes stdin asynchronously, so retry the keypress until the handler
 * fires (or we give up and let the assertion report the failure).
 */
async function pressUntil(
  write: (data: string) => void,
  key: string,
  fired: () => boolean,
) {
  for (let attempt = 0; attempt < 5 && !fired(); attempt++) {
    write(key);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe("useCommandLifecycle", () => {
  test("Delete goes back when the command is done", async () => {
    let completed = false;
    let cancelled = false;

    const { lastFrame, stdin, unmount } = render(
      <LifecycleHarness
        canCancel={false}
        isDone={true}
        onCancel={() => {
          cancelled = true;
        }}
        onComplete={() => {
          completed = true;
        }}
      />,
    );

    try {
      await waitFor(() => lastFrame()?.includes("lifecycle ready") ?? false);
      await pressUntil(
        (data) => stdin.write(data),
        DELETE,
        () => completed,
      );

      expect(completed).toBe(true);
      expect(cancelled).toBe(false);
    } finally {
      unmount();
    }
  });

  test("Delete is ignored while the command is still running", async () => {
    let completed = false;
    let cancelled = false;

    const { lastFrame, stdin, unmount } = render(
      <LifecycleHarness
        canCancel={true}
        isDone={false}
        onCancel={() => {
          cancelled = true;
        }}
        onComplete={() => {
          completed = true;
        }}
      />,
    );

    try {
      await waitFor(() => lastFrame()?.includes("lifecycle ready") ?? false);
      stdin.write(DELETE);
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(completed).toBe(false);
      expect(cancelled).toBe(false);
    } finally {
      unmount();
    }
  });

  test("Escape cancels while running and goes back when done", async () => {
    let completed = false;
    let cancelled = false;

    const running = render(
      <LifecycleHarness
        canCancel={true}
        isDone={false}
        onCancel={() => {
          cancelled = true;
        }}
        onComplete={() => {
          completed = true;
        }}
      />,
    );

    try {
      await waitFor(
        () => running.lastFrame()?.includes("lifecycle ready") ?? false,
      );
      await pressUntil(
        (data) => running.stdin.write(data),
        ESCAPE,
        () => cancelled,
      );

      expect(cancelled).toBe(true);
      expect(completed).toBe(false);
    } finally {
      running.unmount();
    }

    const done = render(
      <LifecycleHarness
        canCancel={false}
        isDone={true}
        onCancel={() => {
          cancelled = true;
        }}
        onComplete={() => {
          completed = true;
        }}
      />,
    );

    try {
      await waitFor(
        () => done.lastFrame()?.includes("lifecycle ready") ?? false,
      );
      await pressUntil(
        (data) => done.stdin.write(data),
        ESCAPE,
        () => completed,
      );

      expect(completed).toBe(true);
    } finally {
      done.unmount();
    }
  });
});
