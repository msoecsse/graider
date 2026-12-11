import { managedOperationalFixture } from "./managedOperationalFixtures";
import { ManagedReconciliationService } from "./managedReconciliation";
import { removeGitFixture } from "./gitIntegrationFixtures";
// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateOperationalCourseSource } from "./managedCourseMutationGuard";
import { getProductionGitWorkspaceFactory } from "./gitWorkspaceReader";
import type { RemoteCourse } from "./remoteCourseTypes";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fixtureGit } from "./managedOperationalFixtures";

interface ReceiptFixture {
  root: string;
  manifestPath: string;
  receiptStorageRoot: string;
  studentRemote: string;
  studentBase: string;
  target: string;
}
const SYNTHETIC_COURSE_ID = 20;
const SYNTHETIC_ORGANIZATION_ID = 10;
const SYNTHETIC_USER_ID = 42;
const roots: string[] = [];
const executeFile = promisify(execFile);
const fixtureFile = (fixture: ReceiptFixture) => path.join(fixture.root, "guarded-fixture.json");
const child = async (file: string, boundary: string) => {
  const result = await executeFile(
    process.execPath,
    [
      "--import",
      "tsx",
      path.resolve("../tests/support/template-sync-receipt-child.ts"),
      file,
      boundary
    ],
    { cwd: path.resolve("..") }
  );
  return result.stdout;
};
const setup = async (): Promise<ReceiptFixture> => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-receipt-guard-"));
  roots.push(root);
  const fixture = JSON.parse(
    await child(path.join(root, "fixture.json"), "setup")
  ) as ReceiptFixture;
  roots.push(fixture.root);
  return fixture;
};
const attempt = async (
  fixture: ReceiptFixture,
  checkpointFails = false,
  control: { commands?: string[][] } = {}
) => {
  const file = fixtureFile(fixture);
  fs.writeFileSync(file, JSON.stringify(fixture));
  const result = JSON.parse(
    await child(file, checkpointFails ? "checkpoint_failed" : "observed_run")
  ) as { status: string; commands: string[][] };
  control.commands?.push(...result.commands);
  return result;
};
const git = async (cwd: string, ...args: string[]) => await fixtureGit(cwd, args);
const remoteHead = async (fixture: ReceiptFixture) =>
  await git(fixture.root, "--git-dir", fixture.studentRemote, "rev-parse", "refs/heads/main");

afterEach(async () => {
  await Promise.all(roots.splice(0).map(removeGitFixture));
});

describe("template receipt storage across guarded course operations", () => {
  it("keeps a failed checkpoint recoverable across guarded source refresh and the next explicit update", async () => {
    const fixture = await setup();
    const root = path.join(fixture.root, "course");
    fs.mkdirSync(root);
    await git(root, "init", "--initial-branch=main");
    await git(root, "config", "user.name", "Synthetic faculty");
    await git(root, "config", "user.email", "faculty@example.test");
    fs.writeFileSync(path.join(root, "course.yml"), "synthetic course\n");
    fs.writeFileSync(path.join(root, ".gitignore"), "/terms/*/manifests/*/manifest.yml\n");
    await git(root, "add", ".");
    await git(root, "commit", "-m", "Synthetic course source");
    const authoritativeCommit = (await git(root, "rev-parse", "HEAD")).trim();
    await git(root, "remote", "add", "origin", "https://github.com/course/source.git");
    await git(root, "update-ref", "refs/remotes/origin/main", authoritativeCommit);
    await git(root, "branch", "--set-upstream-to=origin/main", "main");
    const manifestPath = path.join(root, "terms", "27s1", "manifests", "lab", "manifest.yml");
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.copyFileSync(fixture.manifestPath, manifestPath);
    const courseFixture = { ...fixture, manifestPath };
    const course = {
      repositoryId: SYNTHETIC_COURSE_ID,
      organizationId: SYNTHETIC_ORGANIZATION_ID,
      organizationLogin: "course",
      name: "source",
      defaultBranch: "main"
    } as RemoteCourse;
    const validate = (mode: "source_update" | "new_mutation") =>
      validateOperationalCourseSource({
        root,
        course,
        authoritativeCommit,
        mode,
        factory: getProductionGitWorkspaceFactory(),
        resolveOrigin: async () => ({
          id: course.repositoryId,
          organizationId: course.organizationId
        })
      });
    expect(await validate("source_update")).toBe(authoritativeCommit);
    expect((await attempt(courseFixture, true)).status).toBe("completed_with_failures");
    const pushed = await remoteHead(fixture);
    expect(pushed).not.toBe(fixture.studentBase);
    expect(await git(root, "status", "--porcelain")).toBe("");
    expect(await validate("source_update")).toBe(authoritativeCommit);
    expect(await validate("new_mutation")).toBe(authoritativeCommit);
    const commands: string[][] = [];
    expect((await attempt(courseFixture, false, { commands })).status).toBe("completed");
    expect(
      commands.filter(([command]) => ["push", "fetch", "ls-remote"].includes(command ?? ""))
    ).toEqual([]);
    expect(fs.readFileSync(manifestPath, "utf8")).toContain(
      `student_default_branch_commit_sha: ${pushed}`
    );
    expect((await attempt(courseFixture)).status).toBe("completed");
    expect(await git(root, "status", "--porcelain")).toBe("");
    expect(await validate("source_update")).toBe(authoritativeCommit);
  });
  it("preserves application receipt bytes and ownership across cache replacement, then recovers explicitly", async () => {
    const f = await managedOperationalFixture();
    try {
      const initial = await setup();
      const manifestPath = path.join(
        path.dirname(f.cache),
        "runtime",
        "terms",
        "27s1",
        "manifests",
        "lab",
        "manifest.yml"
      );
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.copyFileSync(initial.manifestPath, manifestPath);
      const receipt = { ...initial, manifestPath, receiptStorageRoot: f.root };
      expect((await attempt(receipt, true)).status).toBe("completed_with_failures");
      expect(await git(f.cache, "status", "--porcelain")).toBe("");
      const journalRoot = path.join(f.root, "template-sync-receipts");
      const journalName = fs.readdirSync(journalRoot)[0];
      if (journalName === undefined) throw new Error("Missing journal fixture");
      const journal = path.join(journalRoot, journalName);
      const snapshot = () =>
        Object.fromEntries(
          fs
            .readdirSync(journal)
            .map((name) => [name, fs.readFileSync(path.join(journal, name), "utf8")])
        );
      const before = snapshot();
      fs.appendFileSync(path.join(f.cache, "course.yml"), "# local evidence\n");
      const request = {
        sessionGeneration: 1,
        onReconciliationProgress: () => {},
        userData: f.root,
        userId: SYNTHETIC_USER_ID,
        course: f.course,
        username: "jones",
        signal: new AbortController().signal,
        revalidateSession: async () => true,
        authenticate: () => f.authenticate("oauth-fixture-secret"),
        onProgress: () => {},
        reader: f.reader
      };
      const service = new ManagedReconciliationService();
      const plan = await service.plan(request);
      expect(plan.status).toBe("review_required");
      const planId = plan.planId;
      if (planId === undefined) throw new Error("Missing reconciliation plan");
      const reviewedCache = { plan, apply: () => service.apply(request, planId, true) };
      expect(reviewedCache.plan.evidence?.files.some((file) => file.path.includes("receipt"))).toBe(
        false
      );
      expect((await reviewedCache.apply()).status).toBe("completed");
      expect(snapshot()).toEqual(before);
      expect(await git(f.cache, "status", "--porcelain")).toBe("");
      const commands: string[][] = [];
      expect((await attempt(receipt, false, { commands })).status).toBe("completed");
      expect(
        commands.filter(([command]) => ["push", "fetch", "ls-remote"].includes(command ?? ""))
      ).toEqual([]);
      expect(fs.readFileSync(receipt.manifestPath, "utf8")).toContain(
        `template_commit_sha: ${receipt.target}`
      );
    } finally {
      await removeGitFixture(f.root);
    }
  });
});
