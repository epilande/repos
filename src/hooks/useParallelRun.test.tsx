import { describe, test, expect } from "bun:test";
import React, { useEffect, useRef } from "react";
import { Text } from "ink";
import { render } from "ink-testing-library";
import { useParallelRun, type ParallelRun } from "./useParallelRun.js";
import { waitFor } from "../../tests/helpers/ink-test-utils.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface RunOutcome {
  results: string[];
  cancelled: boolean;
}

interface HarnessProps {
  items: string[];
  operation: (item: string, index: number) => Promise<string | null>;
  concurrency?: number;
  autoRun?: boolean;
  onApi?: (api: ParallelRun<string>) => void;
  onDone?: (outcome: RunOutcome) => void;
}

function ParallelHarness({
  items,
  operation,
  concurrency = 2,
  autoRun = true,
  onApi,
  onDone,
}: HarnessProps) {
  const api = useParallelRun<string>();
  const apiRef = useRef(api);
  apiRef.current = api;
  const operationRef = useRef(operation);
  operationRef.current = operation;
  const onApiRef = useRef(onApi);
  onApiRef.current = onApi;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const { run } = api;

  useEffect(() => {
    onApiRef.current?.(apiRef.current);
    if (!autoRun) return;
    run(
      items,
      (item, index) => operationRef.current(item, index),
      concurrency,
    ).then((outcome) => onDoneRef.current?.(outcome));
  }, [items, concurrency, autoRun, run]);

  return (
    <Text>
      {api.progress.completed}/{api.progress.total} [{api.results.join(",")}]
    </Text>
  );
}

describe("useParallelRun", () => {
  test("keeps results in item order and drops null results", async () => {
    const items = ["a", "b", "c"];
    const outcomes: RunOutcome[] = [];

    const { lastFrame, unmount } = render(
      <ParallelHarness
        items={items}
        concurrency={3}
        operation={async (item) => {
          // "a" finishes last but must still come first in the results.
          await sleep(item === "a" ? 60 : 10);
          return item === "b" ? null : item.toUpperCase();
        }}
        onDone={(outcome) => outcomes.push(outcome)}
      />,
    );

    try {
      await waitFor(() => outcomes.length > 0);

      expect(outcomes[0]!.results).toEqual(["A", "C"]);
      expect(outcomes[0]!.cancelled).toBe(false);
      expect(lastFrame()).toContain("3/3");
      expect(lastFrame()).toContain("[A,C]");
    } finally {
      unmount();
    }
  });

  test("stops early when a cancel is requested mid-run", async () => {
    const items = ["a", "b", "c", "d"];
    const processed: string[] = [];
    const apis: ParallelRun<string>[] = [];
    const outcomes: RunOutcome[] = [];

    const { unmount } = render(
      <ParallelHarness
        items={items}
        concurrency={1}
        operation={async (item) => {
          processed.push(item);
          if (item === "a") apis[0]!.requestCancel();
          await sleep(5);
          return item.toUpperCase();
        }}
        onApi={(api) => apis.push(api)}
        onDone={(outcome) => outcomes.push(outcome)}
      />,
    );

    try {
      await waitFor(() => outcomes.length > 0);

      expect(outcomes[0]!.cancelled).toBe(true);
      expect(processed).toEqual(["a"]);
      expect(outcomes[0]!.results).toEqual(["A"]);
    } finally {
      unmount();
    }
  });

  test("resolves after unmount without touching state", async () => {
    const items = ["a", "b"];
    const apis: ParallelRun<string>[] = [];
    const outcomes: RunOutcome[] = [];

    const { unmount } = render(
      <ParallelHarness
        items={items}
        concurrency={1}
        operation={async (item) => {
          await sleep(40);
          return item;
        }}
        onApi={(api) => apis.push(api)}
        onDone={(outcome) => outcomes.push(outcome)}
      />,
    );

    await waitFor(() => apis.length > 0);
    expect(apis[0]!.isMounted()).toBe(true);

    unmount();

    await waitFor(() => outcomes.length > 0);
    expect(apis[0]!.isMounted()).toBe(false);
    expect(outcomes[0]!.results).toEqual(["a", "b"]);
  });

  test("keeps a pending cancel until resetCancel is called", async () => {
    const apis: ParallelRun<string>[] = [];

    const { unmount } = render(
      <ParallelHarness
        items={["a", "b"]}
        autoRun={false}
        operation={async (item) => item}
        onApi={(api) => apis.push(api)}
      />,
    );

    try {
      await waitFor(() => apis.length > 0);
      const api = apis[0]!;

      api.requestCancel();

      const first = await api.run(["a", "b"], async (item) => item, 1);
      expect(first.cancelled).toBe(true);
      expect(first.results).toEqual([]);
      expect(api.isCancelRequested()).toBe(true);

      api.resetCancel();

      const second = await api.run(["a", "b"], async (item) => item, 1);
      expect(second.cancelled).toBe(false);
      expect(second.results).toEqual(["a", "b"]);
    } finally {
      unmount();
    }
  });
});
