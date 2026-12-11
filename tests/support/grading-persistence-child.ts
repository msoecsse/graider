import fs from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { addGradingStudentCommentContext } from "../../src/grading/applied-comment-context.js";
import { addGradingStudentManualAdjustmentContext } from "../../src/grading/manual-adjustment-context.js";
import { markGradingStudentCompleteContext } from "../../src/grading/grading-student-complete-context.js";
import { saveGradingStudentViewStateContext } from "../../src/grading/grading-student-view-state-context.js";
import { createGradingStatePath } from "../../src/grading/grading-state.js";
import type {
  FindingPlan,
  ReviewImportContext
} from "../../src/review-import/review-plan-models.js";
import { makeTestGitSha } from "../test-git-sha.js";

const CRASH_EXIT_CODE = 86;
const [courseFolderPath, sha, action, id, boundary] = process.argv.slice(2);
if (!courseFolderPath || !sha || !action || !id) throw new Error("Synthetic arguments required.");
const request = {
  courseFolderPath,
  termCode: "27s1",
  assignmentSlug: "lab04",
  studentId: "jones",
  currentSubmissionCommitSha: sha
};
const statePath = createGradingStatePath({ ...request, courseRoot: courseFolderPath });
if (statePath.status !== "success") throw new Error(statePath.message);
const rename = fs.renameSync;
// Abrupt process exit deliberately skips the writer's finally cleanup and any
// result acknowledgement. Only the canonical grading replacement is intercepted.
fs.renameSync = (source, destination) => {
  const target = String(destination) === statePath.value;
  if (target && boundary === "before_replace") process.exit(CRASH_EXIT_CODE);
  rename(source, destination);
  if (target && boundary === "after_replace") process.exit(CRASH_EXIT_CODE);
};

const applyImport = () => {
  const backend = createRequire(import.meta.url)(
    resolve("ui/dist-electron/reviewImportBackend.cjs")
  ) as {
    applyFinding: (
      assignment: typeof request & { courseFolderId: string },
      context: ReviewImportContext,
      studentId: string,
      finding: FindingPlan,
      canonicalSha: string,
      reviewedSha: string
    ) => { status: string };
  };
  const finding: FindingPlan = {
    finding: { id, text: "Separate finding with identical text", deduction: 1.5 },
    provenance: {
      source: "review_import",
      schemaVersion: 1,
      reviewId: "restart-review",
      findingId: id
    },
    key: JSON.stringify(["restart-review", id]),
    status: "ready",
    duplicate: false,
    duplicateSource: null,
    rubric: { status: "exact", categoryId: "design", diagnostics: [] },
    anchor: {
      status: "ready",
      original: { file: "src/Main.java", startLine: 1, endLine: 2, excerpt: "  exact\n  reviewed" },
      proposed: { file: "src/Main.java", startLine: 2, endLine: 3 },
      diagnostics: []
    },
    diagnostics: [],
    eligibleToApply: true,
    requiresApproval: false,
    recoveryRequired: false,
    operation: "add_comment"
  };
  const context: ReviewImportContext = {
    assignment: {
      courseCode: "se2030",
      termCode: request.termCode,
      assignmentSlug: request.assignmentSlug
    },
    rubric: [{ id: "design", name: "Design", points: 10 }],
    submissions: [
      {
        student: { studentId: "jones", githubUsername: "synthetic" },
        repository: { owner: "example-org", name: "synthetic" },
        currentCommitSha: sha,
        gradingState: null,
        diagnostics: []
      }
    ],
    repository: () => Promise.reject(new Error("Apply must not contact a repository."))
  };
  return backend.applyFinding(
    { ...request, courseFolderId: "synthetic" },
    context,
    "jones",
    finding,
    sha,
    makeTestGitSha("b")
  );
};

const result =
  action === "comment"
    ? addGradingStudentCommentContext(request, {
        id,
        text: "Intentional identical feedback",
        deduction: 1.5,
        rubricCategoryId: "design"
      })
    : action === "adjustment"
      ? addGradingStudentManualAdjustmentContext(request, {
          id,
          rubricCategoryId: "design",
          amount: -2,
          note: "Keep note"
        })
      : action === "complete"
        ? markGradingStudentCompleteContext(request)
        : action === "view"
          ? saveGradingStudentViewStateContext({
              ...request,
              viewState: { scrollTop: 2, cursor: { file: "src/Main.java", line: 3, column: 1 } }
            })
          : action === "import"
            ? applyImport()
            : (() => {
                throw new Error("Unknown synthetic action.");
              })();
process.stdout.write(JSON.stringify(result));
