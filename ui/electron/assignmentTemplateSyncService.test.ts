import type { GitHubClient } from "./githubClientProvider.js";
import { describe, expect, it, vi } from "vitest";
import {
  createAssignmentTemplateSyncService,
  type AssignmentTemplateSyncBackend
} from "./assignmentTemplateSyncService.js";

const client = {} as GitHubClient;
const provideClient = vi.fn(() => client);
const credentials = { githubClient: client, transportToken: "secret-token" };

const request = {
  courseFolderId: "course",
  courseFolderPath: "/courses/cs",
  assignmentFile: "terms/27s1/assignments/lab04/assignment.yml"
};

describe("assignment template-sync Electron service", () => {
  it("takes durable receipt storage only from trusted main-process composition", async () => {
    const backend: AssignmentTemplateSyncBackend = {
      prepare: vi.fn(),
      execute: vi.fn(async () => ({ status: "success" as const, outcomes: [] }))
    };
    const storageRoot = "trusted-application-state";
    const service = createAssignmentTemplateSyncService(
      () => backend,
      async () => ({ status: "success", token: "secret-token" }),
      provideClient,
      () => storageRoot
    );
    await service.execute({
      ...request,
      confirmed: true,
      receiptStorageRoot: "renderer-value"
    } as never);
    expect(backend.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ confirmed: true }),
      { ...credentials, receiptStorageRoot: storageRoot }
    );
  });
  it("lazily loads its main-process backend and passes only assignment identity for prepare", async () => {
    const backend: AssignmentTemplateSyncBackend = {
      prepare: vi.fn(async () => ({
        available: true,
        repositoryCount: 2,
        templateRepository: "course/template",
        recordedTemplateRevision: "baseline"
      })),
      execute: vi.fn(async () => ({ status: "success" as const, outcomes: [] }))
    };
    const load = vi.fn(() => backend);
    const resolveToken = vi.fn(async () => ({ status: "success" as const, token: "secret-token" }));
    const service = createAssignmentTemplateSyncService(load, resolveToken, provideClient);
    expect(load).not.toHaveBeenCalled();
    expect(await service.prepare(request)).toMatchObject({ available: true, repositoryCount: 2 });
    expect(backend.prepare).toHaveBeenCalledExactlyOnceWith(request);
    expect(backend.execute).not.toHaveBeenCalled();
    const execution = { ...request, confirmed: true };
    const result = await service.execute(execution);
    expect(result).toEqual({ status: "success", outcomes: [] });
    expect(resolveToken).toHaveBeenCalledTimes(1);
    expect(provideClient).toHaveBeenCalledExactlyOnceWith("secret-token");
    expect(backend.execute).toHaveBeenCalledExactlyOnceWith(execution, credentials);
    expect(vi.mocked(backend.execute).mock.calls[0]?.[1]?.githubClient).toBe(client);
    expect(JSON.stringify(result)).not.toContain("secret-token");
  });

  it("preserves confirmation and github_token_required without exposing authentication data", async () => {
    const backend: AssignmentTemplateSyncBackend = {
      prepare: vi.fn(),
      execute: vi.fn(async () => ({
        status: "failure" as const,
        outcomes: [],
        blocker: { code: "confirmation_required", message: "Confirm first." }
      }))
    };
    const resolveToken = vi.fn(async () => ({
      status: "failure" as const,
      error: {
        code: "github_cli_auth_failed",
        message: "Sign in with GitHub CLI.",
        exitCode: 1,
        stderrSnippet: null,
        stdoutSnippet: null
      }
    }));
    const service = createAssignmentTemplateSyncService(() => backend, resolveToken, provideClient);

    expect(await service.execute({ ...request, confirmed: false })).toMatchObject({
      blocker: { code: "confirmation_required" }
    });
    expect(resolveToken).not.toHaveBeenCalled();

    const result = await service.execute({ ...request, confirmed: true });
    expect(result).toMatchObject({
      status: "failure",
      blocker: { code: "github_token_required" }
    });
    expect(backend.execute).toHaveBeenCalledTimes(1);
    expect(provideClient).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/secret-token|credential-value|stderr|stdout/iu);
  });

  it("forwards optional repository progress without changing execution requests", async () => {
    const backend: AssignmentTemplateSyncBackend = {
      prepare: vi.fn(),
      execute: vi.fn(async (_request, _credentials, onProgress) => {
        onProgress?.({ current: 1, total: 1, studentId: "ada", repository: "course/lab-ada" });
        return { status: "success" as const, outcomes: [] };
      })
    };
    const progress = vi.fn();
    const service = createAssignmentTemplateSyncService(
      () => backend,
      async () => ({ status: "success", token: "secret-token" }),
      provideClient
    );

    await service.execute({ ...request, confirmed: true }, progress);

    expect(progress).toHaveBeenCalledExactlyOnceWith({
      current: 1,
      total: 1,
      studentId: "ada",
      repository: "course/lab-ada"
    });
    expect(backend.execute).toHaveBeenCalledWith(
      { ...request, confirmed: true },
      credentials,
      progress
    );
  });
});
