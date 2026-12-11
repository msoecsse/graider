import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { describeGitIntegration } from "../../support/git/integration-fixtures.js";
import {
  setup,
  attempt,
  remoteHead,
  loadSaved,
  git,
  cleanup
} from "../../support/template-sync-receipt-fixture.js";

afterEach(cleanup);

describeGitIntegration("Template sync durable checkpoint recovery", () => {
  it("does not write when the saved revision is already current", async () => {
    const fixture = await setup();
    const savedBytes = await readFile(fixture.manifestPath, "utf8");
    await expect(attempt(fixture, false, fixture.templateBase)).resolves.toMatchObject({
      status: "completed",
      outcomes: [{ result: { status: "already_current" } }]
    });
    expect(await remoteHead(fixture)).toBe(fixture.studentBase);
    expect(await readFile(fixture.manifestPath, "utf8")).toBe(savedBytes);
  });

  it("persists an ordinary update and retries from disk without another commit", async () => {
    const fixture = await setup();
    await expect(attempt(fixture)).resolves.toMatchObject({ status: "completed" });
    const pushed = await remoteHead(fixture);
    expect(pushed).not.toBe(fixture.studentBase);
    expect(loadSaved(fixture.manifestPath).repositories[0]?.repository).toMatchObject({
      templateCommitSha: fixture.target,
      studentDefaultBranchCommitSha: pushed
    });
    expect(loadSaved(fixture.manifestPath).template?.commitSha).toBe(fixture.templateBase);
    await expect(attempt(fixture)).resolves.toMatchObject({
      status: "completed",
      outcomes: [{ result: { status: "already_current" } }]
    });
    expect(await remoteHead(fixture)).toBe(pushed);
  });

  it.each([false, true])(
    "does not push twice after a failed checkpoint across fresh clones (retry write fails: %s)",
    async (retryWriteFails) => {
      const fixture = await setup();
      const originalBytes = await readFile(fixture.manifestPath, "utf8");
      const first = await attempt(fixture, true);
      expect(first.status).toBe("completed_with_failures");
      expect("persistenceError" in first && first.persistenceError).toBeInstanceOf(Error);
      const firstPush = await remoteHead(fixture);
      expect(firstPush).not.toBe(fixture.studentBase);
      expect(await readFile(fixture.manifestPath, "utf8")).toBe(originalBytes);
      const retry = await attempt(fixture, retryWriteFails);
      const afterRetry = await remoteHead(fixture);
      console.info(JSON.stringify({ retryWriteFails, firstPush, afterRetry, retry: retry.status }));
      if (retryWriteFails) expect(await readFile(fixture.manifestPath, "utf8")).toBe(originalBytes);
      expect.soft(afterRetry).toBe(firstPush);
      expect([fixture.studentBase, firstPush]).toContain(
        loadSaved(fixture.manifestPath).repositories[0]?.repository.studentDefaultBranchCommitSha
      );
      if (!retryWriteFails) {
        expect(retry.status).toBe("completed");
        expect(
          loadSaved(fixture.manifestPath).repositories[0]?.repository.studentDefaultBranchCommitSha
        ).toBe(firstPush);
      }
      expect(loadSaved(fixture.manifestPath).template?.commitSha).toBe(fixture.templateBase);
    }
  );

  it.each(["student-only.txt", "shared.txt"])(
    "preserves intervening %s work without another remote write or substituting student HEAD as the anchor",
    async (studentPath) => {
      const fixture = await setup();
      await attempt(fixture, true);
      const firstPush = await remoteHead(fixture);
      await git(fixture.studentDirectory, "pull", "--ff-only");
      await writeFile(join(fixture.studentDirectory, studentPath), "intervening work\n");
      await git(fixture.studentDirectory, "add", ".");
      await git(fixture.studentDirectory, "commit", "-m", "Student work after template update");
      await git(fixture.studentDirectory, "push");
      const studentHead = await remoteHead(fixture);
      const originalRefs = await git(fixture.root, "--git-dir", fixture.studentRemote, "show-ref");
      await expect(attempt(fixture)).resolves.toMatchObject({ status: "completed" });
      const afterRetry = await remoteHead(fixture);
      const afterRefs = await git(fixture.root, "--git-dir", fixture.studentRemote, "show-ref");
      console.info(
        JSON.stringify({ studentPath, firstPush, studentHead, afterRetry, originalRefs, afterRefs })
      );
      expect(
        await git(fixture.root, "--git-dir", fixture.studentRemote, "show", `main:${studentPath}`)
      ).toBe("intervening work\n");
      expect.soft(afterRetry).toBe(studentHead);
      expect.soft(afterRefs).toBe(originalRefs);
      const recovered = loadSaved(fixture.manifestPath).repositories[0]?.repository;
      expect([fixture.studentBase, firstPush]).toContain(recovered?.studentDefaultBranchCommitSha);
      expect(recovered?.studentDefaultBranchCommitSha).toBe(firstPush);
      expect(loadSaved(fixture.manifestPath).template?.commitSha).toBe(fixture.templateBase);
    }
  );

  it("demonstrates why a matching tree and update subject cannot prove a prior successful operation", async () => {
    const fixture = await setup();
    await writeFile(join(fixture.studentDirectory, "shared.txt"), "faculty correction\n");
    await git(fixture.studentDirectory, "commit", "-am", "Apply template update");
    await git(fixture.studentDirectory, "push");
    expect((await git(fixture.studentDirectory, "rev-parse", "HEAD^{tree}")).trim()).toBe(
      (await git(fixture.templateDirectory, "rev-parse", "HEAD^{tree}")).trim()
    );
    expect((await git(fixture.studentDirectory, "log", "-1", "--format=%s")).trim()).toBe(
      "Apply template update"
    );
    const saved = loadSaved(fixture.manifestPath);
    expect(saved.operationHistory).toEqual([]);
    expect(saved.repositories[0]?.repository).toMatchObject({
      templateCommitSha: fixture.templateBase,
      studentDefaultBranchCommitSha: fixture.studentBase
    });
  });
});
