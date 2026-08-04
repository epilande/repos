import { describe, test, expect } from "bun:test";
import { mkdir, rm, writeFile } from "fs/promises";
import { join } from "path";
import { homedir, tmpdir } from "os";
import {
  loadConfig,
  saveConfig,
  configExists,
  getConfigValue,
  setConfigValue,
  getCwdConfigPath,
  getHomeConfigPath,
  SUPPORTED_CONFIG_KEYS,
  type SetConfigResult,
} from "./config.js";
import { DEFAULT_CONFIG, type ReposConfig } from "../types.js";

describe("config.ts", () => {
  describe("getCwdConfigPath", () => {
    test("returns correct path", () => {
      const path = getCwdConfigPath();
      expect(path).toContain(".reposrc.json");
      expect(path).toContain(process.cwd());
    });
  });

  describe("getHomeConfigPath", () => {
    test("returns correct path in home directory", () => {
      const path = getHomeConfigPath();
      expect(path).toContain(".reposrc.json");
      expect(path).toContain(homedir());
    });
  });

  describe("loadConfig", () => {
    test("returns default config when no config files exist", async () => {
      // Create a temp directory with no config
      const tempDir = join(tmpdir(), `no-config-${Date.now()}`);
      await mkdir(tempDir, { recursive: true });

      try {
        const config = await loadConfig(tempDir);
        expect(config.parallel).toBe(DEFAULT_CONFIG.parallel);
        expect(config.timeout).toBe(DEFAULT_CONFIG.timeout);
        expect(config.daysThreshold).toBe(DEFAULT_CONFIG.daysThreshold);
        expect(config.diffMaxLines).toBe(DEFAULT_CONFIG.diffMaxLines);
        expect(config.github?.host).toBe(DEFAULT_CONFIG.github?.host);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    });

    test("loads config from cwd when it exists", async () => {
      const tempDir = join(tmpdir(), `cwd-config-${Date.now()}`);
      await mkdir(tempDir, { recursive: true });

      const customConfig = {
        org: "test-org",
        parallel: 5,
      };

      await writeFile(
        join(tempDir, ".reposrc.json"),
        JSON.stringify(customConfig),
      );

      try {
        const config = await loadConfig(tempDir);
        expect(config.org).toBe("test-org");
        expect(config.parallel).toBe(5);
        // Should merge with defaults
        expect(config.timeout).toBe(DEFAULT_CONFIG.timeout);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    });

    test("loads diffMaxLines from config", async () => {
      const tempDir = join(tmpdir(), `diff-config-${Date.now()}`);
      await mkdir(tempDir, { recursive: true });

      const customConfig = {
        diffMaxLines: 200,
      };

      await writeFile(
        join(tempDir, ".reposrc.json"),
        JSON.stringify(customConfig),
      );

      try {
        const config = await loadConfig(tempDir);
        expect(config.diffMaxLines).toBe(200);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    });

    test("loads diffMaxLines of 0 for unlimited", async () => {
      const tempDir = join(tmpdir(), `diff-unlimited-${Date.now()}`);
      await mkdir(tempDir, { recursive: true });

      const customConfig = {
        diffMaxLines: 0,
      };

      await writeFile(
        join(tempDir, ".reposrc.json"),
        JSON.stringify(customConfig),
      );

      try {
        const config = await loadConfig(tempDir);
        expect(config.diffMaxLines).toBe(0);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe("saveConfig", () => {
    test("saves config to cwd", async () => {
      const tempDir = join(tmpdir(), `save-config-${Date.now()}`);
      await mkdir(tempDir, { recursive: true });

      const config = {
        org: "saved-org",
        parallel: 15,
      };

      try {
        await saveConfig(config, "cwd", tempDir);

        // Verify file was created
        const file = Bun.file(join(tempDir, ".reposrc.json"));
        expect(await file.exists()).toBe(true);

        // Verify contents
        const saved = JSON.parse(await file.text());
        expect(saved.org).toBe("saved-org");
        expect(saved.parallel).toBe(15);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe("configExists", () => {
    test("returns false when no config exists", async () => {
      const tempDir = join(tmpdir(), `no-exist-${Date.now()}`);
      await mkdir(tempDir, { recursive: true });

      try {
        const exists = await configExists("cwd", tempDir);
        expect(exists).toBe(false);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    });

    test("returns true when cwd config exists", async () => {
      const tempDir = join(tmpdir(), `exist-config-${Date.now()}`);
      await mkdir(tempDir, { recursive: true });

      await writeFile(join(tempDir, ".reposrc.json"), "{}");

      try {
        const exists = await configExists("cwd", tempDir);
        expect(exists).toBe(true);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe("getConfigValue", () => {
    test("gets top-level value", () => {
      const config = { org: "my-org", parallel: 10 };
      expect(getConfigValue(config, "org")).toBe("my-org");
      expect(getConfigValue(config, "parallel")).toBe(10);
    });

    test("gets nested value", () => {
      const config = {
        github: {
          host: "github.example.com",
          apiUrl: "https://api.example.com",
        },
      };
      expect(getConfigValue(config, "github.host")).toBe("github.example.com");
      expect(getConfigValue(config, "github.apiUrl")).toBe(
        "https://api.example.com",
      );
    });

    test("returns undefined for non-existent key", () => {
      const config = { org: "my-org" };
      expect(getConfigValue(config, "nonexistent")).toBeUndefined();
    });

    test("returns undefined for non-existent nested key", () => {
      const config = {
        github: { host: "github.com", apiUrl: "https://api.github.com" },
      };
      expect(getConfigValue(config, "github.nonexistent")).toBeUndefined();
    });
  });

  describe("setConfigValue", () => {
    function expectOk(result: SetConfigResult): ReposConfig {
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.message);
      return result.config;
    }

    test("sets top-level value", () => {
      const config = { org: "old-org" };
      const updated = expectOk(setConfigValue(config, "org", "new-org"));
      expect(updated.org).toBe("new-org");
    });

    test("sets nested github value", () => {
      const config = {
        github: { host: "github.com", apiUrl: "https://api.github.com" },
      };
      const updated = expectOk(
        setConfigValue(config, "github.host", "github.example.com"),
      );
      expect(updated.github?.host).toBe("github.example.com");
    });

    test("does not mutate original config", () => {
      const config = { org: "original" };
      const updated = expectOk(setConfigValue(config, "org", "changed"));
      expect(config.org).toBe("original");
      expect(updated.org).toBe("changed");
    });

    test("preserves other values when updating", () => {
      const config = {
        org: "my-org",
        parallel: 10,
        github: { host: "github.com", apiUrl: "https://api.github.com" },
      };
      const updated = expectOk(setConfigValue(config, "parallel", 20));
      expect(updated.org).toBe("my-org");
      expect(updated.parallel).toBe(20);
    });

    test("sets other supported top-level keys", () => {
      const config = { daysThreshold: 90, timeout: 30000, diffMaxLines: 500 };
      expect(
        expectOk(setConfigValue(config, "daysThreshold", 30)).daysThreshold,
      ).toBe(30);
      expect(expectOk(setConfigValue(config, "timeout", 60000)).timeout).toBe(
        60000,
      );
      expect(
        expectOk(setConfigValue(config, "diffMaxLines", 100)).diffMaxLines,
      ).toBe(100);
    });

    test("sets github.apiUrl", () => {
      const config = {
        github: { host: "github.com", apiUrl: "https://api.github.com" },
      };
      const updated = expectOk(
        setConfigValue(
          config,
          "github.apiUrl",
          "https://ghe.example.com/api/v3",
        ),
      );
      expect(updated.github?.apiUrl).toBe("https://ghe.example.com/api/v3");
    });

    test("rejects an unsupported multi-part key path", () => {
      const config = { org: "my-org" };
      const result = setConfigValue(config, "foo.bar", "value");
      expect(result.ok).toBe(false);
      expect(result.ok ? "" : result.reason).toBe("unsupported-key");
    });

    test("rejects an unsupported top-level key", () => {
      const config = { org: "my-org" };
      const result = setConfigValue(config, "notARealKey", "value");
      expect(result.ok).toBe(false);
      expect(result.ok ? "" : result.message).toContain(
        "Unsupported config key: notARealKey",
      );
    });

    test("rejects an unsupported github sub-key", () => {
      const config = {
        github: { host: "github.com", apiUrl: "https://api.github.com" },
      };
      const result = setConfigValue(config, "github.token", "secret");
      expect(result.ok).toBe(false);
      expect(result.ok ? "" : result.reason).toBe("unsupported-key");
    });

    test("rejects an unsupported deeply nested key path", () => {
      const config = { org: "my-org" };
      const result = setConfigValue(config, "github.host.extra", "value");
      expect(result.ok).toBe(false);
    });

    test("does not mutate original config on rejection", () => {
      const config = { org: "my-org" };
      const result = setConfigValue(config, "foo.bar", "value");
      expect(result.ok).toBe(false);
      expect(config).toEqual({ org: "my-org" });
    });

    test("error message lists the supported keys", () => {
      const result = setConfigValue({}, "notARealKey", "value");
      expect(result.ok).toBe(false);
      const message = result.ok ? "" : result.message;
      for (const key of SUPPORTED_CONFIG_KEYS) {
        expect(message).toContain(key);
      }
    });

    describe("github object", () => {
      test("sets host and apiUrl from a JSON object", () => {
        const config = {
          github: { host: "github.com", apiUrl: "https://api.github.com" },
        };
        const updated = expectOk(
          setConfigValue(config, "github", {
            host: "ghe.example.com",
            apiUrl: "https://ghe.example.com/api/v3",
          }),
        );
        expect(updated.github).toEqual({
          host: "ghe.example.com",
          apiUrl: "https://ghe.example.com/api/v3",
        });
      });

      test("merges a partial object into the existing github block", () => {
        const config = {
          github: {
            host: "github.com",
            apiUrl: "https://ghe.example.com/api/v3",
          },
        };
        const updated = expectOk(
          setConfigValue(config, "github", { host: "ghe.example.com" }),
        );
        expect(updated.github).toEqual({
          host: "ghe.example.com",
          apiUrl: "https://ghe.example.com/api/v3",
        });
      });

      test("rejects a non-object value", () => {
        const result = setConfigValue({}, "github", "github.com");
        expect(result.ok).toBe(false);
        expect(result.ok ? "" : result.reason).toBe("invalid-value");
      });

      test("rejects an array value", () => {
        const result = setConfigValue({}, "github", ["github.com"]);
        expect(result.ok).toBe(false);
        expect(result.ok ? "" : result.reason).toBe("invalid-value");
      });

      test("rejects unknown sub-keys", () => {
        const result = setConfigValue({}, "github", {
          host: "ghe.example.com",
          token: "secret",
        });
        expect(result.ok).toBe(false);
        expect(result.ok ? "" : result.message).toContain("token");
      });

      test("rejects non-string sub-values", () => {
        const result = setConfigValue({}, "github", { host: 42 });
        expect(result.ok).toBe(false);
        expect(result.ok ? "" : result.reason).toBe("invalid-value");
      });
    });

    describe("value validation", () => {
      test("rejects a non-numeric value for a numeric key", () => {
        const result = setConfigValue({}, "parallel", "abc");
        expect(result.ok).toBe(false);
        expect(result.ok ? "" : result.reason).toBe("invalid-value");
        expect(result.ok ? "" : result.message).toContain(
          "Invalid value for parallel",
        );
      });

      test("rejects fractional and non-finite numbers", () => {
        expect(setConfigValue({}, "timeout", 1.5).ok).toBe(false);
        expect(setConfigValue({}, "timeout", Number.POSITIVE_INFINITY).ok).toBe(
          false,
        );
        expect(setConfigValue({}, "timeout", Number.NaN).ok).toBe(false);
      });

      test("enforces each numeric key's minimum", () => {
        expect(setConfigValue({}, "parallel", 0).ok).toBe(false);
        expect(setConfigValue({}, "parallel", 1).ok).toBe(true);
        expect(setConfigValue({}, "timeout", 0).ok).toBe(false);
        expect(setConfigValue({}, "timeout", 1).ok).toBe(true);
        expect(setConfigValue({}, "daysThreshold", -1).ok).toBe(false);
        expect(setConfigValue({}, "daysThreshold", 0).ok).toBe(true);
        expect(setConfigValue({}, "diffMaxLines", -1).ok).toBe(false);
        expect(setConfigValue({}, "diffMaxLines", 0).ok).toBe(true);
      });

      test("rejects empty and non-string values for string keys", () => {
        expect(setConfigValue({}, "org", "").ok).toBe(false);
        expect(setConfigValue({}, "org", "   ").ok).toBe(false);
        expect(setConfigValue({}, "org", 42).ok).toBe(false);
        expect(setConfigValue({}, "github.host", "").ok).toBe(false);
        expect(setConfigValue({}, "github.apiUrl", true).ok).toBe(false);
      });

      test("does not write an invalid value into the config", () => {
        const config = { parallel: 10 };
        const result = setConfigValue(config, "parallel", "abc");
        expect(result.ok).toBe(false);
        expect(config.parallel).toBe(10);
      });
    });
  });
});
