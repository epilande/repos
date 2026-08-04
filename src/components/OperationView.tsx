import type { ReactNode } from "react";
import { Box, Text } from "ink";
import Spinner from "ink-spinner";
import { isInteractive } from "../lib/tty.js";
import { ProgressBar } from "./ProgressBar.js";
import { ReturnHint } from "./Summary.js";
import type { ProgressState } from "../hooks/useParallelRun.js";

interface OperationHeaderProps {
  title: string;
  repoCount: number;
  parallel: number;
  suffix?: string;
}

export function OperationHeader({
  title,
  repoCount,
  parallel,
  suffix,
}: OperationHeaderProps) {
  return (
    <Box marginBottom={1}>
      <Text bold color="cyan">
        {title}
      </Text>
      <Text dimColor>
        {" "}
        • {repoCount} repos • parallel: {parallel}
        {suffix}
      </Text>
    </Box>
  );
}

interface FindingViewProps {
  message?: string;
  cancelling?: boolean;
}

export function FindingView({
  message = "Finding repositories...",
  cancelling = false,
}: FindingViewProps) {
  return (
    <Box flexDirection="column" padding={1}>
      <Box>
        <Text color={cancelling ? "yellow" : "cyan"}>
          <Spinner type="dots" />
        </Text>
        <Box marginLeft={1}>
          {cancelling ? (
            <Text color="yellow">Cancelling...</Text>
          ) : (
            <Text>{message}</Text>
          )}
        </Box>
      </Box>
      {!cancelling && isInteractive() && (
        <Box marginTop={1}>
          <Text dimColor>Esc Cancel</Text>
        </Box>
      )}
    </Box>
  );
}

interface ErrorViewProps {
  error: string;
  showReturnHint: boolean;
  children?: ReactNode;
}

export function ErrorView({ error, showReturnHint, children }: ErrorViewProps) {
  return (
    <Box flexDirection="column" padding={1}>
      <Text color="red">Error: {error}</Text>
      {children}
      <ReturnHint visible={showReturnHint} />
    </Box>
  );
}

interface OperationProgressProps {
  progress: ProgressState;
  cancelling: boolean;
  width?: number;
  label?: string;
}

export function OperationProgress({
  progress,
  cancelling,
  width = 40,
  label,
}: OperationProgressProps) {
  return (
    <>
      <Box marginBottom={1}>
        <ProgressBar
          value={progress.completed}
          total={progress.total}
          width={width}
          label={label}
        />
      </Box>
      {cancelling ? (
        <Box marginTop={1}>
          <Text color="yellow">
            <Spinner type="dots" />
          </Text>
          <Box marginLeft={1}>
            <Text color="yellow">
              Cancelling... waiting for in-progress operations to finish
            </Text>
          </Box>
        </Box>
      ) : (
        isInteractive() && (
          <Box marginTop={1}>
            <Text dimColor>Esc Cancel</Text>
          </Box>
        )
      )}
    </>
  );
}

interface CancelledNoticeProps {
  processed: number;
  total: number;
  verb?: string;
}

export function CancelledNotice({
  processed,
  total,
  verb = "processed",
}: CancelledNoticeProps) {
  return (
    <Box marginTop={1}>
      <Text color="yellow">
        Operation cancelled. {processed} of {total} repositories {verb}.
      </Text>
    </Box>
  );
}
