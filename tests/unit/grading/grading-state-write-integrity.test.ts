import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createGradingStatePath,
  loadGradingState,
  saveGradingState,
  type GradingState
} from "../../../src/grading/grading-state.js";
import { markGradingStudentCompleteContext } from "../../../src/grading/grading-student-complete-context.js";
import { makeTestGitSha } from "../../test-git-sha.js";

const roots: string[] = [];
const SHA = makeTestGitSha("a");
const state: GradingState = {
  schemaVersion: 1,
  studentId: "jones",
  submissionCommitSha: SHA,
  status: "published",
  finalScoreOverride: 0,
  appliedComments: [
    {
      id: "approved-finding",
      text: "Faculty-edited feedback",
      deduction: 1.5,
      rubricCategoryId: "design",
      sourceLocation: { file: "src/Main.java", startLine: 2, endLine: 3 },
      sourceAnchor: {
        status: "relocated",
        originalCommitSha: makeTestGitSha("b"),
        originalLocation: { file: "src/Main.java", startLine: 1, endLine: 2 },
        originalText: "  exact reviewed line\n  next reviewed line"
      },
      importProvenance: {
        source: "review_import",
        schemaVersion: 1,
        reviewId: "review-jones-lab04",
        findingId: "design-finding"
      }
    }
  ],
  manualAdjustments: [
    { id: "approved-adjustment", rubricCategoryId: "design", amount: -2, note: "Keep note" }
  ],
  viewState: { scrollTop: 3, cursor: { file: "src/Main.java", line: 2, column: 1 } }
};

const setup = () => {
  const courseRoot = fs.mkdtempSync(path.join(os.tmpdir(), "graider-state-write-integrity-"));
  roots.push(courseRoot);
  const request = { courseRoot, termCode: "27s1", assignmentSlug: "lab04", studentId: "jones" };
  const result = createGradingStatePath(request);
  if (result.status !== "success") throw new Error(result.message);
  expect(saveGradingState(request, state)).toEqual({ status: "success", value: undefined });
  return { request, file: result.value };
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("grading state write integrity", () => {
  it("a failing overlapping writer cannot corrupt another acknowledged save", () => {
    const { request, file } = setup();
    const acknowledged: GradingState = {
      ...state,
      viewState: { scrollTop: 2, cursor: { file: "src/Main.java", line: 3, column: 1 } }
    };
    let acknowledgedBytes: string | undefined;
    // Model two processes opening the temporary file. B commits while A still
    // holds its descriptor; A then writes another chunk and encounters an I/O error.
    vi.spyOn(fs, "writeFileSync").mockImplementationOnce((temporaryFile) => {
      const descriptor =
        typeof temporaryFile === "number" ? temporaryFile : fs.openSync(temporaryFile, "w");
      try {
        fs.writeSync(descriptor, "{");
        expect(saveGradingState(request, acknowledged)).toEqual({
          status: "success",
          value: undefined
        });
        acknowledgedBytes = fs.readFileSync(file, "utf8");
        fs.writeSync(descriptor, "interrupted write");
      } finally {
        if (typeof temporaryFile !== "number") fs.closeSync(descriptor);
      }
      throw new Error("Synthetic write failure");
    });

    expect(saveGradingState(request, { ...state, status: "complete" })).toMatchObject({
      status: "failure",
      code: "grading_state_write_failed"
    });
    expect(acknowledgedBytes).toBeDefined();
    expect(fs.readFileSync(file, "utf8")).toBe(acknowledgedBytes);
    expect(loadGradingState(request)).toEqual({ status: "success", value: acknowledged });
    // A fresh invocation, including duplicate completion, preserves the committed
    // published lifecycle, approved score, exact anchor and imported identity.
    const completion = {
      courseFolderPath: request.courseRoot,
      termCode: request.termCode,
      assignmentSlug: request.assignmentSlug,
      studentId: request.studentId,
      currentSubmissionCommitSha: SHA
    };
    expect(markGradingStudentCompleteContext(completion)).toMatchObject({
      status: "success",
      gradingStatus: "published"
    });
    expect(markGradingStudentCompleteContext(completion)).toMatchObject({
      status: "success",
      gradingStatus: "published"
    });
    expect(loadGradingState(request)).toEqual({ status: "success", value: acknowledged });
  });

  it("failed completion leaves committed feedback intact and can be retried after a stale temporary file", () => {
    const { request, file } = setup();
    const original = { ...state, status: "in_progress" as const };
    expect(saveGradingState(request, original).status).toBe("success");
    const before = fs.readFileSync(file, "utf8");
    const abandoned = `${file}.tmp`;
    fs.writeFileSync(abandoned, "{interrupted previous process", "utf8");
    const completion = {
      courseFolderPath: request.courseRoot,
      termCode: request.termCode,
      assignmentSlug: request.assignmentSlug,
      studentId: request.studentId,
      currentSubmissionCommitSha: SHA
    };
    vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("Synthetic rename failure");
    });
    expect(markGradingStudentCompleteContext(completion)).toEqual({
      status: "grading_state_error",
      studentId: request.studentId,
      code: "grading_state_write_failed"
    });
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(markGradingStudentCompleteContext(completion)).toMatchObject({ status: "success" });
    expect(markGradingStudentCompleteContext(completion)).toMatchObject({ status: "success" });
    expect(loadGradingState(request)).toEqual({
      status: "success",
      value: { ...original, status: "complete" }
    });
    expect(fs.readFileSync(abandoned, "utf8")).toBe("{interrupted previous process");
  });
});
