// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, expect, it } from "vitest";

const CRASH_EXIT_CODE = 86;
const CHILD_TIMEOUT_MS = 10_000;
const COMMIT_SHA_LENGTH = 40;
const SHA = "a".repeat(COMMIT_SHA_LENGTH);
const roots: string[] = [];
const state = {
  schemaVersion: 1,
  studentId: "jones",
  submissionCommitSha: SHA,
  status: "complete",
  finalScoreOverride: 0,
  appliedComments: [
    {
      id: "approved-feedback",
      text: "Preserve this faculty feedback",
      deduction: -2.5,
      rubricCategoryId: "code",
      sourceLocation: { file: "Main.java", startLine: 1, endLine: 1 },
      sourceAnchor: {
        status: "relocated",
        originalCommitSha: "b".repeat(COMMIT_SHA_LENGTH),
        originalLocation: { file: "Main.java", startLine: 2, endLine: 2 },
        originalText: "class Main {}"
      }
    }
  ],
  manualAdjustments: [
    { id: "approved-adjustment", rubricCategoryId: "code", amount: -1.5, note: "Keep note" }
  ]
};
interface Remote {
  content: string;
  sha: string;
  acceptedWrites: number;
}
interface Traffic {
  kind: string;
  input: Record<string, unknown>;
}
const setup = (managed: boolean, existing = false) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-report-restart-"));
  roots.push(root);
  const course = path.join(root, "course");
  const runtime = managed ? path.join(root, "runtime") : course;
  fs.cpSync(path.resolve("../tests/fixtures/roster/valid-course"), course, { recursive: true });
  fs.appendFileSync(
    path.join(course, "terms/27s1/assignments/lab04/assignment.yml"),
    "\ngrading:\n  required_files: [Main.java]\n  rubric:\n    - id: code\n      name: Code\n      points: 100\n"
  );
  const manifest = path.join(runtime, "terms/27s1/manifests/lab04/manifest.yml");
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.copyFileSync(path.resolve("../tests/fixtures/manifest/valid-manifest/manifest.yml"), manifest);
  fs.mkdirSync(path.join(root, "student"));
  fs.writeFileSync(path.join(root, "student/Main.java"), "class Main {}\n");
  fs.writeFileSync(path.join(root, "head.txt"), SHA);
  const stateFile = path.join(runtime, ".graider/grading/27s1/lab04/state/jones.json");
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(state));
  const originalBytes = fs.readFileSync(stateFile, "utf8");
  const remoteFile = path.join(root, "remote.json");
  if (existing)
    fs.writeFileSync(
      remoteFile,
      JSON.stringify({ content: "Old report", sha: "old-sha", acceptedWrites: 0 })
    );
  const remote = () => JSON.parse(fs.readFileSync(remoteFile, "utf8")) as Remote;
  const traffic = (): Traffic[] =>
    fs
      .readFileSync(path.join(root, "traffic.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Traffic);
  const run = (boundary = "run") => {
    const child = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        path.resolve("../tests/support/grading-report-recovery-child.ts"),
        root,
        boundary
      ],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        timeout: CHILD_TIMEOUT_MS,
        env: {
          ...process.env,
          GRAIDER_MANAGED_COURSE_SOURCE: managed ? course : "",
          GRAIDER_MANAGED_COURSE_RUNTIME: managed ? runtime : ""
        }
      }
    );
    expect(child.error).toBeUndefined();
    expect(child.signal).toBeNull();
    expect(child.stderr).toBe("");
    const crashed = ["after_remote", "before_status", "after_status"].includes(boundary);
    expect(child.status).toBe(crashed ? CRASH_EXIT_CODE : 0);
    if (crashed) expect(child.stdout).toBe("");
    return crashed ? null : (JSON.parse(child.stdout) as { status: string; remoteWrite?: string });
  };
  return { root, course, runtime, stateFile, originalBytes, remoteFile, remote, traffic, run };
};
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it.each([
  { managed: false, boundary: "lost_response", existing: false },
  { managed: false, boundary: "lost_response", existing: true },
  { managed: true, boundary: "lost_response", existing: true },
  { managed: false, boundary: "after_remote", existing: false },
  { managed: true, boundary: "after_remote", existing: true },
  { managed: false, boundary: "before_status", existing: false },
  { managed: true, boundary: "before_status", existing: true },
  { managed: false, boundary: "after_status", existing: false },
  { managed: true, boundary: "after_status", existing: true }
])(
  "reconciles $boundary in a fresh process (managed runtime: $managed, existing: $existing)",
  ({ managed, boundary, existing }) => {
    const fixture = setup(managed, existing);
    const first = fixture.run(boundary);
    if (boundary === "lost_response") expect(first).toEqual({ status: "report_publish_failed" });
    const persisted = JSON.parse(fs.readFileSync(fixture.stateFile, "utf8"));
    expect(persisted).toEqual(
      boundary === "after_status" ? { ...state, status: "published" } : state
    );
    if (boundary !== "after_status")
      expect(fs.readFileSync(fixture.stateFile, "utf8")).toBe(fixture.originalBytes);
    const beforeRetry = fs.readFileSync(fixture.remoteFile, "utf8");
    expect(fixture.remote().acceptedWrites).toBe(1);
    expect(fixture.remote().content).toContain("Preserve this faculty feedback");
    expect(fixture.remote().content).toContain(SHA);
    expect(fixture.remote().content).toContain("0 / 100");
    const retry = fixture.run();
    if (boundary === "after_status") {
      // Historical diagnosis: only these lifecycle labels differed before the
      // repair. The byte-identical remote and unchanged-write assertions follow.
      const previous = JSON.parse(beforeRetry) as Remote;
      expect(
        fixture
          .remote()
          .content.replace('data-grading-status="published"', 'data-grading-status="complete"')
          .replace("Grading status: Published", "Grading status: Complete")
      ).toBe(previous.content);
    }
    expect(retry).toMatchObject({ status: "success", remoteWrite: "unchanged" });
    expect(fs.readFileSync(fixture.remoteFile, "utf8")).toBe(beforeRetry);
    expect(JSON.parse(fs.readFileSync(fixture.stateFile, "utf8"))).toEqual({
      ...state,
      status: "published"
    });
    const traffic = fixture.traffic();
    expect(traffic.filter((call) => call.kind === "metadata")).toHaveLength(2);
    expect(traffic.filter((call) => call.kind === "contents")).toHaveLength(3);
    expect(traffic.filter((call) => call.kind === "put")).toHaveLength(
      boundary === "lost_response" ? 3 : 1
    );
    if (managed) expect(fs.existsSync(path.join(fixture.course, ".graider/grading"))).toBe(false);
  }
);

it("leaves Complete after a pre-write failure and writes exactly once on fresh retry", () => {
  const fixture = setup(false);
  expect(fixture.run("before_remote")).toEqual({ status: "report_publish_failed" });
  expect(fs.existsSync(fixture.remoteFile)).toBe(false);
  expect(fs.readFileSync(fixture.stateFile, "utf8")).toBe(fixture.originalBytes);
  expect(fixture.run()).toMatchObject({ status: "success", remoteWrite: "created_or_updated" });
  expect(fixture.remote().acceptedWrites).toBe(1);
});

it.each([
  { change: "submission", boundary: "after_remote" },
  { change: "authorization", boundary: "after_remote" },
  { change: "submission", boundary: "after_status" },
  { change: "authorization", boundary: "after_status" }
])(
  "rejects changed $change on restart after $boundary without touching the report",
  ({ change, boundary }) => {
    const fixture = setup(true);
    fixture.run(boundary);
    const beforeState = fs.readFileSync(fixture.stateFile, "utf8");
    const beforeRetry = fs.readFileSync(fixture.remoteFile, "utf8");
    const traffic = fixture.traffic();
    if (change === "submission")
      fs.writeFileSync(path.join(fixture.root, "head.txt"), "c".repeat(COMMIT_SHA_LENGTH));
    else fs.writeFileSync(path.join(fixture.root, "deny-access"), "deny");
    expect(fixture.run()).toMatchObject({
      status: change === "submission" ? "submission_changed" : "student_not_accessible"
    });
    expect(fs.readFileSync(fixture.stateFile, "utf8")).toBe(beforeState);
    expect(fs.readFileSync(fixture.remoteFile, "utf8")).toBe(beforeRetry);
    expect(fixture.traffic()).toEqual(traffic);
  }
);

it.each([false, true])(
  "replays durable Published through bulk without another write (managed runtime: %s)",
  (managed) => {
    const fixture = setup(managed);
    fixture.run("after_status");
    const before = fs.readFileSync(fixture.remoteFile, "utf8");
    const beforeState = fs.readFileSync(fixture.stateFile, "utf8");
    expect(fixture.run("bulk")).toMatchObject({
      status: "success",
      results: [{ studentId: "jones", result: { status: "success", remoteWrite: "unchanged" } }]
    });
    expect(fs.readFileSync(fixture.remoteFile, "utf8")).toBe(before);
    expect(fs.readFileSync(fixture.stateFile, "utf8")).toBe(beforeState);
    expect(fixture.traffic().filter((call) => call.kind === "put")).toHaveLength(1);
  }
);

it.each(["feedback", "revision", "rubric", "destination", "remote_content"])(
  "publishes a genuine %s change after durable Published, then replays without writing",
  (change) => {
    const fixture = setup(true);
    expect(fixture.run()).toMatchObject({ status: "success", remoteWrite: "created_or_updated" });
    const first = fixture.remote();
    let expectedState = { ...state, status: "published" };
    if (change === "feedback") {
      expectedState = {
        ...expectedState,
        status: "complete",
        appliedComments: state.appliedComments.map((comment) => ({
          ...comment,
          text: "Explicitly revised feedback"
        }))
      };
      fs.writeFileSync(fixture.stateFile, JSON.stringify(expectedState));
    } else if (change === "revision") {
      const reviewedSha = "d".repeat(COMMIT_SHA_LENGTH);
      expectedState = { ...expectedState, status: "complete", submissionCommitSha: reviewedSha };
      fs.writeFileSync(fixture.stateFile, JSON.stringify(expectedState));
      fs.writeFileSync(path.join(fixture.root, "head.txt"), reviewedSha);
    } else if (change === "rubric") {
      const assignmentFile = path.join(
        fixture.course,
        "terms/27s1/assignments/lab04/assignment.yml"
      );
      fs.writeFileSync(
        assignmentFile,
        fs.readFileSync(assignmentFile, "utf8").replace("      points: 100", "      points: 80")
      );
      expect(fs.readFileSync(assignmentFile, "utf8")).toContain("      points: 80");
    } else if (change === "destination") {
      const destination = "feedback/final.html";
      const configFile = path.join(fixture.course, "course.yml");
      fs.appendFileSync(
        configFile,
        `\n  student_publish:\n    enabled: true\n    mode: graider-generated\n    destination_file: ${destination}\n`
      );
      fs.writeFileSync(path.join(fixture.root, "report-path.txt"), destination);
      // This file now represents the newly selected, empty synthetic destination.
      fs.rmSync(fixture.remoteFile);
    } else {
      fs.writeFileSync(
        fixture.remoteFile,
        JSON.stringify({ ...first, content: "Externally changed report", sha: "external-sha" })
      );
    }
    expect(fixture.run()).toMatchObject({ status: "success", remoteWrite: "created_or_updated" });
    const changed = fixture.remote();
    expect(changed.acceptedWrites).toBe(change === "destination" ? 1 : 2);
    if (change === "feedback") expect(changed.content).toContain("Explicitly revised feedback");
    if (change === "revision") expect(changed.content).toContain(expectedState.submissionCommitSha);
    if (change === "rubric") expect(changed.content).toContain("0 / 80");
    expect(JSON.parse(fs.readFileSync(fixture.stateFile, "utf8"))).toEqual({
      ...expectedState,
      status: "published"
    });
    expect(fixture.run()).toMatchObject({ status: "success", remoteWrite: "unchanged" });
    expect(fixture.remote()).toEqual(changed);
    const traffic = fixture.traffic();
    expect(traffic.filter((call) => call.kind === "metadata")).toHaveLength(3);
    expect(traffic.filter((call) => call.kind === "contents")).toHaveLength(5);
    expect(traffic.filter((call) => call.kind === "put")).toHaveLength(2);
  }
);

it("preserves a newer remote SHA conflict during explicit republish after durable Published", () => {
  const fixture = setup(false);
  fixture.run("after_status");
  const revised = {
    ...state,
    appliedComments: state.appliedComments.map((comment) => ({ ...comment, text: "Revised" }))
  };
  fs.writeFileSync(fixture.stateFile, JSON.stringify(revised));
  const before = fs.readFileSync(fixture.stateFile, "utf8");
  const originalSha = fixture.remote().sha;
  expect(fixture.run("remote_changed")).toEqual({ status: "report_publish_failed" });
  expect(fixture.remote()).toEqual({
    content: "Newer remote edit",
    sha: "newer-remote-sha",
    acceptedWrites: 1
  });
  expect(fs.readFileSync(fixture.stateFile, "utf8")).toBe(before);
  const traffic = fixture.traffic();
  const retries = traffic.filter((call) => call.kind === "put").slice(1);
  expect(retries).toHaveLength(3);
  expect(retries.every((call) => call.input.sha === originalSha)).toBe(true);
  expect(traffic.filter((call) => call.kind === "contents")).toHaveLength(4);
});
