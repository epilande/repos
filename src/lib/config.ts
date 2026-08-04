import { $ } from "bun";
import { homedir } from "os";
import { join } from "path";
import type { ReposConfig, GhCliConfig, GhCliHost } from "../types.js";
import { DEFAULT_CONFIG } from "../types.js";

const CONFIG_FILENAME = ".reposrc.json";
const GH_CONFIG_PATH = join(homedir(), ".config", "gh", "hosts.yml");

async function loadConfigFile(path: string): Promise<ReposConfig | null> {
  try {
    const file = Bun.file(path);
    if (await file.exists()) {
      const content = await file.text();
      return JSON.parse(content) as ReposConfig;
    }
  } catch {}
  return null;
}

export function getCwdConfigPath(basePath?: string): string {
  return join(basePath ?? process.cwd(), CONFIG_FILENAME);
}

export function getHomeConfigPath(): string {
  return join(homedir(), CONFIG_FILENAME);
}

export async function loadConfig(basePath?: string): Promise<ReposConfig> {
  const cwdConfig = await loadConfigFile(getCwdConfigPath(basePath));
  if (cwdConfig) return mergeConfig(DEFAULT_CONFIG, cwdConfig);

  const homeConfig = await loadConfigFile(getHomeConfigPath());
  if (homeConfig) return mergeConfig(DEFAULT_CONFIG, homeConfig);

  return { ...DEFAULT_CONFIG };
}

function mergeConfig(
  defaults: Required<ReposConfig>,
  user: ReposConfig,
): ReposConfig {
  return {
    github: {
      ...defaults.github,
      ...user.github,
    },
    org: user.org ?? defaults.org,
    daysThreshold: user.daysThreshold ?? defaults.daysThreshold,
    parallel: user.parallel ?? defaults.parallel,
    timeout: user.timeout ?? defaults.timeout,
    diffMaxLines: user.diffMaxLines ?? defaults.diffMaxLines,
  };
}

export async function saveConfig(
  config: ReposConfig,
  location: "cwd" | "home" = "cwd",
  basePath?: string,
): Promise<void> {
  const path =
    location === "cwd" ? getCwdConfigPath(basePath) : getHomeConfigPath();
  await Bun.write(path, JSON.stringify(config, null, 2) + "\n");
}

export async function configExists(
  location: "cwd" | "home" | "any" = "any",
  basePath?: string,
): Promise<boolean> {
  if (location === "cwd" || location === "any") {
    const cwdExists = await Bun.file(getCwdConfigPath(basePath)).exists();
    if (cwdExists) return true;
  }

  if (location === "home" || location === "any") {
    const homeExists = await Bun.file(getHomeConfigPath()).exists();
    if (homeExists) return true;
  }

  return false;
}

function parseGhHostsYaml(content: string): GhCliConfig {
  const hosts: Record<string, GhCliHost> = {};
  let currentHost: string | null = null;

  const lines = content.split("\n");
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;

    const hostMatch = line.match(/^(\S+):$/);
    if (hostMatch) {
      currentHost = hostMatch[1];
      hosts[currentHost] = {};
      continue;
    }

    if (currentHost) {
      const propMatch = line.match(/^\s+(\w+):\s*(.*)$/);
      if (propMatch) {
        const [, key, value] = propMatch;
        const host = hosts[currentHost];
        if (key === "oauth_token") {
          host.oauthToken = value;
        } else if (key === "user") {
          host.user = value;
        } else if (key === "git_protocol") {
          host.gitProtocol = value;
        }
      }
    }
  }

  return { hosts };
}

export async function loadGhCliConfig(): Promise<GhCliConfig | null> {
  try {
    const file = Bun.file(GH_CONFIG_PATH);
    if (await file.exists()) {
      const content = await file.text();
      return parseGhHostsYaml(content);
    }
  } catch {}
  return null;
}

export async function isGhCliConfigured(
  host: string = "github.com",
): Promise<boolean> {
  const token = await getGhCliToken(host);
  return token !== null;
}

export async function getGhCliToken(
  host: string = "github.com",
): Promise<string | null> {
  try {
    const result = await $`gh auth token --hostname ${host}`.quiet();
    if (result.exitCode === 0) {
      const token = result.text().trim();
      if (token) {
        return token;
      }
    }
  } catch {}

  const ghConfig = await loadGhCliConfig();
  if (ghConfig && host in ghConfig.hosts) {
    return ghConfig.hosts[host].oauthToken ?? null;
  }
  return null;
}

export async function getGhCliHosts(): Promise<string[]> {
  try {
    const result = await $`gh auth status 2>&1`.quiet().nothrow();
    const output = result.text();
    const hosts: string[] = [];
    for (const line of output.split("\n")) {
      const trimmed = line.trim();
      if (
        trimmed &&
        !line.startsWith(" ") &&
        !line.startsWith("\t") &&
        !trimmed.startsWith("✓") &&
        !trimmed.startsWith("X") &&
        !trimmed.startsWith("-")
      ) {
        hosts.push(trimmed);
      }
    }
    if (hosts.length > 0) {
      return hosts;
    }
  } catch {}

  const ghConfig = await loadGhCliConfig();
  if (ghConfig) {
    return Object.keys(ghConfig.hosts);
  }
  return [];
}

export function getConfigValue(config: ReposConfig, keyPath: string): unknown {
  const keys = keyPath.split(".");
  let value: unknown = config;

  for (const key of keys) {
    if (value && typeof value === "object" && key in value) {
      value = (value as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }

  return value;
}

const SETTABLE_TOP_LEVEL_KEYS = new Set<string>([
  "org",
  "daysThreshold",
  "parallel",
  "timeout",
  "diffMaxLines",
]);

const SETTABLE_GITHUB_KEYS = new Set<string>(["host", "apiUrl"]);

export const SUPPORTED_CONFIG_KEYS: readonly string[] = [
  ...SETTABLE_TOP_LEVEL_KEYS,
  "github",
  ...[...SETTABLE_GITHUB_KEYS].map((key) => `github.${key}`),
];

// Smallest accepted value per numeric key. Everything else is a string key.
const NUMERIC_KEY_MINIMUMS: Record<string, number> = {
  daysThreshold: 0,
  parallel: 1,
  timeout: 1,
  diffMaxLines: 0,
};

export type SetConfigResult =
  | { ok: true; config: ReposConfig }
  | { ok: false; reason: "unsupported-key" | "invalid-value"; message: string };

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Returns a description of what was expected, or null when the value is fine. */
function checkLeafValue(keyPath: string, value: unknown): string | null {
  const minimum = NUMERIC_KEY_MINIMUMS[keyPath];
  if (minimum !== undefined) {
    if (!Number.isInteger(value) || (value as number) < minimum) {
      return `expected a whole number >= ${minimum}`;
    }
    return null;
  }

  return isNonEmptyString(value) ? null : "expected a non-empty string";
}

function checkGithubObject(value: unknown): string | null {
  const settable = [...SETTABLE_GITHUB_KEYS].join(", ");
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return `expected an object with ${settable}`;
  }

  for (const [key, subValue] of Object.entries(value)) {
    if (!SETTABLE_GITHUB_KEYS.has(key)) {
      return `unsupported sub-key "${key}", expected only ${settable}`;
    }
    if (!isNonEmptyString(subValue)) {
      return `expected a non-empty string for github.${key}`;
    }
  }

  return null;
}

function invalidValue(
  keyPath: string,
  value: unknown,
  expectation: string,
): SetConfigResult {
  return {
    ok: false,
    reason: "invalid-value",
    message: `Invalid value for ${keyPath}: ${expectation} (got ${JSON.stringify(value)})`,
  };
}

/**
 * Sets a config value at the given dot-separated key path.
 *
 * Only the keys in `SUPPORTED_CONFIG_KEYS` can be set, and each one validates
 * its value: numeric keys require a whole number within their bounds, string
 * keys require a non-empty string, and `github` requires an object whose keys
 * are a subset of `host` and `apiUrl` (merged into the existing `github`
 * block). Returns `{ ok: true, config }` with the updated config, or
 * `{ ok: false, reason, message }` describing why the set was rejected, so
 * callers can report the failure instead of claiming success. The original
 * config is never mutated.
 */
export function setConfigValue(
  config: ReposConfig,
  keyPath: string,
  value: unknown,
): SetConfigResult {
  const keys = keyPath.split(".");

  if (keys.length === 1 && keys[0] === "github") {
    const expectation = checkGithubObject(value);
    if (expectation) return invalidValue(keyPath, value, expectation);
    return {
      ok: true,
      config: {
        ...config,
        github: {
          ...config.github,
          ...(value as Record<string, string>),
        } as ReposConfig["github"],
      },
    };
  }

  if (keys.length === 1 && SETTABLE_TOP_LEVEL_KEYS.has(keys[0])) {
    const expectation = checkLeafValue(keyPath, value);
    if (expectation) return invalidValue(keyPath, value, expectation);
    return { ok: true, config: { ...config, [keys[0]]: value } };
  }

  if (
    keys.length === 2 &&
    keys[0] === "github" &&
    SETTABLE_GITHUB_KEYS.has(keys[1])
  ) {
    const expectation = checkLeafValue(keyPath, value);
    if (expectation) return invalidValue(keyPath, value, expectation);
    return {
      ok: true,
      config: {
        ...config,
        github: {
          ...config.github,
          [keys[1]]: value,
        } as ReposConfig["github"],
      },
    };
  }

  return {
    ok: false,
    reason: "unsupported-key",
    message: `Unsupported config key: ${keyPath}. Supported keys: ${SUPPORTED_CONFIG_KEYS.join(", ")}`,
  };
}
