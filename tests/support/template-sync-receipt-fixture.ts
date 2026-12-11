import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeGitFixture } from "./git/integration-fixtures.js";
import { createDugiteGitRunners } from "../../src/git/dugite-git-runners.js";
import { GitCommandWorkspaceFactory } from "../../src/git/git-command-workspace.js";
import { loadManifest } from "../../src/manifest/manifest-loader.js";
import type { Manifest } from "../../src/manifest/manifest-models.js";
import { writeManifest } from "../../src/manifest/manifest-renderer.js";
import { syncAssignmentTemplate } from "../../src/template-sync/assignment-template-sync.js";
import { LocalGitTemplateSyncGateway } from "../../src/template-sync/local-git-template-sync-gateway.js";
import {
  syncTemplateUpdate,
  type InitializedTemplateSyncAnchors
} from "../../src/template-sync/template-sync.js";

const SYNTHETIC_REPOSITORY_ID = 101;
const SYNTHETIC_TEMPLATE_REPOSITORY_ID = 111;
const temporaryDirectories: string[] = [];
const runners = createDugiteGitRunners();
export const git = async (cwd: string, ...args: string[]): Promise<string> =>
  await runners.runGit({ cwd, args });
const head = async (cwd: string): Promise<string> => (await git(cwd, "rev-parse", "HEAD")).trim();

export const loadSaved = (manifestPath: string): Manifest => {
  const loaded = loadManifest(manifestPath, { required: true });
  if (loaded.status !== "loaded") throw new Error("Invalid synthetic manifest.");
  return loaded.manifest;
};

export const save = (manifestPath: string, manifest: Manifest): void => {
  if (writeManifest(manifestPath, manifest).status !== "success")
    throw new Error("Synthetic manifest could not be saved.");
};

export const setup = async () => {
  const root = await mkdtemp(join(tmpdir(), "graider-template-checkpoint-"));
  temporaryDirectories.push(root);
  const templateDirectory = join(root, "template");
  const studentDirectory = join(root, "student");
  const studentRemote = join(root, "student.git");
  const manifestPath = join(root, "manifest.yml");
  await git(root, "init", "--initial-branch=main", templateDirectory);
  await git(templateDirectory, "config", "user.name", "Synthetic faculty");
  await git(templateDirectory, "config", "user.email", "faculty@example.test");
  await writeFile(join(templateDirectory, "shared.txt"), "base\n");
  await git(templateDirectory, "add", ".");
  await git(templateDirectory, "commit", "-m", "Template base");
  const templateBase = await head(templateDirectory);
  await git(root, "clone", templateDirectory, studentDirectory);
  await git(studentDirectory, "config", "user.name", "Synthetic student");
  await git(studentDirectory, "config", "user.email", "student@example.test");
  await git(studentDirectory, "checkout", "--orphan", "independent");
  await git(studentDirectory, "add", ".");
  await git(studentDirectory, "commit", "-m", "Independent student base");
  const studentBase = await head(studentDirectory);
  await git(studentDirectory, "branch", "-M", "main");
  await git(root, "init", "--bare", "--initial-branch=main", studentRemote);
  await git(studentDirectory, "remote", "set-url", "origin", studentRemote);
  await git(studentDirectory, "push", "-u", "origin", "main");
  const manifest: Manifest = {
    schemaVersion: 1,
    assignment: {
      courseCode: "CS",
      termCode: "27s1",
      assignmentSlug: "lab",
      assignmentTitle: "Lab"
    },
    source: { sourceFiles: [], inputFingerprint: "synthetic" },
    template: { repository: "course/template", branch: "main", commitSha: templateBase },
    repositories: [
      {
        studentId: "synthetic",
        githubUsername: "student",
        section: "001",
        rosterStatus: "active",
        repository: {
          owner: "course",
          name: "student",
          fullName: "course/student",
          id: SYNTHETIC_REPOSITORY_ID,
          createdFromTemplate: true,
          templateRepository: "course/template",
          templateCommitSha: templateBase,
          studentDefaultBranchCommitSha: studentBase,
          templateSyncBaselineStatus: "initialized"
        },
        permissions: {},
        actions: { enabled: true },
        lifecycle: { repositoryArchived: false, studentAccessRemoved: false, status: "active" },
        warnings: [],
        errors: []
      }
    ],
    operationHistory: [],
    warnings: [],
    errors: []
  };
  save(manifestPath, manifest);
  await writeFile(join(templateDirectory, "shared.txt"), "faculty correction\n");
  await git(templateDirectory, "commit", "-am", "Template correction");
  return {
    root,
    receiptStorageRoot: root,
    templateDirectory,
    studentDirectory,
    studentRemote,
    manifestPath,
    templateBase,
    studentBase,
    target: await head(templateDirectory)
  };
};

export type Fixture = Awaited<ReturnType<typeof setup>>;

// Every attempt reloads disk and uses a fresh clone/gateway. No returned manifest,
// callback, gateway instance or disposable-clone state survives to the retry.
export interface AttemptControl {
  observedRepositoryId?: number;
  templateRepositoryId?: number;
  commands?: string[][];
  requests?: string[];
  fault?: "before_push" | "lost_response" | "receipt";
  onPrepared?: () => void;
  afterPush?: () => void;
  afterCheckpoint?: () => void;
  studentId?: string;
  selectFixture?: (studentId: string) => Fixture;
  mergedPullRequest?: boolean;
}
const createGateway = async (fixture: Fixture, control: AttemptControl) => {
  const attemptRoot = await mkdtemp(join(fixture.root, "attempt-"));
  const studentDirectory = join(attemptRoot, "student");
  await git(attemptRoot, "clone", fixture.studentRemote, studentDirectory);
  await git(studentDirectory, "config", "user.name", "Synthetic faculty");
  await git(studentDirectory, "config", "user.email", "faculty@example.test");
  const factory = new GitCommandWorkspaceFactory(
    createDugiteGitRunners({
      onRequest: (request) => {
        control.commands?.push([...request.args]);
      }
    })
  );
  const studentWorkspace = await factory.open(studentDirectory);
  const push = studentWorkspace.pushBranch.bind(studentWorkspace);
  studentWorkspace.pushBranch = async (request) => {
    if (control.fault === "before_push") throw new Error("Synthetic interruption before push");
    const result = await push(request);
    control.afterPush?.();
    if (control.fault === "lost_response") throw new Error("Synthetic lost push response");
    return result;
  };
  return new LocalGitTemplateSyncGateway({
    templateWorkspace: await factory.open(fixture.templateDirectory),
    studentWorkspace
  });
};

export const attempt = async (
  fixture: Fixture,
  checkpointFails = false,
  target = fixture.target,
  control: AttemptControl = {}
) => {
  return await syncAssignmentTemplate({
    ...(control.studentId === undefined ? {} : { studentId: control.studentId }),
    manifestPath: fixture.manifestPath,
    receiptStorageRoot: fixture.receiptStorageRoot,
    manifest: loadSaved(fixture.manifestPath),
    options: { yes: true, json: false, verbose: false },
    resolveCurrentTemplateCommitSha: () => Promise.resolve(target),
    runRepositorySync: async (record, currentTemplateCommitSha, receipts) => {
      const gateway = await createGateway(
        control.selectFixture?.(record.studentId) ?? fixture,
        control
      );
      let anchors: InitializedTemplateSyncAnchors | undefined;
      const receipt = receipts?.repository(
        record,
        currentTemplateCommitSha,
        control.observedRepositoryId,
        control.templateRepositoryId ?? SYNTHETIC_TEMPLATE_REPOSITORY_ID
      );
      if (receipt !== undefined) {
        const prepare = receipt.prepare.bind(receipt);
        receipt.prepare = (proof) => {
          if (control.fault === "receipt") throw new Error("Synthetic receipt persistence failure");
          prepare(proof);
          control.onPrepared?.();
        };
      }
      const result = await syncTemplateUpdate({
        ...(receipt === undefined ? {} : { receipt }),
        templateRepository: { owner: "course", name: "template" },
        studentRepository: {
          owner: record.repository.owner,
          name: record.repository.name,
          defaultBranch: "main"
        },
        currentTemplateCommitSha,
        anchors: {
          templateSyncBaselineStatus:
            record.repository.templateSyncBaselineStatus ?? "baseline_required",
          ...(record.repository.templateCommitSha === undefined
            ? {}
            : { templateCommitSha: record.repository.templateCommitSha }),
          ...(record.repository.studentDefaultBranchCommitSha === undefined
            ? {}
            : { studentDefaultBranchCommitSha: record.repository.studentDefaultBranchCommitSha })
        },
        gateway,
        pullRequests: {
          findPullRequest: () => {
            control.requests?.push("findPR");
            return Promise.resolve(
              control.mergedPullRequest
                ? {
                    number: 1,
                    url: "https://example.test/pull/1",
                    state: "closed" as const,
                    merged: true
                  }
                : null
            );
          },
          createPullRequest: () => {
            control.requests?.push("createPR");
            return Promise.reject(new Error("Unexpected conflict PR in recovery."));
          }
        },
        updateAnchors: (updated) => {
          anchors = updated;
          return Promise.resolve();
        }
      });
      return anchors === undefined ? { result } : { result, anchors };
    },
    persistManifest: (manifest) => {
      if (checkpointFails) throw new Error("Synthetic checkpoint write failure");
      save(fixture.manifestPath, manifest);
      control.afterCheckpoint?.();
      return Promise.resolve();
    }
  });
};

export const remoteHead = async (fixture: Fixture): Promise<string> =>
  (
    await git(fixture.root, "--git-dir", fixture.studentRemote, "rev-parse", "refs/heads/main")
  ).trim();

export const cleanup = async (): Promise<void> => {
  await Promise.all(temporaryDirectories.splice(0).map(removeGitFixture));
};
