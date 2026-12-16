import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, vi } from "vitest";

// Multi-repository Git/filesystem integration cases spawn many sequential processes.
// Hosted Windows runners can exceed the 5s unit-test budget; 30s still bounds hangs.
export const GIT_INTEGRATION_TIMEOUT_MS = 30_000;
export const describeGitIntegration = (name: string, tests: () => void) =>
  describe(name, { timeout: GIT_INTEGRATION_TIMEOUT_MS }, tests);

const CLEANUP_MAX_RETRIES = 5;
const CLEANUP_RETRY_DELAY_MS = 100;

// Call only after awaited Git operations finish. Retry transient Windows handles
// for at most 1.5s; persistent cleanup failures still reject and fail the test.
export const removeGitFixture = async (directory: string): Promise<void> => {
  await rm(directory, {
    recursive: true,
    force: true,
    maxRetries: CLEANUP_MAX_RETRIES,
    retryDelay: CLEANUP_RETRY_DELAY_MS
  });
};

// Use after creating any commits that need fixture authors. Restore with vi.unstubAllEnvs().
export const disableAmbientGitIdentity = async (fixtureRoot: string): Promise<void> => {
  const emptyConfig = join(fixtureRoot, "empty-global-git-config");
  await writeFile(emptyConfig, "");
  vi.stubEnv("GIT_CONFIG_GLOBAL", emptyConfig);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_CONFIG_PARAMETERS", undefined);
  vi.stubEnv("GIT_CONFIG_COUNT", "1");
  vi.stubEnv("GIT_CONFIG_KEY_0", "user.useConfigOnly");
  vi.stubEnv("GIT_CONFIG_VALUE_0", "true");
  vi.stubEnv("GIT_AUTHOR_NAME", undefined);
  vi.stubEnv("GIT_AUTHOR_EMAIL", undefined);
  vi.stubEnv("GIT_COMMITTER_NAME", undefined);
  vi.stubEnv("GIT_COMMITTER_EMAIL", undefined);
};
