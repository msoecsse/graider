// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import { fixtureGit } from "./managedOperationalFixtures.js";
import { GIT_INTEGRATION_TIMEOUT_MS, removeGitFixture } from "./gitIntegrationFixtures.js";
import { afterEach, expect, it } from "vitest";
import type {
  BulkPublishGradingStudentReportsResult,
  GradingBulkReportPublicationProgress
} from "./gradingBulkReportPublicationService.js";

const CRASH_EXIT_CODE = 86;
const CHILD_TIMEOUT_MS = 10_000;
const COMMIT_SHA_LENGTH = 40;
const RUBRIC_POINTS = 100;
const COMMENT_DEDUCTION = -2.5;
const MANUAL_ADJUSTMENT = -1.5;
const studentDefinitions = ["jones", "smith", "chen", "taylor", "river"].map(
  (studentId, index) => ({
    studentId,
    githubUsername: `github-${studentId}`,
    sha: String(index + 1).repeat(COMMIT_SHA_LENGTH),
    score: index
  })
);
const roots: string[] = [];
const stateFor = (student: (typeof studentDefinitions)[number]) => ({
  schemaVersion: 1,
  studentId: student.studentId,
  submissionCommitSha: student.sha,
  status: "complete",
  ...(student.score === 0 ? { finalScoreOverride: 0 } : {}),
  appliedComments: [
    {
      id: `${student.studentId}-feedback`,
      text: `Approved feedback for ${student.studentId}`,
      deduction: COMMENT_DEDUCTION - student.score,
      rubricCategoryId: "code",
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 },
      sourceAnchor: {
        status: "relocated",
        originalCommitSha: "b".repeat(COMMIT_SHA_LENGTH),
        originalLocation: { file: "src/Main.java", startLine: 2, endLine: 2 },
        originalText: "class Main {}"
      }
    }
  ],
  manualAdjustments: [
    {
      id: `${student.studentId}-adjustment`,
      rubricCategoryId: "code",
      amount: MANUAL_ADJUSTMENT,
      note: "Keep note"
    }
  ]
});
interface Traffic {
  studentId: string;
  kind: string;
}
interface Remote {
  content: string;
  sha: string;
  acceptedWrites: number;
}
const setup = async (managed: boolean) => {
  const students = studentDefinitions.map((student) => ({ ...student }));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-bulk-recovery-"));
  roots.push(root);
  const course = path.join(root, "course");
  const runtime = managed ? path.join(root, "runtime") : course;
  fs.cpSync(path.resolve("../tests/fixtures/roster/valid-course"), course, { recursive: true });
  fs.appendFileSync(
    path.join(course, "terms/27s1/assignments/lab04/assignment.yml"),
    "\ngrading:\n  required_files: [Main.java]\n  rubric:\n    - id: code\n      name: Code\n      points: 100\n"
  );
  const originalManifest = YAML.parse(
    fs.readFileSync(path.resolve("../tests/fixtures/manifest/valid-manifest/manifest.yml"), "utf8")
  ) as { repositories: Array<{ repository: Record<string, unknown> }> };
  const template = originalManifest.repositories[0];
  expect(template).toBeDefined();
  originalManifest.repositories = students.map((student, index) => ({
    ...template,
    student_id: student.studentId,
    github_username: student.githubUsername,
    section: "001",
    repository: {
      ...template?.repository,
      id: index + 1,
      name: `27s1-se2030-lab04-${student.githubUsername}`,
      full_name: `example-org/27s1-se2030-lab04-${student.githubUsername}`,
      html_url: `https://github.com/example-org/27s1-se2030-lab04-${student.githubUsername}`
    }
  }));
  const manifest = path.join(runtime, "terms/27s1/manifests/lab04/manifest.yml");
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, YAML.stringify(originalManifest));
  const statePath = (studentId: string) =>
    path.join(runtime, ".graider/grading/27s1/lab04/state", `${studentId}.json`);
  const remotePath = (studentId: string) => path.join(root, `${studentId}-remote.json`);
  for (const student of students) {
    const repository = path.join(root, student.studentId);
    fs.mkdirSync(path.join(repository, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(repository, "src/Main.java"),
      `class Main {} // ${student.studentId}\n`
    );
    const git = (args: string[]) => fixtureGit(repository, args);
    await git(["init", "--initial-branch=main"]);
    await git(["add", "src/Main.java"]);
    await git([
      "-c",
      "user.name=Synthetic Faculty",
      "-c",
      "user.email=faculty@example.test",
      "-c",
      "commit.gpgSign=false",
      "commit",
      "-m",
      `Reviewed ${student.studentId}`
    ]);
    student.sha = (await git(["rev-parse", "HEAD"])).trim();
    fs.mkdirSync(path.dirname(statePath(student.studentId)), { recursive: true });
    fs.writeFileSync(statePath(student.studentId), JSON.stringify(stateFor(student)));
  }
  const lines = <T>(file: string): T[] => {
    const text = fs.readFileSync(path.join(root, file), "utf8").trim();
    return text ? (text.split("\n").map((line) => JSON.parse(line)) as T[]) : [];
  };
  const run = (
    selected = students.map(({ studentId }) => studentId),
    failures: Record<string, string> = {},
    crash = false
  ) => {
    fs.writeFileSync(
      path.join(root, "batch.json"),
      JSON.stringify({ students, selected, failures })
    );
    const child = spawnSync(
      process.execPath,
      ["--import", "tsx", path.resolve("../tests/support/grading-bulk-publication-child.ts"), root],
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
    expect(child.status).toBe(crash ? CRASH_EXIT_CODE : 0);
    if (crash) expect(child.stdout).toBe("");
    return crash ? null : (JSON.parse(child.stdout) as BulkPublishGradingStudentReportsResult);
  };
  const checkState = (published: readonly string[]) => {
    for (const student of students) {
      const expected = stateFor(student);
      if (published.includes(student.studentId)) expected.status = "published";
      expect(JSON.parse(fs.readFileSync(statePath(student.studentId), "utf8"))).toEqual(expected);
    }
    if (managed) expect(fs.existsSync(path.join(course, ".graider/grading"))).toBe(false);
  };
  const remote = (studentId: string): Remote | undefined =>
    fs.existsSync(remotePath(studentId))
      ? (JSON.parse(fs.readFileSync(remotePath(studentId), "utf8")) as Remote)
      : undefined;
  const checkReports = () => {
    for (const student of students) {
      const report = remote(student.studentId);
      expect(report?.acceptedWrites).toBe(1);
      expect(report?.content).toContain(student.sha);
      const score =
        student.score === 0
          ? 0
          : RUBRIC_POINTS + COMMENT_DEDUCTION - student.score + MANUAL_ADJUSTMENT;
      expect(report?.content).toContain(`${score} / ${RUBRIC_POINTS}`);
      expect(report?.content).toContain(`Approved feedback for ${student.studentId}`);
      expect(report?.content).toContain(`class Main {} // ${student.studentId}`);
      for (const other of students.filter(({ studentId }) => studentId !== student.studentId)) {
        expect(report?.content).not.toContain(`Approved feedback for ${other.studentId}`);
        expect(report?.content).not.toContain(other.sha);
      }
    }
  };
  return { run, statePath, remotePath, remote, checkState, checkReports, lines, students };
};
afterEach(async () => {
  await Promise.all(roots.splice(0).map(removeGitFixture));
});

it.each([false, true])(
  "retries only failed/ambiguous items after mixed real publication outcomes (managed: %s)",
  { timeout: GIT_INTEGRATION_TIMEOUT_MS },
  async (managed) => {
    const fixture = await setup(managed);
    const first = fixture.run(undefined, {
      smith: "before_remote",
      chen: "lost_response",
      taylor: "record_failure"
    });
    expect(first?.results.map(({ studentId, result }) => [studentId, result.status])).toEqual([
      ["jones", "success"],
      ["smith", "report_publish_failed"],
      ["chen", "report_publish_failed"],
      ["taylor", "publication_state_record_failed"],
      ["river", "success"]
    ]);
    expect(first?.results[3]?.result).toMatchObject({ remoteReportPublished: true });
    expect(first?.results[2]?.result).not.toHaveProperty("remoteReportPublished");
    fixture.checkState(["jones", "river"]);
    expect(fixture.remote("smith")).toBeUndefined();
    expect(fixture.remote("chen")?.acceptedWrites).toBe(1);
    expect(fixture.remote("taylor")?.acceptedWrites).toBe(1);
    const unchanged = ["jones", "river"].map((id) => ({
      id,
      state: fs.readFileSync(fixture.statePath(id), "utf8"),
      report: fs.readFileSync(fixture.remotePath(id), "utf8")
    }));
    const progress = fixture.lines<GradingBulkReportPublicationProgress>("progress.jsonl");
    expect(progress.map(({ completed }) => completed)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
    expect(
      progress.flatMap(({ lastCompleted }) => (lastCompleted ? [lastCompleted.result.status] : []))
    ).toEqual(first?.results.map(({ result }) => result.status));
    const traffic = fixture.lines<Traffic>("traffic.jsonl");
    expect(
      fixture
        .run(["smith", "chen", "taylor"])
        ?.results.map(({ studentId, result }) => [
          studentId,
          result.status,
          "remoteWrite" in result ? result.remoteWrite : undefined
        ])
    ).toEqual([
      ["smith", "success", "created_or_updated"],
      ["chen", "success", "unchanged"],
      ["taylor", "success", "unchanged"]
    ]);
    for (const value of unchanged) {
      expect(fs.readFileSync(fixture.statePath(value.id), "utf8")).toBe(value.state);
      expect(fs.readFileSync(fixture.remotePath(value.id), "utf8")).toBe(value.report);
    }
    const retryTraffic = fixture.lines<Traffic>("traffic.jsonl").slice(traffic.length);
    expect(retryTraffic.filter(({ kind }) => kind === "metadata")).toHaveLength(3);
    expect(retryTraffic.filter(({ kind }) => kind === "contents")).toHaveLength(4);
    expect(
      retryTraffic.filter(({ kind }) => kind === "put").map(({ studentId }) => studentId)
    ).toEqual(["smith"]);
    fixture.checkState(fixture.students.map(({ studentId }) => studentId));
    fixture.checkReports();
  }
);

it.each([
  { managed: false, boundary: "after_remote" },
  { managed: true, boundary: "after_remote" },
  { managed: false, boundary: "after_status" },
  { managed: true, boundary: "after_status" }
])(
  "resumes the remaining batch after $boundary interruption (managed: $managed)",
  { timeout: GIT_INTEGRATION_TIMEOUT_MS },
  async ({ managed, boundary }) => {
    const fixture = await setup(managed);
    fixture.run(undefined, { smith: boundary }, true);
    const published = boundary === "after_status" ? ["jones", "smith"] : ["jones"];
    fixture.checkState(published);
    expect(fixture.remote("smith")?.acceptedWrites).toBe(1);
    expect(fixture.remote("chen")).toBeUndefined();
    const before = fs.readFileSync(fixture.remotePath("smith"), "utf8");
    const progress = fixture.lines<GradingBulkReportPublicationProgress>("progress.jsonl");
    expect(progress.at(-1)).toEqual({ total: 5, completed: 1, currentStudentId: "smith" });
    const remaining = fixture.students
      .map(({ studentId }) => studentId)
      .filter((id) => !published.includes(id));
    const retry = fixture.run(remaining);
    expect(retry?.results.map(({ studentId }) => studentId)).toEqual(remaining);
    expect(retry?.results.every(({ result }) => result.status === "success")).toBe(true);
    if (boundary === "after_remote")
      expect(retry?.results[0]?.result).toMatchObject({ remoteWrite: "unchanged" });
    expect(fs.readFileSync(fixture.remotePath("smith"), "utf8")).toBe(before);
    fixture.checkState(fixture.students.map(({ studentId }) => studentId));
    fixture.checkReports();
  }
);

it.each([false, true])(
  "isolates per-item revision/access and awaited course-identity refusal (managed: %s)",
  { timeout: GIT_INTEGRATION_TIMEOUT_MS },
  async (managed) => {
    const fixture = await setup(managed);
    const result = fixture.run(undefined, {
      smith: "stale_revision",
      chen: "denied",
      taylor: "stale_course"
    });
    expect(result?.results.map(({ studentId, result }) => [studentId, result.status])).toEqual([
      ["jones", "success"],
      ["smith", "submission_changed"],
      ["chen", "student_not_accessible"],
      ["taylor", "report_publish_failed"],
      ["river", "success"]
    ]);
    fixture.checkState(["jones", "river"]);
    const traffic = fixture.lines<Traffic>("traffic.jsonl");
    expect(traffic.some(({ studentId }) => studentId === "smith" || studentId === "chen")).toBe(
      false
    );
    expect(
      traffic.filter(({ studentId }) => studentId === "taylor").map(({ kind }) => kind)
    ).toEqual(["metadata", "contents"]);
    expect(fixture.remote("taylor")).toBeUndefined();
    expect(
      fixture
        .run(["smith", "chen", "taylor"])
        ?.results.every(({ result }) => result.status === "success")
    ).toBe(true);
    fixture.checkState(fixture.students.map(({ studentId }) => studentId));
    fixture.checkReports();
  }
);
