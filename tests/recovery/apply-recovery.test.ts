import { GitHubClientError } from "../../src/github/github-errors.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runApplyCommand } from "../../src/cli/commands/apply.command.js";
import { normalizeCommonCommandOptions } from "../../src/core/command-context.js";
import { ExitCode } from "../../src/core/exit-codes.js";
import { FakeGitHubClient } from "../../src/github/fake-github-client.js";
import type { GitHubTemplateRepository, GitHubWorkflow } from "../../src/github/github-models.js";
import {
  DEFAULT_GITHUB_RETRY_ATTEMPTS,
  DEFAULT_RETRY_AFTER_SECONDS
} from "../../src/github/github-retry.js";
import { loadManifest } from "../../src/manifest/manifest-loader.js";
import { createManifestPath } from "../../src/manifest/manifest-paths.js";
import { writeManifest } from "../../src/manifest/manifest-renderer.js";
import { readAssignmentApplyState } from "../../src/assignment-detail/assignment-apply-state.js";
import { buildAssignmentDetail } from "../../src/assignment-detail/assignment-detail-builder.js";
import { buildAssignmentApplyPreview } from "../../src/apply-preview/apply-preview-builder.js";

enum TestNumber {
  TemplateRepositoryId = 101,
  ExistingRepositoryId = 202,
  WorkflowId = 303
}

const FIXTURE_ROOT = path.resolve("tests/fixtures/apply");
const ASSIGNMENT_FILE = "terms/27s1/assignments/lab04/assignment.yml";
const ORGANIZATION = "example-org";
const TEMPLATE_REPO = "lab04-template";
const TEMPLATE_BRANCH = "main";
const README_FILE = "README.md";
const APPLY_TIMESTAMP = "2026-09-01T14:30:00.000Z";
const HTTP_FORBIDDEN = 403;
const JONES_REPOSITORY = "27s1-se2030-lab04-seanjones";
const PATEL_REPOSITORY = "27s1-se2030-lab04-mayapatel";
const CONFIG_FAILURE_ASSIGNMENT_FILE = "terms/27s1/assignments/lab04/assignment.yml";
const yesOptions = normalizeCommonCommandOptions({ yes: true });
const fixedClock = {
  now: () => new Date(APPLY_TIMESTAMP)
};

const templateRepository: GitHubTemplateRepository = {
  owner: ORGANIZATION,
  name: TEMPLATE_REPO,
  fullName: `${ORGANIZATION}/${TEMPLATE_REPO}`,
  id: TestNumber.TemplateRepositoryId,
  private: true,
  archived: false,
  defaultBranch: TEMPLATE_BRANCH,
  htmlUrl: `https://github.com/${ORGANIZATION}/${TEMPLATE_REPO}`,
  isTemplate: true,
  branches: [TEMPLATE_BRANCH],
  files: [README_FILE],
  latestCommitSha: "template-sha"
};

const gradingWorkflow: GitHubWorkflow = {
  id: TestNumber.WorkflowId,
  path: "grade.yml",
  name: "Grade",
  supportsDispatch: true
};

const copyFixtureToTemp = (fixtureName = "grading-disabled"): string => {
  const sourceRoot = path.join(FIXTURE_ROOT, fixtureName);
  const destinationRoot = fs.mkdtempSync(path.join(os.tmpdir(), "graider-apply-recovery-"));

  fs.cpSync(sourceRoot, destinationRoot, {
    recursive: true
  });

  return destinationRoot;
};

const createReadyClient = (): FakeGitHubClient =>
  new FakeGitHubClient({
    templateRepositories: [templateRepository],
    users: ["seanjones", "janesmith", "alexlee", "mayapatel"].map((username) => ({ username })),
    teams: [
      { org: ORGANIZATION, slug: "faculty", name: "Faculty" },
      { org: ORGANIZATION, slug: "graders", name: "Graders" }
    ],
    workflows: [JONES_REPOSITORY, PATEL_REPOSITORY].map((repo) => ({
      owner: ORGANIZATION,
      repo,
      workflow: gradingWorkflow
    }))
  });

describe("apply recovery", () => {
  it.each([false, true])(
    "replaces only retried operation errors in aggregate and repository evidence (already satisfied=%s)",
    async (alreadySatisfied) => {
      const cwd = copyFixtureToTemp();
      const githubClient = createReadyClient();
      const apply = () =>
        runApplyCommand({
          cwd,
          assignmentFile: ASSIGNMENT_FILE,
          options: yesOptions,
          githubClient,
          clock: fixedClock,
          retryOptions: { maxAttempts: 1, sleep: async () => {} }
        });
      const manifestPath = createManifestPath(cwd, "27s1", "lab04").absolutePath;
      const saved = () => {
        const loaded = loadManifest(manifestPath);
        if (loaded.status !== "loaded") throw new Error("Expected persisted Apply evidence.");
        return loaded.manifest;
      };
      const operations = () => ({
        aggregate: saved().errors.map((diagnostic) => diagnostic.context?.operationType),
        repository: saved().repositories[0]?.errors.map(
          (diagnostic) => diagnostic.context?.operationType
        )
      });
      githubClient.failNext("addCollaborator", "permission_denied", {
        statusCode: HTTP_FORBIDDEN
      });
      githubClient.failNext("enableActions", "permission_denied", {
        statusCode: HTTP_FORBIDDEN
      });
      expect((await apply()).errors).toHaveLength(2);
      expect(operations()).toEqual({
        aggregate: ["add_student_collaborator", "enable_actions"],
        repository: ["add_student_collaborator", "enable_actions"]
      });
      expect(readAssignmentApplyState(cwd, manifestPath)).toBe("partially_applied");

      if (alreadySatisfied)
        await githubClient.addCollaborator({
          owner: ORGANIZATION,
          repo: JONES_REPOSITORY,
          username: "seanjones",
          permission: "admin"
        });
      const grantsBefore = githubClient.mutations.addedCollaborators.length;
      githubClient.failNext("enableActions", "permission_denied", {
        statusCode: HTTP_FORBIDDEN
      });
      expect((await apply()).errors).toHaveLength(1);
      expect(operations()).toEqual({
        aggregate: ["enable_actions"],
        repository: ["enable_actions"]
      });
      expect(githubClient.mutations.addedCollaborators).toHaveLength(
        grantsBefore + (alreadySatisfied ? 0 : 1)
      );
      expect(readAssignmentApplyState(cwd, manifestPath)).toBe("partially_applied");

      expect((await apply()).errors).toEqual([]);
      expect(operations()).toEqual({ aggregate: [], repository: [] });
      expect(readAssignmentApplyState(cwd, manifestPath)).toBe("applied");
      const completed = saved();
      const mutations = structuredClone(githubClient.mutations);
      expect((await apply()).errors).toEqual([]);
      expect(saved()).toEqual(completed);
      expect(githubClient.mutations).toEqual(mutations);
    }
  );

  it("retains unattempted errors through Apply and read-only detail/preview", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    const applyInput = {
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { maxAttempts: 1, sleep: async () => {} }
    };
    expect((await runApplyCommand(applyInput)).errors).toEqual([]);
    const manifestPath = createManifestPath(cwd, "27s1", "lab04").absolutePath;
    const loaded = loadManifest(manifestPath);
    if (loaded.status !== "loaded") throw new Error("Expected persisted Apply evidence.");
    const skippedWorkflowError = {
      code: "grading_workflow_missing",
      severity: "error" as const,
      message: "Historical workflow verification failed.",
      context: { operationType: "verify_grading_workflow", repositoryName: JONES_REPOSITORY }
    };
    const otherRepositoryError = {
      ...skippedWorkflowError,
      context: { operationType: "enable_actions", repositoryName: "other-repository" }
    };
    expect(
      writeManifest(manifestPath, {
        ...loaded.manifest,
        errors: [skippedWorkflowError, otherRepositoryError],
        repositories: loaded.manifest.repositories.map((record) => ({
          ...record,
          errors: [skippedWorkflowError]
        }))
      }).status
    ).toBe("success");
    expect((await runApplyCommand(applyInput)).errors).toEqual([]);
    const persisted = fs.readFileSync(manifestPath, "utf8");
    const detail = await buildAssignmentDetail(applyInput);
    await buildAssignmentApplyPreview(applyInput);
    expect(detail.applyState?.status).toBe("partially_applied");
    expect(fs.readFileSync(manifestPath, "utf8")).toBe(persisted);
    const remaining = loadManifest(manifestPath);
    if (remaining.status !== "loaded") throw new Error("Expected persisted Apply evidence.");
    expect(remaining.manifest.errors).toEqual([skippedWorkflowError, otherRepositoryError]);
    expect(remaining.manifest.repositories[0]?.errors).toEqual([skippedWorkflowError]);
  });

  it("reconciles create errors after GitHub created the repository without exposing transient errors", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    const create = githubClient.createRepositoryFromTemplate.bind(githubClient);
    githubClient.createRepositoryFromTemplate = async (input) => {
      await create(input);
      throw new GitHubClientError("api_error", "Transient template response failure");
    };
    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });
    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.errors).toEqual([]);
    expect(result.summary.created).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain("Transient template response failure");
    expect(loadManifest(createManifestPath(cwd, "27s1", "lab04").absolutePath).status).toBe(
      "loaded"
    );
  });

  it("preserves a create failure when reconciliation finds no repository", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    githubClient.createRepositoryFromTemplate = () =>
      Promise.reject(
        new GitHubClientError("permission_denied", "Template creation permission denied", {
          statusCode: 403
        })
      );
    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });
    expect(result.exitCode).toBe(ExitCode.AuthenticationOrAuthorizationFailure);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: "github_permission_denied",
        message: "Template creation permission denied",
        context: expect.objectContaining({
          statusCode: 403,
          operationType: "create_repository_from_template"
        }) as unknown
      })
    );
    expect(githubClient.mutations.createdRepositories).toEqual([]);
  });

  it("TC-RECOVERY-001 interrupted after repo creation and manifest update reruns no-op for repo creation", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    githubClient.failTimes("addCollaborator", "api_error", DEFAULT_GITHUB_RETRY_ATTEMPTS);

    const first = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });
    const createdAfterFirstRun = githubClient.mutations.createdRepositories.length;
    githubClient.clearFailures();
    const second = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });

    expect(first.exitCode).toBe(ExitCode.GitHubOrNetworkFailure);
    const repositories = first.summary.repositories;
    if (!Array.isArray(repositories)) throw new Error("Expected repository outcomes.");
    const firstOutcome: unknown = repositories[0];
    if (typeof firstOutcome !== "object" || firstOutcome === null) {
      throw new Error("Expected the first repository outcome.");
    }
    expect(firstOutcome).toMatchObject({
      repository: JONES_REPOSITORY,
      status: "failed",
      reason: "repository_apply_failed"
    });
    const diagnostics: unknown = Reflect.get(firstOutcome, "diagnostics");
    expect(JSON.stringify(diagnostics)).toContain('"operationType":"add_student_collaborator"');
    expect(second.exitCode).toBe(ExitCode.Success);
    expect(githubClient.mutations.createdRepositories).toHaveLength(createdAfterFirstRun);
  });

  it("TC-RECOVERY-002 interrupted before manifest update reruns collision", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = new FakeGitHubClient({
      templateRepositories: [templateRepository],
      repositories: [
        {
          owner: ORGANIZATION,
          name: JONES_REPOSITORY,
          fullName: `${ORGANIZATION}/${JONES_REPOSITORY}`,
          id: TestNumber.ExistingRepositoryId,
          private: true,
          archived: false,
          defaultBranch: TEMPLATE_BRANCH,
          htmlUrl: `https://github.com/${ORGANIZATION}/${JONES_REPOSITORY}`
        }
      ],
      users: [{ username: "seanjones" }],
      teams: [
        { org: ORGANIZATION, slug: "faculty", name: "Faculty" },
        { org: ORGANIZATION, slug: "graders", name: "Graders" }
      ]
    });

    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });

    expect(result.exitCode).toBe(ExitCode.CommandError);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "repo_name_collision" })])
    );
  });

  it("TC-RECOVERY-003 rate limit mid-apply preserves completed manifest work", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    githubClient.failTimes("addCollaborator", "rate_limited", DEFAULT_GITHUB_RETRY_ATTEMPTS, {
      retryAfterSeconds: DEFAULT_RETRY_AFTER_SECONDS
    });

    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });
    const manifestPath = createManifestPath(cwd, "27s1", "lab04");
    const manifestResult = loadManifest(manifestPath.absolutePath);

    expect(result.exitCode).toBe(ExitCode.GitHubOrNetworkFailure);
    expect(manifestResult.status).toBe("loaded");
    expect(manifestResult.manifest?.repositories[0]?.repository.name).toBe(JONES_REPOSITORY);
  });

  it("TC-RECOVERY-005 retryable GitHub 5xx succeeds on retry", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    githubClient.failNext("createRepositoryFromTemplate", "api_error");

    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(githubClient.mutations.createdRepositories).toHaveLength(1);
  });

  it("TC-RECOVERY-006 retryable GitHub 5xx exhausts retries and exits 4", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    githubClient.failTimes(
      "createRepositoryFromTemplate",
      "api_error",
      DEFAULT_GITHUB_RETRY_ATTEMPTS
    );

    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });

    expect(result.exitCode).toBe(ExitCode.GitHubOrNetworkFailure);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "github_api_error" })])
    );
  });

  it("TC-RECOVERY-007 permission denied is not retried as transient", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    githubClient.failNext("createRepositoryFromTemplate", "permission_denied");

    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });

    expect(result.exitCode).toBe(ExitCode.AuthenticationOrAuthorizationFailure);
    expect(githubClient.mutations.createdRepositories).toEqual([]);
  });

  it("TC-RECOVERY-008 network timeout succeeds after retry", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    githubClient.failNext("createRepositoryFromTemplate", "timeout");

    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(githubClient.mutations.createdRepositories).toHaveLength(1);
  });

  it("TC-RECOVERY-009 systemic auth failure stops command before mutation", async () => {
    const cwd = copyFixtureToTemp();
    const githubClient = createReadyClient();
    githubClient.failAll("auth_failed");

    const result = await runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });

    expect(result.exitCode).toBe(ExitCode.AuthenticationOrAuthorizationFailure);
    expect(githubClient.mutations.createdRepositories).toEqual([]);
  });

  it("TC-RECOVERY-010 config error stops before GitHub mutation", async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "graider-apply-config-failure-"));
    const githubClient = createReadyClient();

    const result = await runApplyCommand({
      cwd,
      assignmentFile: CONFIG_FAILURE_ASSIGNMENT_FILE,
      options: yesOptions,
      githubClient,
      clock: fixedClock,
      retryOptions: { sleep: async () => {} }
    });

    expect(result.exitCode).toBe(ExitCode.ConfigurationOrSchemaError);
    expect(githubClient.mutations.createdRepositories).toEqual([]);
  });
});
