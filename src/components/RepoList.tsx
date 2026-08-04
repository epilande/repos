import { Box, Text } from "ink";
import type { RepoOperationResult } from "../types.js";

interface RepoListProps {
  repos: string[];
  maxShow?: number;
}

export function RepoList({ repos, maxShow = 10 }: RepoListProps) {
  const showRepos = repos.slice(0, maxShow);
  const remaining = repos.length - maxShow;

  return (
    <Box flexDirection="column">
      {showRepos.map((repo) => (
        <Text key={repo} color="yellow">
          • {repo}
        </Text>
      ))}
      {remaining > 0 && <Text dimColor>... and {remaining} more</Text>}
    </Box>
  );
}

interface ResultListProps {
  results: RepoOperationResult[];
  showOnly?: ("success" | "error" | "skipped")[];
  maxShow?: number;
  title?: string;
  titleColor?: string;
  /**
   * Render fixed-width icon/name/message columns with the error inline, instead
   * of the default inline layout with the error on its own line.
   */
  columnar?: boolean;
  /** Columnar only: width of the name column, truncated at width - 2. */
  nameWidth?: number;
  /** Columnar only: width of the message column. */
  messageWidth?: number;
  /** Columnar only: message color for failed results. */
  failureColor?: string;
  /** Columnar only: wrap details in parentheses instead of printing them bare. */
  detailsInParens?: boolean;
}

export function getResultStyle(result: RepoOperationResult): {
  icon: string;
  color: string;
} {
  if (result.success) {
    if (result.message === "created") {
      return { icon: "+", color: "green" };
    }
    if (result.message === "updated" || result.message === "would update") {
      return { icon: "↓", color: "green" };
    }
    return { icon: "✓", color: "green" };
  }
  if (result.message === "skipped" || result.message === "would fail") {
    return { icon: "⚠", color: "yellow" };
  }
  if (result.message === "not found") {
    return { icon: "?", color: "yellow" };
  }
  return { icon: "✗", color: "red" };
}

function ColumnarRow({
  result,
  nameWidth,
  messageWidth,
  failureColor,
  detailsInParens,
}: {
  result: RepoOperationResult;
  nameWidth: number;
  messageWidth: number;
  failureColor: string;
  detailsInParens: boolean;
}) {
  const { icon, color } = getResultStyle(result);
  const maxName = nameWidth - 2;

  return (
    <Box>
      <Box width={3}>
        <Text color={color}>{icon}</Text>
      </Box>
      <Box width={nameWidth}>
        <Text>
          {result.name.slice(0, maxName)}
          {result.name.length > maxName ? "…" : ""}
        </Text>
      </Box>
      <Box width={messageWidth}>
        <Text color={result.success ? "green" : failureColor}>
          {result.message}
        </Text>
      </Box>
      {result.details && (
        <Text dimColor>
          {detailsInParens ? `(${result.details})` : result.details}
        </Text>
      )}
      {result.error && <Text dimColor>({result.error})</Text>}
    </Box>
  );
}

function InlineRow({ result }: { result: RepoOperationResult }) {
  const { icon, color } = getResultStyle(result);

  return (
    <Box flexDirection="column">
      <Box>
        <Text color={color}>{icon}</Text>
        <Box marginLeft={1}>
          <Text>{result.name}</Text>
        </Box>
        <Box marginLeft={1}>
          <Text dimColor>
            - {result.message}
            {result.details && ` (${result.details})`}
          </Text>
        </Box>
      </Box>
      {result.error && (
        <Box marginLeft={3}>
          <Text color="red" dimColor>
            {result.error}
          </Text>
        </Box>
      )}
    </Box>
  );
}

export function ResultList({
  results,
  showOnly,
  maxShow = 50,
  title,
  titleColor,
  columnar = false,
  nameWidth = 28,
  messageWidth = 16,
  failureColor = "red",
  detailsInParens = true,
}: ResultListProps) {
  let filteredResults = results;

  if (showOnly) {
    filteredResults = results.filter((r) => {
      if (showOnly.includes("success") && r.success) return true;
      if (showOnly.includes("error") && !r.success && r.message !== "skipped")
        return true;
      if (showOnly.includes("skipped") && r.message === "skipped") return true;
      return false;
    });
  }

  const showResults = filteredResults.slice(0, maxShow);
  const remaining = filteredResults.length - maxShow;

  if (title && filteredResults.length === 0) return null;

  return (
    <Box flexDirection="column" marginBottom={title ? 1 : 0}>
      {title && (
        <Text color={titleColor} bold>
          {title} ({filteredResults.length}):
        </Text>
      )}
      {showResults.map((result) =>
        columnar ? (
          <ColumnarRow
            key={result.name}
            result={result}
            nameWidth={nameWidth}
            messageWidth={messageWidth}
            failureColor={failureColor}
            detailsInParens={detailsInParens}
          />
        ) : (
          <InlineRow key={result.name} result={result} />
        ),
      )}
      {remaining > 0 &&
        // Columnar tables indent the overflow line by one, inline lists do not.
        (columnar ? (
          <Text dimColor> ... and {remaining} more</Text>
        ) : (
          <Text dimColor>... and {remaining} more</Text>
        ))}
    </Box>
  );
}
