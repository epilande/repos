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

export function ResultList({
  results,
  showOnly,
  maxShow = 50,
  title,
  titleColor,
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
      {showResults.map((result) => {
        const { icon, color } = getResultStyle(result);
        return (
          <Box key={result.name} flexDirection="column">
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
      })}
      {remaining > 0 && <Text dimColor>... and {remaining} more</Text>}
    </Box>
  );
}
