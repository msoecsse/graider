import { createHash, randomUUID } from "node:crypto";
import type {
  GradingStudentSnapshotRequest,
  GradingStudentSnapshotResult
} from "./gradingStudentSnapshotService.js";

export type GradingSnapshotPurpose = "selected-student" | "background-summary" | "import-refresh";

export interface GradingSnapshotTrace {
  readonly purpose: GradingSnapshotPurpose | "unspecified";
  readonly requestId: string;
}

const FINGERPRINT_LENGTH = 16;
const fingerprint = (value: string): string =>
  createHash("sha256").update(value).digest("hex").slice(0, FINGERPRINT_LENGTH);

const validatedPurpose = (value: unknown): GradingSnapshotPurpose | undefined =>
  value === "selected-student" || value === "background-summary" || value === "import-refresh"
    ? value
    : undefined;

export const splitGradingSnapshotDiagnostic = (
  value: unknown
): { readonly request: unknown; readonly snapshotPurpose: GradingSnapshotPurpose | undefined } => {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return { request: value, snapshotPurpose: undefined };
  const { snapshotPurpose, ...request } = value as Record<string, unknown>;
  return { request, snapshotPurpose: validatedPurpose(snapshotPurpose) };
};

// Renderer metadata is diagnostic only. Never copy arbitrary fields or use it
// for authorization, repository selection, or the backend's business request.
export const traceGradingSnapshot = async (
  request: GradingStudentSnapshotRequest,
  load: (trace?: GradingSnapshotTrace) => Promise<GradingStudentSnapshotResult>
): Promise<GradingStudentSnapshotResult> => {
  if (process.env.NODE_ENV !== "development" || process.env.GRAIDER_STATE_TRACE !== "1")
    return load();
  const trace: GradingSnapshotTrace = {
    purpose: validatedPurpose(request.snapshotPurpose) ?? "unspecified",
    requestId: randomUUID()
  };
  const identifiers = {
    ...trace,
    studentFingerprint: fingerprint(request.studentId.trim().toLowerCase()),
    termFingerprint: fingerprint(request.termCode),
    assignmentFingerprint: fingerprint(request.assignmentSlug)
  };
  const log = (details: Readonly<Record<string, string | number>>): void => {
    try {
      console.error(`[graider-snapshot-trace] ${JSON.stringify({ ...identifiers, ...details })}`);
    } catch {
      // A failed terminal must not change the result or rejection.
    }
  };
  log({ event: "request" });
  try {
    const result = await load(trace);
    log({
      event: "result",
      status: result.status,
      ...("studentId" in result
        ? { resultStudentFingerprint: fingerprint(result.studentId.trim().toLowerCase()) }
        : {}),
      ...(result.status === "success"
        ? { appliedCommentsCount: result.appliedComments.length }
        : {})
    });
    return result;
  } catch (error) {
    log({ event: "failure", status: "exception" });
    throw error;
  }
};
