import { courseRuntimePath } from "../core/course-runtime-paths.js";
import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { legacyCourseWriteIncompatible } from "../config/legacy-course-compatibility.js";
import path from "node:path";
import { z } from "zod";
import { reviewProvenanceSchema } from "../review-import/review-schema.js";

export const GRADING_STATE_SCHEMA_VERSION = 1;

export interface GradingEditorCursor {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface GradingEditorSelection {
  readonly file: string;
  readonly startLine: number;
  readonly startColumn: number;
  readonly endLine: number;
  readonly endColumn: number;
}

export interface GradingEditorViewState {
  readonly scrollTop: number;
  readonly cursor: GradingEditorCursor;
  readonly selection?: GradingEditorSelection;
}

const gradingStatusSchema = z.enum(["not_started", "in_progress", "complete", "published"]);
const relativeSourceFileSchema = z
  .string()
  .trim()
  .min(1)
  .refine((file) => !path.isAbsolute(file) && !path.win32.isAbsolute(file), {
    error: "Source file must be a relative path."
  });
const editorCursorSchema = z
  .object({
    file: relativeSourceFileSchema,
    line: z.number().int().positive(),
    column: z.number().int().positive()
  })
  .strict();
const editorSelectionSchema = z
  .object({
    file: relativeSourceFileSchema,
    startLine: z.number().int().positive(),
    startColumn: z.number().int().positive(),
    endLine: z.number().int().positive(),
    endColumn: z.number().int().positive()
  })
  .strict()
  .refine(
    (selection) =>
      selection.startLine < selection.endLine ||
      (selection.startLine === selection.endLine && selection.startColumn <= selection.endColumn),
    { error: "Editor selection must be ordered from start to end." }
  );
const gradingEditorViewStateSchema = z
  .object({
    scrollTop: z.number().nonnegative(),
    cursor: editorCursorSchema,
    selection: editorSelectionSchema.optional()
  })
  .strict();
const sourceLocationSchema = z
  .object({
    file: relativeSourceFileSchema,
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive()
  })
  .strict()
  .refine((location) => location.endLine >= location.startLine);
const appliedCommentSchema = z
  .object({
    id: z.string().trim().min(1),
    sourceCommentId: z.string().trim().min(1).optional(),
    importProvenance: reviewProvenanceSchema.optional(),
    tags: z.array(z.string().trim().min(1)).optional(),
    title: z.string().trim().min(1).optional(),
    text: z.string(),
    deduction: z.number(),
    rubricCategoryId: z.string().trim().min(1).optional(),
    sourceLocation: sourceLocationSchema.optional(),
    sourceAnchor: z
      .object({
        status: z.enum(["relocated", "stale"]),
        originalLocation: sourceLocationSchema,
        originalCommitSha: z.string().min(1),
        originalText: z.string().optional()
      })
      .strict()
      .optional()
  })
  .strict()
  .refine((comment) => comment.title?.trim() !== "" || comment.text.trim() !== "", {
    error: "A grading comment requires a title or comment text."
  });
const manualAdjustmentSchema = z
  .object({
    id: z.string().trim().min(1),
    rubricCategoryId: z.string().trim().min(1),
    amount: z.number(),
    note: z.string().optional()
  })
  .strict();

export const gradingStateSchema = z
  .object({
    schemaVersion: z.literal(GRADING_STATE_SCHEMA_VERSION),
    studentId: z.string().trim().min(1),
    submissionCommitSha: z.string().trim().min(1),
    status: gradingStatusSchema,
    updatedSinceGrading: z.boolean().optional(),
    repositoryUpdates: z
      .array(
        z
          .object({
            previousSha: z.string().min(1),
            newSha: z.string().min(1),
            updatedAt: z.iso.datetime()
          })
          .strict()
      )
      .optional(),
    appliedComments: z.array(appliedCommentSchema),
    manualAdjustments: z.array(manualAdjustmentSchema),
    finalScoreOverride: z.literal(0).optional(),
    viewState: gradingEditorViewStateSchema.optional()
  })
  .strict()
  .superRefine((state, context) => {
    if (
      new Set(state.appliedComments.map((comment) => comment.id)).size !==
      state.appliedComments.length
    )
      context.addIssue({ code: "custom", message: "Applied comment IDs must be unique." });
    if (
      new Set(state.manualAdjustments.map((adjustment) => adjustment.id)).size !==
      state.manualAdjustments.length
    )
      context.addIssue({ code: "custom", message: "Manual adjustment IDs must be unique." });
  });

type ParsedGradingState = z.output<typeof gradingStateSchema>;
export type GradingState = Omit<ParsedGradingState, "viewState"> & {
  readonly viewState?: GradingEditorViewState;
};
type ParsedGradingEditorViewState = z.output<typeof gradingEditorViewStateSchema>;

export const canonicalizeGradingEditorViewState = (
  viewState: ParsedGradingEditorViewState
): GradingEditorViewState => ({
  scrollTop: viewState.scrollTop,
  cursor: viewState.cursor,
  ...(viewState.selection === undefined ? {} : { selection: viewState.selection })
});

const canonicalizeGradingState = (state: ParsedGradingState): GradingState => {
  const { viewState, ...stateWithoutViewState } = state;
  return {
    ...stateWithoutViewState,
    ...(viewState === undefined ? {} : { viewState: canonicalizeGradingEditorViewState(viewState) })
  };
};

export type GradingStateResult<T> =
  | { readonly status: "success"; readonly value: T }
  | { readonly status: "failure"; readonly code: string; readonly message: string };

export type LoadGradingStateResult =
  | { readonly status: "missing" }
  | GradingStateResult<GradingState>;

export interface GradingStatePathRequest {
  readonly courseRoot: string;
  readonly termCode: string;
  readonly assignmentSlug: string;
  readonly studentId: string;
}

const isPathSegment = (value: string): boolean =>
  value.trim() !== "" && !value.includes("/") && !value.includes("\\");

export const createGradingStatePath = (
  request: GradingStatePathRequest
): GradingStateResult<string> => {
  if (![request.termCode, request.assignmentSlug, request.studentId].every(isPathSegment))
    return {
      status: "failure",
      code: "invalid_grading_state_path",
      message: "Invalid grading state path segment."
    };
  return {
    status: "success",
    value: courseRuntimePath(
      request.courseRoot,
      path.join(
        ".graider",
        "grading",
        request.termCode,
        request.assignmentSlug,
        "state",
        `${request.studentId}.json`
      )
    )
  };
};

export const createInitialGradingState = (
  studentId: string,
  submissionCommitSha: string
): GradingStateResult<GradingState> => {
  const result = gradingStateSchema.safeParse({
    schemaVersion: GRADING_STATE_SCHEMA_VERSION,
    studentId: studentId.trim(),
    submissionCommitSha: submissionCommitSha.trim(),
    status: "not_started",
    appliedComments: [],
    manualAdjustments: []
  });
  return result.success
    ? { status: "success", value: canonicalizeGradingState(result.data) }
    : {
        status: "failure",
        code: "invalid_grading_state",
        message: result.error.issues[0]?.message ?? "Invalid grading state."
      };
};

export const validateGradingState = (value: unknown): GradingStateResult<GradingState> => {
  const result = gradingStateSchema.safeParse(value);
  return result.success
    ? { status: "success", value: canonicalizeGradingState(result.data) }
    : {
        status: "failure",
        code: "invalid_grading_state",
        message: result.error.issues[0]?.message ?? "Invalid grading state."
      };
};

type GradingStateTraceCaller = "review-import" | "student-snapshot";
// Accept only bounded diagnostic metadata, separately from the state request.
const snapshotTraceSchema = z
  .object({
    purpose: z.enum(["selected-student", "background-summary", "import-refresh", "unspecified"]),
    requestId: z.uuid()
  })
  .strict();
const STATE_TRACE_FINGERPRINT_LENGTH = 16;
const stateTraceFingerprint = (value: string): string =>
  createHash("sha256").update(value).digest("hex").slice(0, STATE_TRACE_FINGERPRINT_LENGTH);
const stateTracePathFingerprint = (value: string): string => {
  let canonical: string;
  try {
    canonical = fs.realpathSync.native(value);
  } catch {
    canonical = path.resolve(value);
  }
  return stateTraceFingerprint(canonical);
};

// Only observe the path already chosen by the load. Never resolve runtime storage
// again: its resolver can seed artifacts. Keep all identifiers hashed and bounded.
const traceGradingStateLoad = (
  request: GradingStatePathRequest,
  caller: GradingStateTraceCaller | undefined,
  statePath: string | null,
  result: LoadGradingStateResult,
  trace: unknown
): LoadGradingStateResult => {
  if (
    caller !== undefined &&
    process.env.NODE_ENV === "development" &&
    process.env.GRAIDER_STATE_TRACE === "1"
  ) {
    try {
      const comments = result.status === "success" ? result.value.appliedComments : [];
      const metadata = snapshotTraceSchema.safeParse(trace);
      console.error(
        `[graider-state-trace] ${JSON.stringify({
          caller,
          ...(caller === "student-snapshot" && metadata.success ? metadata.data : {}),
          termFingerprint: stateTraceFingerprint(request.termCode),
          assignmentFingerprint: stateTraceFingerprint(request.assignmentSlug),
          stateFileFingerprint: statePath === null ? null : stateTracePathFingerprint(statePath),
          courseRootFingerprint: stateTracePathFingerprint(request.courseRoot),
          studentFingerprint: stateTraceFingerprint(request.studentId.trim().toLowerCase()),
          loadedCommentCount: result.status === "failure" ? null : comments.length,
          importedProvenanceCount:
            result.status === "failure"
              ? null
              : comments.filter((comment) => comment.importProvenance !== undefined).length,
          outcome:
            result.status === "success" ? "read" : result.status === "missing" ? "missing" : "error"
        })}`
      );
    } catch {
      // Diagnostics must never change grading results, even if the console fails.
    }
  }
  return result;
};

export const loadGradingState = (
  request: GradingStatePathRequest,
  caller?: GradingStateTraceCaller,
  trace?: unknown
): LoadGradingStateResult => {
  const statePath = createGradingStatePath(request);
  const finish = (result: LoadGradingStateResult): LoadGradingStateResult =>
    traceGradingStateLoad(
      request,
      caller,
      statePath.status === "success" ? statePath.value : null,
      result,
      trace
    );
  if (statePath.status === "failure")
    return finish({ status: "failure", code: statePath.code, message: statePath.message });
  let content: string;
  try {
    content = fs.readFileSync(statePath.value, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return finish({ status: "missing" });
    return finish({
      status: "failure",
      code: "grading_state_read_failed",
      message: "Unable to read grading state."
    });
  }
  try {
    const parsed = JSON.parse(content) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "schemaVersion" in parsed &&
      (parsed as { schemaVersion?: unknown }).schemaVersion !== GRADING_STATE_SCHEMA_VERSION
    )
      return finish({
        status: "failure",
        code: "unsupported_grading_state_schema_version",
        message: "Unsupported grading state schema version."
      });
    return finish(validateGradingState(parsed));
  } catch {
    return finish({
      status: "failure",
      code: "invalid_grading_state_json",
      message: "Grading state JSON is malformed."
    });
  }
};

export const saveGradingState = (
  request: GradingStatePathRequest,
  state: GradingState
): GradingStateResult<undefined> => {
  if (legacyCourseWriteIncompatible(request.courseRoot))
    return {
      status: "failure",
      code: "schema_operation_unavailable",
      message: "Schema 2 grading requires Phase 14 remote persistence."
    };
  const statePath = createGradingStatePath(request);
  if (statePath.status === "failure")
    return { status: "failure", code: statePath.code, message: statePath.message };
  const validated = validateGradingState(state);
  if (validated.status === "failure")
    return { status: "failure", code: validated.code, message: validated.message };
  if (validated.value.studentId !== request.studentId)
    return {
      status: "failure",
      code: "grading_state_student_mismatch",
      message: "State student ID does not match its path."
    };
  const temporaryPath = `${statePath.value}.${randomUUID()}.tmp`;
  let ownsTemporaryFile = false;
  try {
    fs.mkdirSync(path.dirname(statePath.value), { recursive: true });
    // Another process may save this student while a write is interrupted. Never
    // share a staging inode that it could rename into the canonical record.
    const descriptor = fs.openSync(temporaryPath, "wx");
    ownsTemporaryFile = true;
    try {
      fs.writeFileSync(descriptor, `${JSON.stringify(validated.value, undefined, 2)}\n`, "utf8");
    } finally {
      fs.closeSync(descriptor);
    }
    fs.renameSync(temporaryPath, statePath.value);
    return { status: "success", value: undefined };
  } catch {
    return {
      status: "failure",
      code: "grading_state_write_failed",
      message: "Unable to save grading state."
    };
  } finally {
    if (ownsTemporaryFile) {
      try {
        fs.rmSync(temporaryPath, { force: true });
      } catch {
        // An abandoned private staging file is never authoritative. Cleanup
        // failure must not change the result of the canonical rename.
      }
    }
  }
};
