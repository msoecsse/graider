import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runApplyCommand } from "../../src/cli/commands/apply.command.js";
import { normalizeCommonCommandOptions } from "../../src/core/command-context.js";
import { readAssignmentApplyState } from "../../src/assignment-detail/assignment-apply-state.js";
import { buildAssignmentDetail } from "../../src/assignment-detail/assignment-detail-builder.js";
import { FakeGitHubClient } from "../../src/github/fake-github-client.js";
import type { GitHubOrganizationResponse } from "../../src/github/github-client.js";
import { GitHubClientError } from "../../src/github/github-errors.js";
import { loadManifest } from "../../src/manifest/manifest-loader.js";
import { createManifestPath } from "../../src/manifest/manifest-paths.js";
import { writeManifest } from "../../src/manifest/manifest-renderer.js";
import * as manifestRenderer from "../../src/manifest/manifest-renderer.js";
import type { Manifest } from "../../src/manifest/manifest-models.js";
import { MAX_BASELINE_HISTORY_COMMITS } from "../../src/execution/recover-repository-baseline.js";

const SHA_LENGTH = 40;
const TEMPLATE_SHA = "a".repeat(SHA_LENGTH);
const ORIGINAL_STUDENT_SHA = "b".repeat(SHA_LENGTH);
const WORKFLOW_SHA = "c".repeat(SHA_LENGTH);
const STUDENT_HEAD_SHA = "d".repeat(SHA_LENGTH);
const TEMPLATE_TREE = "e".repeat(SHA_LENGTH);
const CHANGED_TREE = "f".repeat(SHA_LENGTH);
const OLD_TEMPLATE_SHA = "1".repeat(SHA_LENGTH);
const OLD_TEMPLATE_TREE = "2".repeat(SHA_LENGTH);
const ORGANIZATION = "example-org";
const TEMPLATE = "lab04-template";
const REPOSITORY = "27s1-se2030-lab04-seanjones";
const ASSIGNMENT_FILE = "terms/27s1/assignments/lab04/assignment.yml";
const HTTP_CONFLICT = 409;
const HTTP_FORBIDDEN = 403;
const HTTP_OK = 200;
const SHA_RADIX = 16;
const TEMPLATE_ID = 101;
const WORKFLOW_ID = 303;
const CLASS_REPOSITORY_COUNT = 47;
const VERIFIED_SAMPLE_COUNT = 4;
const INITIAL_APPLY_TIME = "2026-12-07T15:49:46.274Z";
const RETRY_APPLY_TIME = "2026-12-07T18:00:00.000Z";
// Three full local Apply passes checkpoint every repository under parallel test load.
const CLASS_RESUME_TEST_TIMEOUT_MS = 30_000;
const roots: string[] = [];

class BaselineClient extends FakeGitHubClient {
  materialized = false;
  originalTree = TEMPLATE_TREE;
  headTree = CHANGED_TREE;
  workflowTree = CHANGED_TREE;
  templateParent: string | undefined;
  oldTemplateTree = OLD_TEMPLATE_TREE;
  readonly commitReads: string[] = [];
  readonly emptyRepositories = new Set([REPOSITORY]);

  constructor(usernames: readonly string[] = ["seanjones"]) {
    super({
      templateRepositories: [
        {
          owner: ORGANIZATION,
          name: TEMPLATE,
          fullName: `${ORGANIZATION}/${TEMPLATE}`,
          id: TEMPLATE_ID,
          private: true,
          archived: false,
          defaultBranch: "main",
          htmlUrl: `https://github.com/${ORGANIZATION}/${TEMPLATE}`,
          isTemplate: true,
          branches: ["main"],
          files: ["README.md"],
          latestCommitSha: TEMPLATE_SHA
        }
      ],
      users: usernames.map((username) => ({ username })),
      teams: [{ org: ORGANIZATION, slug: "faculty", name: "Faculty" }],
      workflows: usernames.map((username) => ({
        owner: ORGANIZATION,
        repo: `27s1-se2030-lab04-${username}`,
        workflow: { id: WORKFLOW_ID, path: "grade.yml", name: "Grade", supportsDispatch: true }
      }))
    });
  }

  override getDefaultBranchCommitSha(_owner: string, repo: string): Promise<string | undefined> {
    if (repo === TEMPLATE) return Promise.resolve(TEMPLATE_SHA);
    if (!this.materialized && this.emptyRepositories.has(repo))
      throw new GitHubClientError("api_error", "Repository is empty.", {
        statusCode: HTTP_CONFLICT
      });
    return Promise.resolve(repo === REPOSITORY ? STUDENT_HEAD_SHA : ORIGINAL_STUDENT_SHA);
  }

  getMigrationCommit(
    _owner: string,
    repo: string,
    sha: string
  ): Promise<GitHubOrganizationResponse> {
    this.commitReads.push(`${repo}:${sha}`);
    const parents =
      repo === TEMPLATE
        ? sha === TEMPLATE_SHA && this.templateParent !== undefined
          ? [this.templateParent]
          : []
        : sha === STUDENT_HEAD_SHA
          ? [WORKFLOW_SHA]
          : sha === WORKFLOW_SHA
            ? [ORIGINAL_STUDENT_SHA]
            : [];
    const tree =
      repo === TEMPLATE
        ? sha === OLD_TEMPLATE_SHA
          ? this.oldTemplateTree
          : TEMPLATE_TREE
        : sha === ORIGINAL_STUDENT_SHA
          ? this.originalTree
          : sha === STUDENT_HEAD_SHA
            ? this.headTree
            : this.workflowTree;
    return Promise.resolve({
      status: HTTP_OK,
      headers: {},
      data: {
        sha,
        tree: { sha: tree },
        parents: parents.map((parent) => ({ sha: parent }))
      }
    });
  }
}

const fixture = (usernames: readonly string[] = ["seanjones"]) => {
  const cwd = fs.mkdtempSync(path.join(process.cwd(), ".graider-baseline-regression-"));
  roots.push(cwd);
  fs.cpSync(path.resolve("tests/fixtures/apply/grading-disabled"), cwd, { recursive: true });
  const assignment = path.join(cwd, ASSIGNMENT_FILE);
  fs.writeFileSync(
    assignment,
    fs
      .readFileSync(assignment, "utf8")
      .replace(
        "  enabled: false",
        "  enabled: true\n  workflow: grade.yml\n  artifact: grading-results\n  result_file: results.json"
      )
  );
  if (usernames.length > 1)
    fs.writeFileSync(
      path.join(cwd, "terms/27s1/rosters/section-001.csv"),
      `student_id,github_username,section,status\n${usernames.map((username) => `${username},${username},001,active`).join("\n")}\n`
    );
  const client = new BaselineClient(usernames);
  const manifestPath = createManifestPath(cwd, "27s1", "lab04").absolutePath;
  const apply = (observedAt = "2026-09-01T14:30:00.000Z") =>
    runApplyCommand({
      cwd,
      assignmentFile: ASSIGNMENT_FILE,
      options: normalizeCommonCommandOptions({ yes: true }),
      githubClient: client,
      clock: { now: () => new Date(observedAt) },
      retryOptions: { maxAttempts: 1, sleep: async () => {} }
    });
  const manifest = (): Manifest => {
    const result = loadManifest(manifestPath);
    if (result.status !== "loaded") throw new Error("Expected persisted manifest.");
    return result.manifest;
  };
  return { cwd, client, manifestPath, apply, manifest };
};

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("tracked Apply baseline recovery", () => {
  it("persists the latest baseline retry failure while preserving historical and unrelated evidence", async () => {
    const test = fixture();
    expect((await test.apply()).errors[0]?.context?.statusCode).toBe(HTTP_CONFLICT);
    const initial = test.manifest();
    const unrelated = {
      code: "historical_report_error",
      severity: "error" as const,
      message: "Keep this report evidence.",
      context: { operationType: "report", repositoryName: REPOSITORY }
    };
    const otherRepository = {
      code: "github_api_error",
      severity: "error" as const,
      message: "Another repository still needs verification.",
      context: {
        operationType: "verify_repository_baseline",
        repositoryName: "another-repository",
        statusCode: HTTP_CONFLICT
      }
    };
    const history = [
      {
        command: "apply",
        startedAt: INITIAL_APPLY_TIME,
        completedAt: INITIAL_APPLY_TIME,
        status: "partial_success" as const,
        summary: {},
        warnings: [],
        errors: initial.errors
      }
    ];
    expect(
      writeManifest(test.manifestPath, {
        ...initial,
        errors: [...initial.errors, unrelated, otherRepository],
        repositories: initial.repositories.map((record) => ({
          ...record,
          errors: [...record.errors, unrelated]
        })),
        operationHistory: history
      }).status
    ).toBe("success");
    const mutations = structuredClone(test.client.mutations);
    test.client.materialized = true;
    const head = vi
      .spyOn(test.client, "getDefaultBranchCommitSha")
      .mockImplementation((_owner, repo) =>
        repo === TEMPLATE
          ? Promise.resolve(TEMPLATE_SHA)
          : Promise.reject(
              new GitHubClientError("permission_denied", "Commit history access denied.", {
                statusCode: HTTP_FORBIDDEN,
                endpoint: "/repos/{owner}/{repo}/commits",
                requestMethod: "GET"
              })
            )
      );
    const retry = await test.apply();
    expect(retry.errors).toHaveLength(1);
    expect(retry.errors[0]).toMatchObject({
      code: "github_permission_denied",
      context: {
        operationType: "verify_repository_baseline",
        repositoryName: REPOSITORY,
        statusCode: HTTP_FORBIDDEN,
        requestMethod: "GET"
      }
    });
    const failed = test.manifest();
    expect(failed.errors).toEqual([unrelated, otherRepository, ...retry.errors]);
    expect(failed.repositories[0]?.errors).toEqual([unrelated, ...retry.errors]);
    expect(failed.repositories[0]?.repository).toEqual(initial.repositories[0]?.repository);
    expect(failed.operationHistory).toEqual(history);
    const beforeRead = fs.readFileSync(test.manifestPath, "utf8");
    const detail = await buildAssignmentDetail({
      cwd: test.cwd,
      assignmentFile: ASSIGNMENT_FILE,
      githubClient: test.client
    });
    expect(detail.applyState?.status).toBe("partially_applied");
    expect(detail.applyState?.savedDiagnostics).toHaveLength(2);
    expect(detail.applyState?.savedDiagnostics?.[0]).toMatchObject({
      code: "github_api_error",
      context: {
        repositoryName: "another-repository",
        statusCode: 409
      }
    });
    expect(detail.applyState?.savedDiagnostics?.[1]).toMatchObject({
      code: "github_permission_denied",
      context: {
        operationType: "verify_repository_baseline",
        statusCode: 403
      }
    });
    expect(fs.readFileSync(test.manifestPath, "utf8")).toBe(beforeRead);
    // An identical failure must not accumulate duplicate persisted diagnostics.
    expect((await test.apply()).errors).toEqual(retry.errors);
    expect(test.manifest()).toEqual(failed);
    head.mockRestore();
    expect((await test.apply()).errors).toEqual([]);
    const recovered = test.manifest();
    expect(recovered.errors).toEqual([unrelated, otherRepository]);
    expect(recovered.repositories[0]?.errors).toEqual([unrelated]);
    expect(recovered.repositories[0]?.repository).toMatchObject({
      id: initial.repositories[0]?.repository.id,
      templateCommitSha: TEMPLATE_SHA,
      studentDefaultBranchCommitSha: ORIGINAL_STUDENT_SHA,
      templateSyncBaselineStatus: "initialized"
    });
    expect(recovered.operationHistory).toEqual(history);
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
    expect(test.client.mutations).toEqual(mutations);
  });

  it("retains durable evidence and blocks later setup when the latest failure cannot be checkpointed", async () => {
    const test = fixture();
    await test.apply();
    const initial = test.manifest();
    const mutations = structuredClone(test.client.mutations);
    test.client.materialized = true;
    vi.spyOn(test.client, "getMigrationCommit").mockRejectedValue(
      new GitHubClientError("permission_denied", "Commit history access denied.", {
        statusCode: HTTP_FORBIDDEN
      })
    );
    const permission = vi.spyOn(test.client, "getCollaboratorPermission");
    const writer = vi
      .spyOn(manifestRenderer, "writeManifest")
      .mockImplementation((file, manifest) =>
        manifest.errors.some((error) => error.context?.statusCode === HTTP_FORBIDDEN)
          ? {
              status: "failure",
              diagnostic: {
                code: "manifest_write_failed",
                severity: "error",
                message: "Simulated retry diagnostic checkpoint failure."
              }
            }
          : writeOriginal(file, manifest)
      );
    const retry = await test.apply();
    expect(retry.errors.map((error) => error.code)).toEqual([
      "github_permission_denied",
      "manifest_write_failed"
    ]);
    expect(test.manifest()).toEqual(initial);
    expect(permission).not.toHaveBeenCalled();
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
    writer.mockRestore();
    const persistedRetry = await test.apply();
    expect(persistedRetry.errors).toHaveLength(1);
    expect(test.manifest().errors).toEqual(persistedRetry.errors);
    expect(test.manifest().repositories[0]?.errors).toEqual(persistedRetry.errors);
    expect(test.manifest().repositories[0]?.repository).toEqual(
      initial.repositories[0]?.repository
    );
    expect(test.client.mutations).toEqual(mutations);
  });

  it(
    "retries all 47 schema-v1 baseline errors, clears only verified repositories, and retains failed evidence despite newer permission timestamps",
    async () => {
      const usernames = Array.from(
        { length: CLASS_REPOSITORY_COUNT },
        (_, index) => `student${String(index)}`
      );
      const test = fixture(usernames);
      const repositoryNames = usernames.map((username) => `27s1-se2030-lab04-${username}`);
      for (const name of repositoryNames) test.client.emptyRepositories.add(name);

      expect((await test.apply(INITIAL_APPLY_TIME)).errors).toHaveLength(CLASS_REPOSITORY_COUNT);
      const initial = test.manifest();
      expect(initial.schemaVersion).toBe(1);
      expect(initial.operationHistory).toEqual([]);
      expect(initial.errors).toHaveLength(CLASS_REPOSITORY_COUNT);
      for (const record of initial.repositories) {
        expect(record.repository).toMatchObject({
          id: expect.any(Number) as unknown,
          createdFromTemplate: true,
          templateCommitSha: TEMPLATE_SHA,
          templateSyncBaselineStatus: "baseline_required"
        });
        expect(record.repository.studentDefaultBranchCommitSha).toBeUndefined();
        expect(record.errors).toHaveLength(1);
        expect(record.errors[0]?.context).toMatchObject({
          operationType: "verify_repository_baseline",
          statusCode: HTTP_CONFLICT
        });
        expect(record.permissions.student?.lastAppliedAt).toBe(INITIAL_APPLY_TIME);
        expect(record.permissions.facultyTeam?.lastAppliedAt).toBe(INITIAL_APPLY_TIME);
        expect(record.actions).toMatchObject({
          enabled: true,
          gradingWorkflowFound: true,
          workflowDispatchSupported: true
        });
        expect(record.lifecycle.status).toBe("created");
      }

      const verified = new Set(repositoryNames.slice(0, VERIFIED_SAMPLE_COUNT));
      for (const name of verified) test.client.emptyRepositories.delete(name);
      const mutations = structuredClone(test.client.mutations);
      const retry = await test.apply(RETRY_APPLY_TIME);
      expect(retry.errors).toHaveLength(CLASS_REPOSITORY_COUNT - VERIFIED_SAMPLE_COUNT);
      const partial = test.manifest();
      expect(partial.errors).toEqual(retry.errors);
      expect(partial.errors.every((error) => error.context?.statusCode === HTTP_CONFLICT)).toBe(
        true
      );
      for (const record of partial.repositories) {
        const recovered = verified.has(record.repository.name);
        expect(record.repository.templateSyncBaselineStatus).toBe(
          recovered ? "initialized" : "baseline_required"
        );
        expect(record.repository.studentDefaultBranchCommitSha).toBe(
          recovered ? ORIGINAL_STUDENT_SHA : undefined
        );
        expect(record.errors).toHaveLength(recovered ? 0 : 1);
        expect(record.errors).toEqual(
          retry.errors.filter((error) => error.context?.repositoryName === record.repository.name)
        );
        expect(record.permissions.student?.lastAppliedAt).toBe(RETRY_APPLY_TIME);
        expect(record.permissions.facultyTeam?.lastAppliedAt).toBe(RETRY_APPLY_TIME);
      }
      expect(partial.operationHistory).toEqual([]);
      expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
      expect(test.client.mutations).toEqual(mutations);

      test.client.materialized = true;
      expect((await test.apply(RETRY_APPLY_TIME)).errors).toEqual([]);
      const complete = test.manifest();
      expect(complete.errors).toEqual([]);
      expect(complete.repositories.every((record) => record.errors.length === 0)).toBe(true);
      expect(
        complete.repositories.every(
          (record) =>
            record.repository.templateCommitSha === TEMPLATE_SHA &&
            record.repository.studentDefaultBranchCommitSha === ORIGINAL_STUDENT_SHA &&
            record.repository.templateSyncBaselineStatus === "initialized"
        )
      ).toBe(true);
      expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("applied");
      expect(test.client.mutations).toEqual(mutations);
    },
    CLASS_RESUME_TEST_TIMEOUT_MS
  );

  it(
    "resumes a 47-repository class without repeating completed writes or baseline history and without checkouts",
    async () => {
      const usernames = [
        "seanjones",
        ...Array.from(
          { length: CLASS_REPOSITORY_COUNT - 1 },
          (_, index) => `student${String(index)}`
        )
      ];
      const test = fixture(usernames);
      const assignmentPath = path.join(test.cwd, ASSIGNMENT_FILE);
      fs.writeFileSync(
        assignmentPath,
        fs
          .readFileSync(assignmentPath, "utf8")
          .replace(
            "  enabled: true",
            "  enabled: true\n  mode: preset\n  preset: java-junit-checkstyle"
          )
      );
      expect((await test.apply()).errors).toHaveLength(1);
      expect(test.client.mutations.createdRepositories).toHaveLength(CLASS_REPOSITORY_COUNT);
      expect(test.client.mutations.fileWrites).toHaveLength(CLASS_REPOSITORY_COUNT);
      const mutations = structuredClone(test.client.mutations);
      const permissions = vi.spyOn(test.client, "getCollaboratorPermission");
      const actions = vi.spyOn(test.client, "getActionsState");
      test.client.materialized = true;
      const resumed = await test.apply();
      expect(resumed.errors).toEqual([]);
      expect(resumed.summary.created).toBe(0);
      expect(test.client.mutations).toEqual(mutations);
      expect(permissions).toHaveBeenCalledTimes(CLASS_REPOSITORY_COUNT);
      expect(actions).toHaveBeenCalledTimes(CLASS_REPOSITORY_COUNT);
      expect(test.client.commitReads).toEqual([
        `${REPOSITORY}:${STUDENT_HEAD_SHA}`,
        `${REPOSITORY}:${WORKFLOW_SHA}`,
        `${REPOSITORY}:${ORIGINAL_STUDENT_SHA}`,
        `${TEMPLATE}:${TEMPLATE_SHA}`
      ]);
      expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("applied");
      const reads = [...test.client.commitReads];
      expect((await test.apply()).errors).toEqual([]);
      expect(test.client.commitReads).toEqual(reads);
      expect(test.client.mutations).toEqual(mutations);
    },
    CLASS_RESUME_TEST_TIMEOUT_MS
  );

  it("clears legacy creation errors only after exact repository identity and baseline recovery succeed", async () => {
    const test = fixture();
    await test.apply();
    const saved = test.manifest();
    const legacyError = {
      code: "github_api_error",
      severity: "error" as const,
      message: "Historical creation response conflict.",
      context: {
        operationType: "create_repository_from_template",
        repositoryName: REPOSITORY,
        statusCode: HTTP_CONFLICT
      }
    };
    const unrelated = {
      ...legacyError,
      context: { ...legacyError.context, repositoryName: "other-repository" }
    };
    writeManifest(test.manifestPath, {
      ...saved,
      errors: [...saved.errors, legacyError, unrelated],
      repositories: saved.repositories.map((record) => ({
        ...record,
        errors: [...record.errors, legacyError]
      }))
    });
    test.client.materialized = true;
    const mutations = structuredClone(test.client.mutations);
    expect((await test.apply()).errors).toEqual([]);
    expect(test.manifest().errors).toEqual([unrelated]);
    expect(test.manifest().repositories[0]?.errors).toEqual([]);
    expect(test.client.mutations).toEqual(mutations);
    // The other repository's failure must remain visible.
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
  });

  it("keeps an optional pending template-sync baseline nonblocking without inventing an Apply error", async () => {
    const test = fixture();
    const readHead = vi
      .spyOn(test.client, "getDefaultBranchCommitSha")
      .mockImplementation((_owner, repo) =>
        Promise.resolve(repo === TEMPLATE ? TEMPLATE_SHA : undefined)
      );
    const first = await test.apply();
    expect(first.errors).toEqual([]);
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("applied");
    const mutations = structuredClone(test.client.mutations);
    readHead.mockRestore();
    test.client.materialized = true;
    expect((await test.apply()).errors).toEqual([]);
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("applied");
    expect(test.client.mutations).toEqual(mutations);
  });

  it.each(["unverified_baseline", "missing_identity"])(
    "retains legacy creation errors with %s instead of declaring recovery",
    async (failure) => {
      const test = fixture();
      await test.apply();
      const saved = test.manifest();
      const legacyError = {
        code: "github_api_error",
        severity: "error" as const,
        message: "Historical creation response conflict.",
        context: { operationType: "create_repository_from_template", repositoryName: REPOSITORY }
      };
      writeManifest(test.manifestPath, {
        ...saved,
        errors: [...saved.errors, legacyError],
        repositories: saved.repositories.map((record) => {
          const repository = { ...record.repository };
          if (failure === "missing_identity") delete repository.id;
          return { ...record, repository, errors: [...record.errors, legacyError] };
        })
      });
      test.client.materialized = true;
      if (failure === "unverified_baseline") test.client.originalTree = CHANGED_TREE;
      await test.apply();
      expect(test.manifest().errors).toContainEqual(legacyError);
      expect(test.manifest().repositories[0]?.errors).toContainEqual(legacyError);
      expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
    }
  );

  it("retains stale creation evidence when clearing it cannot be checkpointed", async () => {
    const test = fixture();
    await test.apply();
    test.client.materialized = true;
    await test.apply();
    const saved = test.manifest();
    const legacyError = {
      code: "github_api_error",
      severity: "error" as const,
      message: "Historical creation response conflict.",
      context: { operationType: "create_repository_from_template", repositoryName: REPOSITORY }
    };
    writeManifest(test.manifestPath, {
      ...saved,
      errors: [legacyError],
      repositories: saved.repositories.map((record) => ({ ...record, errors: [legacyError] }))
    });
    const mutations = structuredClone(test.client.mutations);
    const writer = vi
      .spyOn(manifestRenderer, "writeManifest")
      .mockImplementation((file, manifest) =>
        manifest.errors.length === 0
          ? {
              status: "failure",
              diagnostic: {
                code: "manifest_write_failed",
                severity: "error",
                message: "Simulated checkpoint failure."
              }
            }
          : writeOriginal(file, manifest)
      );
    const failed = await test.apply();
    writer.mockRestore();
    expect(failed.errors).toContainEqual(
      expect.objectContaining({ code: "manifest_write_failed" })
    );
    expect(test.manifest().errors).toEqual([legacyError]);
    expect(test.manifest().repositories[0]?.errors).toEqual([legacyError]);
    expect(test.client.mutations).toEqual(mutations);
    expect((await test.apply()).errors).toEqual([]);
    expect(test.manifest().errors).toEqual([]);
  });

  it("leaves legacy optional baseline repair to template sync when no Apply error exists", async () => {
    const test = fixture();
    await test.apply();
    const saved = test.manifest();
    writeManifest(test.manifestPath, {
      ...saved,
      errors: [],
      repositories: saved.repositories.map((record) => ({ ...record, errors: [] }))
    });
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("applied");
    test.client.materialized = true;
    expect((await test.apply()).errors).toEqual([]);
    expect(test.manifest().repositories[0]?.repository.templateSyncBaselineStatus).toBe(
      "baseline_required"
    );
    expect(test.client.commitReads).toEqual([]);
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("applied");
  });

  it("blocks all setup writes to a replacement repository with the same name", async () => {
    const test = fixture();
    await test.apply();
    const observed = await test.client.getRepository(ORGANIZATION, REPOSITORY);
    if (observed === null) throw new Error("Expected created repository.");
    test.client.materialized = true;
    const mutations = structuredClone(test.client.mutations);
    vi.spyOn(test.client, "getRepository").mockResolvedValue({ ...observed, id: observed.id + 1 });
    const permission = vi.spyOn(test.client, "getCollaboratorPermission").mockResolvedValue({
      permission: "none",
      pendingInvite: false
    });
    const actions = vi.spyOn(test.client, "getActionsState").mockResolvedValue("disabled");
    expect((await test.apply()).errors).not.toEqual([]);
    expect(permission).not.toHaveBeenCalled();
    expect(actions).not.toHaveBeenCalled();
    expect(test.client.commitReads).toEqual([]);
    expect(test.client.mutations).toEqual(mutations);
  });

  it("recovers the original historical anchor after a creation 409, clears only baseline errors, and is idempotent", async () => {
    const test = fixture();
    const first = await test.apply();
    expect(first.errors).toContainEqual(
      expect.objectContaining({
        context: expect.objectContaining({
          operationType: "verify_repository_baseline",
          repositoryName: REPOSITORY,
          statusCode: HTTP_CONFLICT
        }) as unknown
      })
    );
    const before = test.manifest();
    expect(before.repositories[0]?.repository).toMatchObject({
      templateSyncBaselineStatus: "baseline_required"
    });
    expect(before.repositories[0]?.actions).toMatchObject({
      enabled: true,
      gradingWorkflowFound: true,
      workflowDispatchSupported: true
    });
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
    const unrelated = {
      code: "historical_report_error",
      severity: "error" as const,
      message: "Keep this report evidence.",
      context: { operationType: "report", repositoryName: REPOSITORY }
    };
    const baselineError = first.errors[0];
    if (baselineError === undefined) throw new Error("Expected original baseline error.");
    const otherRepository = {
      ...baselineError,
      context: {
        ...baselineError.context,
        repositoryName: "another-repository"
      }
    };
    writeManifest(test.manifestPath, {
      ...before,
      errors: [...before.errors, unrelated, otherRepository],
      repositories: before.repositories.map((record) => ({
        ...record,
        errors: [...record.errors, unrelated]
      }))
    });
    const mutations = structuredClone(test.client.mutations);
    test.client.materialized = true;

    const second = await test.apply();
    expect(second.errors).toEqual([]);
    expect(second.summary.created).toBe(0);
    const recovered = test.manifest();
    expect(recovered.repositories[0]?.repository).toMatchObject({
      templateCommitSha: TEMPLATE_SHA,
      studentDefaultBranchCommitSha: ORIGINAL_STUDENT_SHA,
      templateSyncBaselineStatus: "initialized"
    });
    expect(recovered.errors).toEqual([unrelated, otherRepository]);
    expect(recovered.repositories[0]?.errors).toEqual([unrelated]);
    expect(recovered.repositories[0]?.actions).toEqual(before.repositories[0]?.actions);
    expect(test.client.mutations).toEqual(mutations);
    const reads = [...test.client.commitReads];
    await test.apply();
    expect(test.manifest()).toEqual(recovered);
    expect(test.client.commitReads).toEqual(reads);
    expect(test.client.mutations).toEqual(mutations);
  });

  it("clears the applied setup label only after authentic anchors are persisted", async () => {
    const test = fixture();
    await test.apply();
    test.client.materialized = true;
    await test.apply();
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("applied");
    expect(test.manifest().errors).toEqual([]);
    expect(test.manifest().repositories[0]?.errors).toEqual([]);
  });

  it.each(["HEAD", "workflow"])(
    "keeps an unresolved baseline when only the %s tree matches",
    async (matchingCommit) => {
      const test = fixture();
      await test.apply();
      test.client.materialized = true;
      test.client.originalTree = CHANGED_TREE;
      if (matchingCommit === "HEAD") test.client.headTree = TEMPLATE_TREE;
      else test.client.workflowTree = TEMPLATE_TREE;
      const mutations = structuredClone(test.client.mutations);
      const retry = await test.apply();
      expect(retry.errors).toContainEqual(
        expect.objectContaining({
          context: expect.objectContaining({
            operationType: "verify_repository_baseline",
            repositoryName: REPOSITORY
          }) as unknown
        })
      );
      expect(
        test.manifest().repositories[0]?.repository.studentDefaultBranchCommitSha
      ).toBeUndefined();
      expect(test.manifest().repositories[0]?.repository.templateSyncBaselineStatus).toBe(
        "baseline_required"
      );
      expect(test.manifest().repositories[0]?.actions.workflowDispatchSupported).toBe(true);
      expect(test.manifest().errors).toEqual(retry.errors);
      expect(test.manifest().repositories[0]?.errors).toEqual(retry.errors);
      expect(retry.errors[0]?.message).toContain("could not be verified safely");
      expect(retry.errors[0]?.context?.statusCode).toBeUndefined();
      expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
      expect(test.client.mutations).toEqual(mutations);
    }
  );

  it("rejects repository identity reuse before inspecting history", async () => {
    const test = fixture();
    await test.apply();
    const observed = await test.client.getRepository(ORGANIZATION, REPOSITORY);
    if (observed === null) throw new Error("Expected created repository.");
    test.client.materialized = true;
    const mutations = structuredClone(test.client.mutations);
    vi.spyOn(test.client, "getRepository").mockResolvedValue({ ...observed, id: observed.id + 1 });
    expect((await test.apply()).errors).not.toEqual([]);
    expect(test.client.commitReads).toEqual([]);
    expect(
      test.manifest().repositories[0]?.repository.studentDefaultBranchCommitSha
    ).toBeUndefined();
    expect(test.client.mutations).toEqual(mutations);
  });

  it("preserves the organization boundary for recorded template identity", async () => {
    const test = fixture();
    await test.apply();
    const saved = test.manifest();
    writeManifest(test.manifestPath, {
      ...saved,
      repositories: saved.repositories.map((record) => ({
        ...record,
        repository: { ...record.repository, templateRepository: `another-org/${TEMPLATE}` }
      }))
    });
    test.client.materialized = true;
    expect((await test.apply()).errors).not.toEqual([]);
    expect(test.client.commitReads).toEqual([]);
    expect(
      test.manifest().repositories[0]?.repository.studentDefaultBranchCommitSha
    ).toBeUndefined();
  });

  it.each(["cycle", "limit", "wrong_sha"])(
    "leaves unverifiable %s history unresolved",
    async (failure) => {
      const test = fixture();
      await test.apply();
      test.client.materialized = true;
      let reads = 0;
      vi.spyOn(test.client, "getMigrationCommit").mockImplementation((_owner, _repo, sha) => {
        reads += 1;
        return Promise.resolve({
          status: HTTP_OK,
          headers: {},
          data: {
            sha: failure === "wrong_sha" ? ORIGINAL_STUDENT_SHA : sha,
            tree: { sha: TEMPLATE_TREE },
            parents: [
              {
                sha: failure === "limit" ? reads.toString(SHA_RADIX).padStart(SHA_LENGTH, "0") : sha
              }
            ]
          }
        });
      });
      expect((await test.apply()).errors).not.toEqual([]);
      expect(reads).toBe(failure === "limit" ? MAX_BASELINE_HISTORY_COMMITS : 1);
      expect(
        test.manifest().repositories[0]?.repository.studentDefaultBranchCommitSha
      ).toBeUndefined();
      expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
    }
  );

  it("retains baseline diagnostics when exact-object authorization fails", async () => {
    const test = fixture();
    await test.apply();
    test.client.materialized = true;
    vi.spyOn(test.client, "getMigrationCommit").mockResolvedValue({
      status: 403,
      headers: {},
      data: {}
    });
    const retry = await test.apply();
    expect(retry.errors).toContainEqual(
      expect.objectContaining({
        context: expect.objectContaining({
          operationType: "verify_repository_baseline"
        }) as unknown
      })
    );
    expect(
      test.manifest().repositories[0]?.repository.studentDefaultBranchCommitSha
    ).toBeUndefined();
    expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
  });

  it.each([false, true])(
    "recovers a missing legacy template SHA only for a unique historical tree (ambiguous=%s)",
    async (ambiguous) => {
      const test = fixture();
      await test.apply();
      const saved = test.manifest();
      writeManifest(test.manifestPath, {
        ...saved,
        repositories: saved.repositories.map((record) => {
          const repository = { ...record.repository };
          delete repository.templateCommitSha;
          return { ...record, repository };
        })
      });
      test.client.materialized = true;
      test.client.templateParent = OLD_TEMPLATE_SHA;
      test.client.originalTree = OLD_TEMPLATE_TREE;
      if (ambiguous) test.client.oldTemplateTree = TEMPLATE_TREE;
      if (ambiguous) test.client.originalTree = TEMPLATE_TREE;
      const retry = await test.apply();
      if (ambiguous) {
        expect(retry.errors).not.toEqual([]);
        expect(
          test.manifest().repositories[0]?.repository.studentDefaultBranchCommitSha
        ).toBeUndefined();
        expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
      } else {
        expect(retry.errors).toEqual([]);
        expect(test.manifest().repositories[0]?.repository).toMatchObject({
          templateCommitSha: OLD_TEMPLATE_SHA,
          studentDefaultBranchCommitSha: ORIGINAL_STUDENT_SHA,
          templateSyncBaselineStatus: "initialized"
        });
      }
    }
  );

  it.each(["anchor", "diagnostics"])(
    "retains diagnostic evidence if the %s checkpoint fails and recovers on retry",
    async (checkpoint) => {
      const test = fixture();
      await test.apply();
      const originalErrors = test.manifest().errors;
      test.client.materialized = true;
      const writer = vi
        .spyOn(manifestRenderer, "writeManifest")
        .mockImplementation((file, manifest) => {
          const initialized =
            manifest.repositories[0]?.repository.templateSyncBaselineStatus === "initialized";
          const clearing = manifest.errors.length === 0;
          return initialized && (checkpoint === "diagnostics" ? clearing : !clearing)
            ? {
                status: "failure",
                diagnostic: {
                  code: "manifest_write_failed",
                  severity: "error",
                  message: "Simulated checkpoint failure."
                }
              }
            : writeOriginal(file, manifest);
        });
      const retry = await test.apply();
      writer.mockRestore();
      expect(retry.errors).toContainEqual(
        expect.objectContaining({ code: "manifest_write_failed" })
      );
      expect(test.manifest().errors).toEqual(originalErrors);
      expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("partially_applied");
      const final = await test.apply();
      expect(final.errors).toEqual([]);
      expect(test.manifest().errors).toEqual([]);
      expect(readAssignmentApplyState(test.cwd, test.manifestPath)).toBe("applied");
    }
  );
});

const writeOriginal = manifestRenderer.writeManifest;
