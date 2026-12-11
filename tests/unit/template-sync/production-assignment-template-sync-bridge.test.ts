import { describe, expect, it, vi } from "vitest";
import { FakeGitHubClient } from "../../../src/github/fake-github-client.js";
import type { Manifest } from "../../../src/manifest/manifest-models.js";
import {
  runProductionAssignmentTemplateSync,
  type ProductionAssignmentTemplateSyncBridgeInput
} from "../../../src/template-sync/production-assignment-template-sync-bridge.js";

const manifest: Manifest = {
  schemaVersion: 1,
  assignment: { termCode: "27s1", courseCode: "CS", assignmentSlug: "lab", assignmentTitle: "Lab" },
  source: { sourceFiles: [], inputFingerprint: "source" },
  template: { repository: "course/template", branch: "main" },
  repositories: [
    {
      studentId: "123",
      githubUsername: "student",
      section: "001",
      rosterStatus: "active",
      repository: {
        owner: "course",
        name: "student",
        fullName: "course/student",
        createdFromTemplate: true,
        templateRepository: "course/template",
        templateCommitSha: "base",
        studentDefaultBranchCommitSha: "head",
        templateSyncBaselineStatus: "initialized"
      },
      permissions: {},
      actions: { enabled: false },
      lifecycle: { repositoryArchived: false, studentAccessRemoved: false, status: "active" },
      warnings: [],
      errors: []
    }
  ],
  operationHistory: [],
  warnings: [],
  errors: []
};

const SAVED_REPOSITORY_ID = 101;
const REPLACEMENT_REPOSITORY_ID = 202;
const SECOND_REPOSITORY_ID = 303;
const EXPECTED_RETRY_IDENTITY_READS = 4;
const observedRepository = {
  owner: "course",
  name: "student",
  fullName: "course/student",
  id: SAVED_REPOSITORY_ID,
  private: true,
  archived: false,
  defaultBranch: "main",
  htmlUrl: "https://github.com/course/student"
};

const identityFixture = () => {
  const saved = structuredClone(manifest);
  const [record] = saved.repositories;
  if (record === undefined) throw new Error("Expected saved repository.");
  record.repository.id = SAVED_REPOSITORY_ID;
  const client = new FakeGitHubClient();
  const read = vi.spyOn(client, "getRepository").mockResolvedValue(observedRepository);
  const executor = vi.fn<NonNullable<ProductionAssignmentTemplateSyncBridgeInput["executor"]>>(() =>
    Promise.resolve({ result: { status: "already_current" } })
  );
  const persistManifest = vi.fn(() => Promise.resolve());
  const input: ProductionAssignmentTemplateSyncBridgeInput = {
    manifest: saved,
    options: { yes: true, json: false, verbose: false },
    resolveCurrentTemplateCommitSha: () => Promise.resolve("next"),
    persistManifest,
    token: "secret",
    templateCloneUrl: "https://github.com/course/template.git",
    workspace: { githubClient: client },
    executor
  };
  return { input, read, executor, persistManifest };
};

describe("production assignment template-sync bridge", () => {
  it.each([
    { ...observedRepository, id: REPLACEMENT_REPOSITORY_ID },
    { ...observedRepository, owner: "other", fullName: "other/student" },
    { ...observedRepository, name: "other", fullName: "course/other" },
    { ...observedRepository, fullName: "other/student" },
    { ...observedRepository, archived: true },
    { ...observedRepository, id: 0 },
    null
  ])(
    "rejects changed or unavailable saved repository identity before executor entry: %j",
    async (observed) => {
      const { input, read, executor, persistManifest } = identityFixture();
      read.mockResolvedValue(observed);
      const before = structuredClone(input.manifest);

      const result = await runProductionAssignmentTemplateSync(input);

      expect(result).toMatchObject({
        status: "completed_with_failures",
        outcomes: [{ result: { status: "failure", failure: { stage: "invalid_repository" } } }]
      });
      expect(executor).not.toHaveBeenCalled();
      expect(persistManifest).not.toHaveBeenCalled();
      expect(input.manifest).toEqual(before);
    }
  );

  it("rechecks identity on retry and continues to an independently verified repository", async () => {
    const { input, read, executor, persistManifest } = identityFixture();
    const [first] = input.manifest.repositories;
    if (first === undefined) throw new Error("Expected saved repository.");
    input.manifest.repositories.push({
      ...structuredClone(first),
      studentId: "second",
      repository: {
        ...first.repository,
        id: SECOND_REPOSITORY_ID,
        name: "second",
        fullName: "course/second"
      }
    });
    read.mockResolvedValueOnce({ ...observedRepository, id: REPLACEMENT_REPOSITORY_ID });
    read.mockResolvedValueOnce({
      ...observedRepository,
      id: SECOND_REPOSITORY_ID,
      name: "second",
      fullName: "course/second"
    });
    const firstResult = await runProductionAssignmentTemplateSync(input);
    expect(firstResult.outcomes.map((outcome) => outcome.result.status)).toEqual([
      "failure",
      "already_current"
    ]);
    expect(executor).toHaveBeenCalledTimes(1);
    expect(executor.mock.calls[0]?.[0].studentId).toBe("second");

    read.mockResolvedValueOnce(observedRepository);
    read.mockResolvedValueOnce({
      ...observedRepository,
      id: SECOND_REPOSITORY_ID,
      name: "second",
      fullName: "course/second"
    });
    await expect(runProductionAssignmentTemplateSync(input)).resolves.toMatchObject({
      status: "completed"
    });
    expect(executor).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenCalledTimes(EXPECTED_RETRY_IDENTITY_READS);
    expect(persistManifest).not.toHaveBeenCalled();
  });

  it("accepts case-only locator differences for the same saved repository ID", async () => {
    const { input, read, executor } = identityFixture();
    read.mockResolvedValue({
      ...observedRepository,
      owner: "COURSE",
      name: "STUDENT",
      fullName: "COURSE/STUDENT"
    });
    await expect(runProductionAssignmentTemplateSync(input)).resolves.toMatchObject({
      status: "completed"
    });
    expect(executor).toHaveBeenCalledTimes(1);
  });

  it("rejects inconsistent saved full names even when the observed ID matches", async () => {
    const { input, executor } = identityFixture();
    const [record] = input.manifest.repositories;
    if (record === undefined) throw new Error("Expected saved repository.");
    record.repository.fullName = "course/other";
    await expect(runProductionAssignmentTemplateSync(input)).resolves.toMatchObject({
      status: "completed_with_failures",
      outcomes: [{ result: { status: "failure", failure: { stage: "invalid_repository" } } }]
    });
    expect(executor).not.toHaveBeenCalled();
  });

  it("fails closed when identity lookup throws", async () => {
    const { input, read, executor, persistManifest } = identityFixture();
    read.mockRejectedValue(new Error("lookup failed"));
    await expect(runProductionAssignmentTemplateSync(input)).resolves.toMatchObject({
      status: "completed_with_failures",
      outcomes: [{ result: { status: "failure" } }]
    });
    expect(executor).not.toHaveBeenCalled();
    expect(persistManifest).not.toHaveBeenCalled();
  });

  it("passes injected token and clone URLs only to the repository executor", async () => {
    type Executor = NonNullable<ProductionAssignmentTemplateSyncBridgeInput["executor"]>;
    const calls: Parameters<Executor>[] = [];
    const executor: Executor = (...args) => {
      calls.push(args);
      return Promise.resolve({ result: { status: "already_current" } });
    };
    const client = new FakeGitHubClient();
    vi.spyOn(client, "getRepository").mockResolvedValue(observedRepository);
    const result = await runProductionAssignmentTemplateSync({
      manifest,
      options: { yes: true, json: false, verbose: false },
      resolveCurrentTemplateCommitSha: () => Promise.resolve("next"),
      persistManifest: () => Promise.resolve(),
      token: "secret",
      templateCloneUrl: "https://github.com/course/template.git",
      workspace: { githubClient: client },
      executor
    });
    const [call] = calls;
    if (call === undefined) throw new Error("Expected repository executor invocation.");
    const [repository, targetTemplateCommitSha, workspace] = call;
    expect(repository.repository.fullName).toBe("course/student");
    expect(targetTemplateCommitSha).toBe("next");
    expect(workspace).toMatchObject({
      token: "secret",
      templateCloneUrl: "https://github.com/course/template.git",
      studentCloneUrl: "https://github.com/course/student.git"
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});
