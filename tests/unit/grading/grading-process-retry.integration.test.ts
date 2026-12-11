import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import {
  createGradingStatePath,
  loadGradingState,
  saveGradingState,
  type GradingState
} from "../../../src/grading/grading-state.js";
import { editGradingStudentCommentContext } from "../../../src/grading/applied-comment-context.js";
import { calculateGrade } from "../../../src/grading/grading-state-operations.js";
import { makeTestGitSha } from "../../test-git-sha.js";

const CRASH_EXIT_CODE = 86;
const CHILD_TIMEOUT_MS = 10_000;
const SHA = makeTestGitSha("a");
const roots: string[] = [];
const rubric = [{ id: "design", name: "Design", points: 10 }];
const original: GradingState = {
  schemaVersion: 1,
  studentId: "jones",
  submissionCommitSha: SHA,
  status: "published",
  finalScoreOverride: 0,
  appliedComments: [
    {
      id: "faculty-edited",
      text: "Faculty approved text",
      deduction: 1.5,
      rubricCategoryId: "design",
      sourceLocation: { file: "src/Main.java", startLine: 2, endLine: 3 },
      sourceAnchor: {
        status: "relocated",
        originalCommitSha: makeTestGitSha("b"),
        originalLocation: { file: "src/Main.java", startLine: 1, endLine: 2 },
        originalText: "  exact\n  reviewed"
      },
      importProvenance: {
        source: "review_import",
        schemaVersion: 1,
        reviewId: "prior-review",
        findingId: "prior-finding"
      }
    }
  ],
  manualAdjustments: [
    { id: "prior-adjustment", rubricCategoryId: "design", amount: -2, note: "Prior faculty note" }
  ],
  viewState: { scrollTop: 3, cursor: { file: "src/Main.java", line: 2, column: 1 } }
};

const setup = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-process-retry-"));
  roots.push(root);
  fs.cpSync(path.resolve("tests/fixtures/roster/valid-course"), root, { recursive: true });
  fs.appendFileSync(
    path.join(root, "terms/27s1/assignments/lab04/assignment.yml"),
    "\ngrading:\n  required_files:\n    - src/Main.java\n  rubric:\n    - id: design\n      name: Design\n      points: 10\n"
  );
  const request = {
    courseRoot: root,
    termCode: "27s1",
    assignmentSlug: "lab04",
    studentId: "jones"
  };
  expect(saveGradingState(request, original).status).toBe("success");
  const location = createGradingStatePath(request);
  if (location.status !== "success") throw new Error(location.message);
  const read = () => {
    const loaded = loadGradingState(request);
    if (loaded.status !== "success") throw new Error("Expected canonical synthetic state.");
    return loaded.value;
  };
  const run = (action: string, id: string, boundary = "run") => {
    const child = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        path.resolve("tests/support/grading-persistence-child.ts"),
        root,
        SHA,
        action,
        id,
        boundary
      ],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        timeout: CHILD_TIMEOUT_MS,
        env: {
          ...process.env,
          GRAIDER_MANAGED_COURSE_SOURCE: "",
          GRAIDER_MANAGED_COURSE_RUNTIME: ""
        }
      }
    );
    expect(child.error).toBeUndefined();
    expect(child.signal).toBeNull();
    expect(child.stderr).toBe("");
    expect(child.status).toBe(boundary === "run" ? 0 : CRASH_EXIT_CODE);
    if (boundary !== "run") expect(child.stdout).toBe("");
    return boundary === "run"
      ? (JSON.parse(child.stdout) as { status: string; code?: string })
      : null;
  };
  return { root, request, file: location.value, read, run };
};

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("grading process termination and fresh-process retry", () => {
  it.each(["before_replace", "after_replace"])(
    "reconciles a comment retry after %s without suppressing a separate action",
    (boundary) => {
      const fixture = setup();
      const before = fs.readFileSync(fixture.file, "utf8");
      fixture.run("comment", "retry-comment", boundary);
      if (boundary === "before_replace") {
        expect(fs.readFileSync(fixture.file, "utf8")).toBe(before);
        expect(
          fs.readdirSync(path.dirname(fixture.file)).filter((name) => name.endsWith(".tmp"))
        ).toHaveLength(1);
      } else expect(fixture.read().appliedComments).toHaveLength(2);
      expect(fixture.run("comment", "retry-comment")).toMatchObject(
        boundary === "before_replace"
          ? { status: "success" }
          : { status: "grading_state_error", code: "duplicate_applied_comment_id" }
      );
      const acknowledged = fs.readFileSync(fixture.file, "utf8");
      expect(fixture.run("comment", "retry-comment")).toMatchObject({
        code: "duplicate_applied_comment_id"
      });
      expect(fs.readFileSync(fixture.file, "utf8")).toBe(acknowledged);
      expect(fixture.run("comment", "separate-comment")).toMatchObject({ status: "success" });
      const state = fixture.read();
      expect(state).toEqual({
        ...original,
        status: "complete",
        finalScoreOverride: undefined,
        appliedComments: [
          original.appliedComments[0],
          {
            id: "retry-comment",
            text: "Intentional identical feedback",
            deduction: 1.5,
            rubricCategoryId: "design"
          },
          {
            id: "separate-comment",
            text: "Intentional identical feedback",
            deduction: 1.5,
            rubricCategoryId: "design"
          }
        ]
      });
      expect(calculateGrade(state, rubric)).toMatchObject({
        status: "success",
        value: { totalScore: 3.5 }
      });
    }
  );

  it("rejects an adjustment retry after replacement without losing its note or a separate adjustment", () => {
    const fixture = setup();
    fixture.run("adjustment", "retry-adjustment", "after_replace");
    const acknowledged = fs.readFileSync(fixture.file, "utf8");
    expect(fixture.run("adjustment", "retry-adjustment")).toMatchObject({
      code: "duplicate_manual_adjustment_id"
    });
    expect(fs.readFileSync(fixture.file, "utf8")).toBe(acknowledged);
    expect(fixture.run("adjustment", "separate-adjustment")).toMatchObject({ status: "success" });
    const state = fixture.read();
    expect(state.appliedComments).toEqual(original.appliedComments);
    expect(state.manualAdjustments).toEqual([
      ...original.manualAdjustments,
      { id: "retry-adjustment", rubricCategoryId: "design", amount: -2, note: "Keep note" },
      { id: "separate-adjustment", rubricCategoryId: "design", amount: -2, note: "Keep note" }
    ]);
    expect(calculateGrade(state, rubric)).toMatchObject({
      status: "success",
      value: { totalScore: 2.5 }
    });
  });

  it("retains approved zero through unacknowledged view and completion saves", () => {
    const fixture = setup();
    fixture.run("view", "view", "after_replace");
    expect(fixture.run("view", "view")).toMatchObject({ status: "success" });
    expect(fixture.run("complete", "completion")).toMatchObject({ status: "success" });
    expect(fixture.read().status).toBe("published");
    expect(
      saveGradingState(fixture.request, { ...fixture.read(), status: "in_progress" }).status
    ).toBe("success");
    fixture.run("complete", "completion", "after_replace");
    expect(fixture.run("complete", "completion")).toMatchObject({ status: "success" });
    const state = fixture.read();
    expect(state).toEqual({
      ...original,
      status: "complete",
      viewState: { scrollTop: 2, cursor: { file: "src/Main.java", line: 3, column: 1 } }
    });
    expect(calculateGrade(state, rubric)).toMatchObject({
      status: "success",
      value: { totalScore: 0 }
    });
  });

  it("replays interrupted import finding commits after restart while retaining faculty edits and distinct findings", () => {
    const fixture = setup();
    fixture.run("import", "first-finding", "after_replace");
    const first = fixture.read().appliedComments[1];
    if (!first) throw new Error("Expected committed finding.");
    expect(
      editGradingStudentCommentContext(
        {
          courseFolderPath: fixture.root,
          termCode: "27s1",
          assignmentSlug: "lab04",
          studentId: "jones",
          currentSubmissionCommitSha: SHA
        },
        first.id,
        {
          text: "Faculty revised imported text",
          deduction: 0.5,
          rubricCategoryId: "design",
          sourceLocation: first.sourceLocation
        }
      )
    ).toMatchObject({ status: "success" });
    // Restore an explicit approved zero/published lifecycle to ensure additive
    // import neither reopens grading nor changes that faculty decision.
    expect(
      saveGradingState(fixture.request, {
        ...fixture.read(),
        status: "published",
        finalScoreOverride: 0
      }).status
    ).toBe("success");
    const beforeRetry = fs.readFileSync(fixture.file, "utf8");
    expect(fixture.run("import", "first-finding")).toMatchObject({ status: "duplicate" });
    expect(fs.readFileSync(fixture.file, "utf8")).toBe(beforeRetry);
    expect(fixture.run("import", "second-finding")).toMatchObject({ status: "applied" });
    const state = fixture.read();
    expect(state).toMatchObject({
      status: "published",
      finalScoreOverride: 0,
      submissionCommitSha: SHA,
      manualAdjustments: original.manualAdjustments,
      viewState: original.viewState
    });
    expect(state.appliedComments).toHaveLength(3);
    expect(state.appliedComments[0]).toEqual(original.appliedComments[0]);
    expect(state.appliedComments[1]).toEqual({
      ...first,
      text: "Faculty revised imported text",
      deduction: 0.5
    });
    const second = state.appliedComments[2];
    if (!second) throw new Error("Expected distinct second finding.");
    expect({ ...second, id: first.id }).toEqual({
      ...first,
      importProvenance: { ...first.importProvenance, findingId: "second-finding" }
    });
    expect(state.appliedComments[2]?.id).not.toBe(first.id);
    expect(calculateGrade(state, rubric)).toMatchObject({
      status: "success",
      value: { totalScore: 0 }
    });
  });
});
