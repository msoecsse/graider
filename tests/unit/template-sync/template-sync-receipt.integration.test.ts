import { createHash } from "node:crypto";
import fs from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { describeGitIntegration } from "../../support/git/integration-fixtures.js";
import {
  setup,
  attempt,
  remoteHead,
  loadSaved,
  save,
  git,
  cleanup,
  type Fixture
} from "../../support/template-sync-receipt-fixture.js";
import { TemplateSyncReceiptSession } from "../../../src/template-sync/template-sync-receipt.js";

const runChild = promisify(execFile);
const CRASH_EXIT_CODE = 86;
const receiptDirectory = (fixture: Fixture): string =>
  join(
    fixture.receiptStorageRoot,
    "template-sync-receipts",
    createHash("sha256")
      .update(join(fs.realpathSync.native(join(fixture.manifestPath, "..")), "manifest.yml"))
      .digest("hex")
  );
const receiptFile = (fixture: Fixture): string => {
  const directory = receiptDirectory(fixture);
  const name = fs.readdirSync(directory).find((candidate) => candidate.endsWith(".receipt.json"));
  if (name === undefined) throw new Error("Expected pending synthetic receipt.");
  return join(directory, name);
};
const anchors = (fixture: Fixture) => loadSaved(fixture.manifestPath).repositories[0]?.repository;
const remoteWrites = (commands: string[][]) => commands.filter((args) => args[0] === "push");
const remoteReads = (commands: string[][]) =>
  commands.filter((args) => ["fetch", "ls-remote"].includes(args[0] ?? ""));

afterEach(cleanup);

describeGitIntegration("Template sync receipt crash, ownership and traffic", () => {
  it("preserves and refuses a former manifest-adjacent journal before any remote operation", async () => {
    const fixture = await setup();
    const former = join(fixture.root, ".manifest.yml.template-sync");
    fs.mkdirSync(former);
    const evidence = join(former, "unfinished.receipt.json");
    const bytes = "untrusted old journal; preserve for manual reconciliation";
    fs.writeFileSync(evidence, bytes);
    const commands: string[][] = [];
    const requests: string[] = [];
    const result = await attempt(fixture, false, fixture.target, { commands, requests });
    expect(result).toMatchObject({ status: "failure", failure: { stage: "invalid_repository" } });
    expect(commands).toEqual([]);
    expect(requests).toEqual([]);
    expect(fs.readFileSync(evidence, "utf8")).toBe(bytes);
  });
  it.each(["flush", "publish", "reservation"])(
    "does not push when durable receipt %s fails",
    async (boundary) => {
      const fixture = await setup();
      const commands: string[][] = [];
      const open = fs.openSync;
      const flush = fs.fsyncSync;
      const link = fs.linkSync;
      const rename = fs.renameSync;
      const receiptDescriptors = new Set<number>();
      const openSpy = vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
        const descriptor = open(file, flags, mode);
        if (
          String(file).includes(".receipt.json.") &&
          String(file).endsWith(".tmp") &&
          !String(file).includes(".operation.")
        )
          receiptDescriptors.add(descriptor);
        return descriptor;
      });
      const flushSpy = vi.spyOn(fs, "fsyncSync").mockImplementation((descriptor) => {
        if (boundary === "flush" && receiptDescriptors.delete(descriptor))
          throw new Error("Synthetic flush failure");
        flush(descriptor);
      });
      const linkSpy = vi.spyOn(fs, "linkSync").mockImplementation((source, target) => {
        if (boundary === "publish" && String(target).endsWith(".receipt.json"))
          throw new Error("Synthetic receipt publication failure");
        link(source, target);
      });
      const renameSpy = vi.spyOn(fs, "renameSync").mockImplementation((source, target) => {
        if (boundary === "reservation" && String(target).endsWith(".operation"))
          throw new Error("Synthetic reservation failure");
        rename(source, target);
      });
      try {
        expect((await attempt(fixture, false, fixture.target, { commands })).status).toBe(
          "completed_with_failures"
        );
        expect(remoteWrites(commands)).toEqual([]);
        expect(await remoteHead(fixture)).toBe(fixture.studentBase);
        expect(anchors(fixture)?.templateCommitSha).toBe(fixture.templateBase);
        expect(
          fs.readdirSync(receiptDirectory(fixture)).filter((name) => name.endsWith(".tmp"))
        ).toEqual([]);
      } finally {
        openSpy.mockRestore();
        flushSpy.mockRestore();
        linkSpy.mockRestore();
        renameSpy.mockRestore();
      }
    }
  );
  it("uses no extra remote reads after a confirmed exact push and cleans its receipt", async () => {
    const fixture = await setup();
    const commands: string[][] = [];
    const requests: string[] = [];
    await expect(
      attempt(fixture, false, fixture.target, { commands, requests })
    ).resolves.toMatchObject({ status: "completed" });
    expect(remoteWrites(commands)).toHaveLength(1);
    expect(remoteReads(commands)).toEqual([]);
    expect(requests).toEqual(["findPR"]);
    expect(
      fs.readdirSync(receiptDirectory(fixture)).filter((name) => name.endsWith(".receipt.json"))
    ).toEqual([]);
    expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(await remoteHead(fixture));
  });

  it.each(["receipt", "before_push", "lost_response"] as const)(
    "handles %s failure without guessing or a duplicate push",
    async (fault) => {
      const fixture = await setup();
      const first = await attempt(fixture, false, fixture.target, { fault });
      expect(first.status).toBe("completed_with_failures");
      const pushed = await remoteHead(fixture);
      if (fault === "lost_response") expect(pushed).not.toBe(fixture.studentBase);
      else expect(pushed).toBe(fixture.studentBase);
      const commands: string[][] = [];
      const requests: string[] = [];
      const retry = await attempt(fixture, false, fixture.target, { commands, requests });
      if (fault === "before_push") {
        expect(retry.status).toBe("completed_with_failures");
        expect(remoteWrites(commands)).toEqual([]);
      } else {
        expect(retry.status).toBe("completed");
        expect(remoteWrites(commands)).toHaveLength(fault === "receipt" ? 1 : 0);
        expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(await remoteHead(fixture));
      }
      expect(remoteReads(commands)).toEqual([]);
      if (fault !== "receipt") expect(requests).toEqual([]);
    }
  );

  it.each(["prepared", "pushed", "checkpointed"])(
    "recovers after a real process exits at %s with no disposable clone state",
    async (boundary) => {
      const fixture = await setup();
      const fixturePath = join(fixture.root, "fixture.json");
      fs.writeFileSync(fixturePath, JSON.stringify(fixture));
      const child = await runChild(
        process.execPath,
        [
          "--import",
          "tsx",
          resolve("tests/support/template-sync-receipt-child.ts"),
          fixturePath,
          boundary
        ],
        { cwd: process.cwd() }
      ).then(
        () => null,
        (error: unknown) => error
      );
      expect(child).toMatchObject({ code: CRASH_EXIT_CODE });
      const pushed = await remoteHead(fixture);
      const commands: string[][] = [];
      const requests: string[] = [];
      const recovered = await attempt(fixture, false, fixture.target, { commands, requests });
      expect(remoteWrites(commands)).toEqual([]);
      expect(remoteReads(commands)).toEqual([]);
      expect(requests).toEqual([]);
      if (boundary === "prepared") {
        expect(recovered.status).toBe("completed_with_failures");
        expect(pushed).toBe(fixture.studentBase);
        expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(fixture.studentBase);
        expect(fs.existsSync(receiptFile(fixture))).toBe(true);
      } else {
        expect(recovered.status).toBe("completed");
        expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(pushed);
        expect(pushed).not.toBe(fixture.studentBase);
        expect(
          fs.readdirSync(receiptDirectory(fixture)).filter((name) => name.endsWith(".receipt.json"))
        ).toEqual([]);
      }
    }
  );

  it("elects a single writer when two real processes race to synchronize", async () => {
    const fixture = await setup();
    const fixturePath = join(fixture.root, "fixture.json");
    fs.writeFileSync(fixturePath, JSON.stringify(fixture));
    const args = [
      "--import",
      "tsx",
      resolve("tests/support/template-sync-receipt-child.ts"),
      fixturePath,
      "run"
    ];
    const results = await Promise.all([
      runChild(process.execPath, args, { cwd: process.cwd() }),
      runChild(process.execPath, args, { cwd: process.cwd() })
    ]);
    expect(results.some((result) => result.stdout.includes("completed"))).toBe(true);
    expect(
      (
        await git(
          fixture.root,
          "--git-dir",
          fixture.studentRemote,
          "rev-list",
          "--count",
          `${fixture.studentBase}..refs/heads/main`
        )
      ).trim()
    ).toBe("1");
    expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(await remoteHead(fixture));
  });

  it("retains proof through repeated checkpoint and finalization failures", async () => {
    const fixture = await setup();
    await attempt(fixture, true);
    const pushed = await remoteHead(fixture);
    const proof = fs.readFileSync(receiptFile(fixture), "utf8");
    for (const failedCheckpoint of [true, true, false]) {
      const commands: string[][] = [];
      const unlink = fs.unlinkSync;
      const failure = vi.spyOn(fs, "unlinkSync").mockImplementation((file) => {
        if (String(file).endsWith(".receipt.json"))
          throw new Error("Synthetic finalization failure");
        unlink(file);
      });
      try {
        expect(
          (await attempt(fixture, failedCheckpoint, fixture.target, { commands })).status
        ).toBe("completed_with_failures");
        expect(fs.readFileSync(receiptFile(fixture), "utf8")).toBe(proof);
        expect(remoteWrites(commands)).toEqual([]);
      } finally {
        failure.mockRestore();
      }
    }
    expect((await attempt(fixture)).status).toBe("completed");
    expect(await remoteHead(fixture)).toBe(pushed);
    expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(pushed);
    expect(loadSaved(fixture.manifestPath).template?.commitSha).toBe(fixture.templateBase);
  });

  it.each([
    "identity",
    "target",
    "anchors",
    "corrupt",
    "hardlink",
    "missing",
    "operation_identity",
    "duplicate",
    "divergent_ref",
    "local_only"
  ])("fails closed on %s evidence", async (invalid) => {
    const fixture = await setup();
    await attempt(fixture, true);
    const pushed = await remoteHead(fixture);
    if (invalid === "identity" || invalid === "anchors") {
      const manifest = loadSaved(fixture.manifestPath);
      const record = manifest.repositories[0];
      if (record === undefined) throw new Error("Expected repository.");
      if (invalid === "identity") record.repository.id = 202;
      else record.repository.studentDefaultBranchCommitSha = pushed;
      save(fixture.manifestPath, manifest);
    }
    if (invalid === "corrupt") fs.writeFileSync(receiptFile(fixture), "{}");
    if (invalid === "duplicate") {
      const file = receiptFile(fixture);
      fs.copyFileSync(file, file.replace(".receipt.json", ".duplicate.receipt.json"));
    }
    if (invalid === "hardlink") {
      const file = receiptFile(fixture);
      fs.renameSync(file, `${file}.original`);
      // A hard link exercises the same untrusted regular-file guard on Windows too.
      fs.linkSync(`${file}.original`, file);
    }
    if (invalid === "missing") fs.unlinkSync(receiptFile(fixture));
    if (invalid === "operation_identity") {
      const file = `${receiptFile(fixture)}.operation`;
      fs.writeFileSync(
        file,
        JSON.stringify({
          version: 1,
          operationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          state: "prepared"
        })
      );
    }
    if (invalid === "divergent_ref" || invalid === "local_only") {
      await git(
        fixture.root,
        "--git-dir",
        fixture.studentRemote,
        "update-ref",
        "refs/heads/main",
        fixture.studentBase
      );
      if (invalid === "local_only")
        await git(
          fixture.root,
          "--git-dir",
          fixture.studentRemote,
          "update-ref",
          "refs/heads/unrelated",
          pushed
        );
    }
    const commands: string[][] = [];
    const requests: string[] = [];
    const result = await attempt(
      fixture,
      false,
      invalid === "target" ? fixture.templateBase : fixture.target,
      { commands, requests }
    );
    expect(result.status).toBe("completed_with_failures");
    expect(remoteWrites(commands)).toEqual([]);
    expect(remoteReads(commands)).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("retains an interrupted conflict branch receipt and refuses duplicate branch/PR writes", async () => {
    const fixture = await setup();
    fs.writeFileSync(join(fixture.studentDirectory, "shared.txt"), "student correction\n");
    await git(fixture.studentDirectory, "commit", "-am", "Student conflicting work");
    await git(fixture.studentDirectory, "push");
    const commands: string[][] = [];
    const requests: string[] = [];
    expect((await attempt(fixture, false, fixture.target, { commands, requests })).status).toBe(
      "completed_with_failures"
    );
    expect(remoteWrites(commands)).toHaveLength(1);
    expect(requests).toEqual(["findPR", "createPR"]);
    const refs = await git(fixture.root, "--git-dir", fixture.studentRemote, "show-ref");
    commands.length = 0;
    requests.length = 0;
    expect((await attempt(fixture, false, fixture.target, { commands, requests })).status).toBe(
      "completed_with_failures"
    );
    expect(remoteWrites(commands)).toEqual([]);
    expect(requests).toEqual([]);
    expect(await git(fixture.root, "--git-dir", fixture.studentRemote, "show-ref")).toBe(refs);
    expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(fixture.studentBase);
    expect(fs.readFileSync(receiptFile(fixture), "utf8")).not.toMatch(/token|authorization/iu);
  });

  it("binds ID-less legacy first updates to observed identity without adopting that ID into the manifest", async () => {
    const fixture = await setup();
    const manifest = loadSaved(fixture.manifestPath);
    const record = manifest.repositories[0];
    if (record === undefined) throw new Error("Expected repository.");
    delete record.repository.id;
    save(fixture.manifestPath, manifest);
    const observedRepositoryId = 101;
    expect((await attempt(fixture, true, fixture.target, { observedRepositoryId })).status).toBe(
      "completed_with_failures"
    );
    const pushed = await remoteHead(fixture);
    const commands: string[][] = [];
    const replacementRepositoryId = 202;
    expect(
      (
        await attempt(fixture, false, fixture.target, {
          observedRepositoryId: replacementRepositoryId,
          commands
        })
      ).status
    ).toBe("completed_with_failures");
    expect((await attempt(fixture, false, fixture.target, { observedRepositoryId })).status).toBe(
      "completed"
    );
    expect(anchors(fixture)?.id).toBeUndefined();
    expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(pushed);
    expect(remoteWrites(commands)).toEqual([]);
  });

  it("rejects a changed authenticated template identity using the existing observation", async () => {
    const fixture = await setup();
    await attempt(fixture, true);
    const commands: string[][] = [];
    const replacementTemplateId = 222;
    expect(
      (
        await attempt(fixture, false, fixture.target, {
          templateRepositoryId: replacementTemplateId,
          commands
        })
      ).status
    ).toBe("completed_with_failures");
    expect(remoteWrites(commands)).toEqual([]);
    expect(remoteReads(commands)).toEqual([]);
    expect(anchors(fixture)?.templateCommitSha).toBe(fixture.templateBase);
  });

  it("recovers a lost push response after historical baseline initialization was checkpointed", async () => {
    const fixture = await setup();
    const manifest = loadSaved(fixture.manifestPath);
    const record = manifest.repositories[0];
    if (record === undefined) throw new Error("Expected repository.");
    delete record.repository.studentDefaultBranchCommitSha;
    record.repository.templateSyncBaselineStatus = "baseline_required";
    save(fixture.manifestPath, manifest);
    expect((await attempt(fixture, false, fixture.target, { fault: "lost_response" })).status).toBe(
      "completed_with_failures"
    );
    const pushed = await remoteHead(fixture);
    expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(fixture.studentBase);
    const commands: string[][] = [];
    expect((await attempt(fixture, false, fixture.target, { commands })).status).toBe("completed");
    expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(pushed);
    expect(remoteWrites(commands)).toEqual([]);
    expect(loadSaved(fixture.manifestPath).template?.commitSha).toBe(fixture.templateBase);
  });

  it("does not substitute current HEAD for an unproven historical merged-PR anchor", async () => {
    const fixture = await setup();
    const commands: string[][] = [];
    const requests: string[] = [];
    expect(
      (
        await attempt(fixture, false, fixture.target, {
          commands,
          requests,
          mergedPullRequest: true
        })
      ).status
    ).toBe("completed_with_failures");
    expect(anchors(fixture)?.studentDefaultBranchCommitSha).toBe(fixture.studentBase);
    expect(remoteWrites(commands)).toEqual([]);
    expect(requests).toEqual(["findPR"]);
  });

  it("checkpoints a selected proven operation without clearing another repository's unfinished receipt", async () => {
    const fixture = await setup();
    const second = await setup();
    const manifest = loadSaved(fixture.manifestPath);
    const record = loadSaved(second.manifestPath).repositories[0];
    if (record === undefined) throw new Error("Expected second repository.");
    record.studentId = "second";
    record.githubUsername = "student2";
    record.repository.id = 202;
    record.repository.name = "student2";
    record.repository.fullName = "course/student2";
    record.repository.templateCommitSha = fixture.templateBase;
    manifest.repositories.push(record);
    save(fixture.manifestPath, manifest);
    const secondFixture = { ...second, templateDirectory: fixture.templateDirectory };
    const selectFixture = (studentId: string) => (studentId === "second" ? secondFixture : fixture);
    expect((await attempt(fixture, true, fixture.target, { selectFixture })).status).toBe(
      "completed_with_failures"
    );
    const firstPush = await remoteHead(fixture);
    const secondPush = await remoteHead(second);
    const pendingBefore = fs
      .readdirSync(receiptDirectory(fixture))
      .filter((name) => name.endsWith(".receipt.json"));
    expect(pendingBefore).toHaveLength(2);
    const commands: string[][] = [];
    expect(
      (
        await attempt(fixture, false, fixture.target, {
          selectFixture,
          studentId: "synthetic",
          commands
        })
      ).status
    ).toBe("completed");
    const partial = loadSaved(fixture.manifestPath);
    expect(
      partial.repositories.find((candidate) => candidate.studentId === "synthetic")?.repository
        .studentDefaultBranchCommitSha
    ).toBe(firstPush);
    expect(
      partial.repositories.find((candidate) => candidate.studentId === "second")?.repository
        .studentDefaultBranchCommitSha
    ).toBe(second.studentBase);
    expect(
      fs.readdirSync(receiptDirectory(fixture)).filter((name) => name.endsWith(".receipt.json"))
    ).toHaveLength(1);
    expect(
      (await attempt(fixture, false, fixture.target, { selectFixture, commands })).status
    ).toBe("completed");
    expect(
      loadSaved(fixture.manifestPath).repositories.find(
        (candidate) => candidate.studentId === "second"
      )?.repository.studentDefaultBranchCommitSha
    ).toBe(secondPush);
    expect(remoteWrites(commands)).toEqual([]);
    expect(remoteReads(commands)).toEqual([]);
  });

  it("serializes concurrent sessions and rejects a closed writer and concurrent manifest edit", async () => {
    const fixture = await setup();
    const manifest = loadSaved(fixture.manifestPath);
    const owner = new TemplateSyncReceiptSession(
      fixture.manifestPath,
      manifest,
      fixture.receiptStorageRoot
    );
    expect(
      () =>
        new TemplateSyncReceiptSession(fixture.manifestPath, manifest, fixture.receiptStorageRoot)
    ).toThrow(/another writer/);
    owner.close();
    const next = new TemplateSyncReceiptSession(
      fixture.manifestPath,
      manifest,
      fixture.receiptStorageRoot
    );
    expect(() => {
      owner.assertWritable();
    }).toThrow(/stale writer/);
    fs.appendFileSync(fixture.manifestPath, "\n# Concurrent faculty edit\n");
    expect(() => {
      next.assertWritable();
    }).toThrow(/changed manifest/);
    next.close();
    const commands: string[][] = [];
    const result = await attempt(fixture, false, fixture.target, {
      commands,
      onPrepared: () => {
        fs.appendFileSync(fixture.manifestPath, "\n# Edit after preparation\n");
      }
    });
    expect(result.status).toBe("completed_with_failures");
    expect(remoteWrites(commands)).toEqual([]);
    expect(fs.readFileSync(fixture.manifestPath, "utf8")).toContain("Edit after preparation");
  });
});
