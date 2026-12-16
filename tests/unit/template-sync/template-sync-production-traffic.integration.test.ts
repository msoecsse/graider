import { Octokit } from "@octokit/rest";
import { afterEach, expect, it, vi } from "vitest";
import * as dugite from "../../../src/git/dugite-git-runners.js";
import {
  OctokitGitHubClient,
  type OctokitRestClientLike
} from "../../../src/github/octokit-github-client.js";
import { runProductionAssignmentTemplateSync } from "../../../src/template-sync/production-assignment-template-sync-bridge.js";
import { runProductionRepositoryTemplateSync } from "../../../src/template-sync/production-repository-sync-executor.js";
import { withProductionTemplateSyncWorkspace } from "../../../src/template-sync/production-template-sync-workspace.js";
import {
  syncTemplateUpdate,
  type InitializedTemplateSyncAnchors
} from "../../../src/template-sync/template-sync.js";
import {
  describeGitIntegration,
  disableAmbientGitIdentity
} from "../../support/git/integration-fixtures.js";
import {
  setup,
  cleanup,
  git,
  loadSaved,
  save,
  type Fixture
} from "../../support/template-sync-receipt-fixture.js";

const REPOSITORY_ID = 101;
const TEMPLATE_ID = 111;
const TEMPLATE_REQUESTS = [
  "/repos/course/template",
  "/repos/course/template/branches",
  "/repos/course/template/contents",
  "/repos/course/template/commits"
];
const IDENTITY_REQUEST = "/repos/course/student";
const PR_REQUEST = "/repos/course/student/pulls";
const EXPECTED_CLONES = 2;

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await cleanup();
});

// The real Octokit adapter serializes every request through this local transport.
// An unrecognized endpoint fails instead of consulting a network transport.
const localClient = (fixture: Fixture, requests: string[]) => {
  const octokit = new Octokit({
    request: {
      fetch: (...args: Parameters<typeof fetch>) => {
        const input = args[0];
        const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
        const method = args[1]?.method ?? "GET";
        if (method !== "GET") throw new Error("Unexpected HTTP mutation in traffic fixture.");
        requests.push(url.pathname);
        let data: unknown;
        if (url.pathname === TEMPLATE_REQUESTS[0] || url.pathname === IDENTITY_REQUEST) {
          const template = url.pathname === TEMPLATE_REQUESTS[0];
          const name = template ? "template" : "student";
          data = {
            id: template ? TEMPLATE_ID : REPOSITORY_ID,
            owner: { login: "course" },
            name,
            full_name: `course/${name}`,
            default_branch: "main",
            private: true,
            archived: false,
            html_url: `https://github.test/course/${name}`,
            is_template: template
          };
        } else if (url.pathname === TEMPLATE_REQUESTS[1]) data = [{ name: "main" }];
        else if (url.pathname === TEMPLATE_REQUESTS[2]) data = [];
        else if (url.pathname === TEMPLATE_REQUESTS[3]) data = [{ sha: fixture.target }];
        else if (url.pathname === PR_REQUEST) data = [];
        else throw new Error(`Unexpected local HTTP endpoint: ${url.pathname}`);
        return Promise.resolve(
          new Response(JSON.stringify(data), {
            headers: { "content-type": "application/json" }
          })
        );
      }
    }
  });
  return new OctokitGitHubClient({
    token: "synthetic-adapter",
    octokit: octokit as unknown as OctokitRestClientLike
  });
};

describeGitIntegration("production receipt request budget", () => {
  it("matches the pre-receipt success budget and recovers with fetched clone history only", async () => {
    const commands: string[][] = [];
    const original = dugite.createDugiteGitRunners;
    vi.spyOn(dugite, "createDugiteGitRunners").mockImplementation((options) =>
      original({
        ...options,
        onRequest: (request) => {
          commands.push([...request.args]);
          options?.onRequest?.(request);
        }
      })
    );
    const execute = async (
      fixture: Fixture,
      mode: "baseline" | "receipt",
      failCheckpoint = false
    ) => {
      commands.length = 0;
      const requests: string[] = [];
      const client = localClient(fixture, requests);
      let templateId: number | undefined;
      const result = await runProductionAssignmentTemplateSync({
        ...(mode === "baseline"
          ? {}
          : { manifestPath: fixture.manifestPath, receiptStorageRoot: fixture.receiptStorageRoot }),
        manifest: loadSaved(fixture.manifestPath),
        options: { yes: true, json: false, verbose: false },
        token: "synthetic-transport",
        templateCloneUrl: "https://github.com/course/template.git",
        workspace: { githubClient: client },
        resolvedTemplateRepositoryId: () => templateId,
        resolveCurrentTemplateCommitSha: async () => {
          const template = await client.getTemplateRepository("course", "template");
          templateId = template?.id;
          if (template === null) throw new Error("Missing synthetic template.");
          return template.latestCommitSha;
        },
        persistManifest: (manifest) => {
          if (failCheckpoint) throw new Error("Synthetic checkpoint failure");
          save(fixture.manifestPath, manifest);
          return Promise.resolve();
        },
        executor: async (record, target, workspace) => {
          // Substitute only transport destinations/credentials. Use real bundled
          // Git clones, the production workspace, executor and receipt verifier.
          const localWorkspace = {
            ...workspace,
            token: null,
            templateCloneUrl: fixture.templateDirectory,
            studentCloneUrl: fixture.studentRemote
          };
          if (mode === "receipt")
            return await runProductionRepositoryTemplateSync(record, target, localWorkspace);
          // Model the retained pre-receipt executor with its existing identity
          // check: the same workspace + sync path, with no receipt capability.
          let anchors: InitializedTemplateSyncAnchors | undefined;
          const result = await withProductionTemplateSyncWorkspace(
            { ...localWorkspace, templateCommitSha: target },
            async ({ gateway, pullRequests, studentDefaultBranch }) =>
              await syncTemplateUpdate({
                templateRepository: { owner: "course", name: "template" },
                studentRepository: {
                  owner: "course",
                  name: "student",
                  defaultBranch: studentDefaultBranch
                },
                currentTemplateCommitSha: target,
                anchors: {
                  templateSyncBaselineStatus: "initialized",
                  templateCommitSha: fixture.templateBase,
                  studentDefaultBranchCommitSha: fixture.studentBase
                },
                gateway,
                pullRequests,
                updateAnchors: (updated) => {
                  anchors = updated;
                  return Promise.resolve();
                }
              })
          );
          return anchors === undefined ? { result } : { result, anchors };
        }
      });
      const traffic = {
        requests,
        clones: commands.filter(([command]) => command === "clone").length,
        pushes: commands.filter(([command]) => command === "push").length,
        fetches: commands.filter(([command]) => command === "fetch").length,
        remotePolls: commands.filter(([command]) => command === "ls-remote").length
      };
      return { result, traffic };
    };
    const baselineFixture = await setup();
    await disableAmbientGitIdentity(baselineFixture.root);
    const baseline = await execute(baselineFixture, "baseline");
    const successFixture = await setup();
    const success = await execute(successFixture, "receipt");
    const interruptedFixture = await setup();
    const interrupted = await execute(interruptedFixture, "receipt", true);
    const recovery = await execute(interruptedFixture, "receipt");
    const subsequent = await execute(interruptedFixture, "receipt");
    const normal = {
      requests: [...TEMPLATE_REQUESTS, IDENTITY_REQUEST, PR_REQUEST],
      clones: EXPECTED_CLONES,
      pushes: 1,
      fetches: 0,
      remotePolls: 0
    };
    expect(baseline.result, JSON.stringify(baseline)).toMatchObject({ status: "completed" });
    expect(success.result.status).toBe("completed");
    await expect(
      git(successFixture.studentRemote, "log", "-1", "--format=%an <%ae>%n%cn <%ce>", "main")
    ).resolves.toBe(
      "Graider <graider-bot@users.noreply.github.com>\nGraider <graider-bot@users.noreply.github.com>\n"
    );
    expect(baseline.traffic).toEqual(normal);
    expect(success.traffic).toEqual(normal);
    expect(interrupted.result.status).toBe("completed_with_failures");
    expect(interrupted.traffic).toEqual(normal);
    expect(recovery.result.status).toBe("completed");
    expect(recovery.traffic).toEqual({
      ...normal,
      requests: [...TEMPLATE_REQUESTS, IDENTITY_REQUEST],
      pushes: 0
    });
    expect(subsequent.result.status).toBe("completed");
    expect(subsequent.traffic).toEqual(recovery.traffic);
    process.stdout.write(
      `${JSON.stringify({ baseline: baseline.traffic, receipt: success.traffic, interrupted: interrupted.traffic, recovery: recovery.traffic, subsequent: subsequent.traffic })}\n`
    );
  });
});
