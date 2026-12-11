import fs from "node:fs";
import path from "node:path";
import { loadManifest } from "../manifest/manifest-loader.js";
import { PLAN_OPERATION_TYPES } from "../planning/operation-models.js";
import { DiagnosticCode } from "../diagnostics/error-catalog.js";
import { redactString } from "../diagnostics/redaction.js";
import type { Diagnostic } from "../diagnostics/diagnostic.js";
import type {
  AssignmentDetailApplyState,
  AssignmentDetailApplyStateSummary
} from "./assignment-detail-models.js";

const SINGLE_FILE_LINK_COUNT = 1;
const APPLY_DIAGNOSTIC_OPERATIONS = new Set<string>([
  ...PLAN_OPERATION_TYPES,
  "verify_repository_baseline"
]);

/** Read existing runtime evidence without creating, importing or changing any files. */
export const readAssignmentRuntimeManifest = (
  root: string,
  manifestPath: string
): ReturnType<typeof loadManifest> | null => {
  const relative = path.relative(root, manifestPath);
  const parts = relative.split(path.sep);
  if (path.isAbsolute(relative) || parts.some((part) => !part || part === "." || part === ".."))
    return null;
  let current = root;
  try {
    for (const part of ["", ...parts]) {
      current = path.join(current, part);
      const stat = fs.lstatSync(current);
      if (
        stat.isSymbolicLink() ||
        (current === manifestPath
          ? !stat.isFile() || stat.nlink !== SINGLE_FILE_LINK_COUNT
          : !stat.isDirectory())
      )
        return null;
    }
    return loadManifest(manifestPath);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { status: "missing", warnings: [], errors: [] }
      : null;
  }
};

const SAFE_CODES = new Set<string>(Object.values(DiagnosticCode));
const MIN_HTTP_STATUS = 100;
const MAX_HTTP_STATUS = 599;
const safeIdentifier = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(value) &&
  redactString(value) === value;

const savedApplyDiagnostic = (diagnostic: Diagnostic): Diagnostic => {
  const source = diagnostic.context ?? {};
  const operationType = String(source.operationType);
  const code = SAFE_CODES.has(diagnostic.code) ? diagnostic.code : DiagnosticCode.GithubApiError;
  const statusCode = source.statusCode;
  const authorizationFailure =
    code === DiagnosticCode.GithubAuthFailed ||
    code === DiagnosticCode.GithubAuthMissing ||
    code === DiagnosticCode.GithubPermissionDenied ||
    code === DiagnosticCode.WorkflowDeploymentForbidden;
  const remediation = authorizationFailure
    ? "Review the GitHub account and organization permissions in Faculty settings; update GitHub authorization if needed. Then use Preview Apply or Finish Apply to review current readiness before confirming changes."
    : operationType === "verify_repository_baseline"
      ? "Review the affected repository and template history and access. Use Preview Apply or Finish Apply to review current readiness before confirming recovery; do not replace saved baseline anchors manually."
      : "Review the affected repository access and workflow configuration. Use Preview Apply or Finish Apply to review current readiness before confirming changes.";
  return {
    code,
    severity: "error",
    message: `Last recorded failed operation: ${operationType}.`,
    context: {
      operationType,
      ...Object.fromEntries(
        ["repositoryName", "student_id", "github_username", "section"]
          .filter((key) => safeIdentifier(source[key]))
          .map((key) => [key, source[key]])
      ),
      ...(typeof statusCode === "number" &&
      Number.isInteger(statusCode) &&
      statusCode >= MIN_HTTP_STATUS &&
      statusCode <= MAX_HTTP_STATUS
        ? { statusCode }
        : {}),
      remediation
    }
  };
};

export const readAssignmentApplySummary = (
  root: string,
  manifestPath: string
): AssignmentDetailApplyStateSummary => {
  const loaded = readAssignmentRuntimeManifest(root, manifestPath);
  if (loaded?.status === "missing") return { status: "not_applied" };
  if (loaded?.status !== "loaded") return { status: "unknown" };
  const diagnostics: Diagnostic[] = [
    ...loaded.manifest.warnings,
    ...loaded.manifest.errors,
    ...loaded.manifest.repositories.flatMap((record) =>
      [...record.warnings, ...record.errors].map((diagnostic) => ({
        ...diagnostic,
        context: {
          ...diagnostic.context,
          repositoryName: record.repository.name,
          student_id: record.studentId,
          github_username: record.githubUsername,
          section: record.section
        }
      }))
    ),
    ...(loaded.manifest.targets?.flatMap((target) =>
      target.diagnostics.map((diagnostic) => ({
        ...diagnostic,
        context: {
          ...diagnostic.context,
          repositoryName: target.repositoryName,
          ...(target.studentIds.length === 1 ? { student_id: target.studentIds[0] } : {}),
          ...(target.githubUsernames.length === 1
            ? { github_username: target.githubUsernames[0] }
            : {})
        }
      }))
    ) ?? [])
  ];
  const savedDiagnostics = [
    ...new Map(
      diagnostics
        .filter(
          (diagnostic) =>
            diagnostic.severity === "error" &&
            typeof diagnostic.context?.operationType === "string" &&
            APPLY_DIAGNOSTIC_OPERATIONS.has(diagnostic.context.operationType)
        )
        .map(savedApplyDiagnostic)
        .map((diagnostic) => [JSON.stringify(diagnostic), diagnostic])
    ).values()
  ];
  return savedDiagnostics.length > 0
    ? { status: "partially_applied", savedDiagnostics }
    : { status: "applied" };
};

export const readAssignmentApplyState = (
  root: string,
  manifestPath: string
): AssignmentDetailApplyState => readAssignmentApplySummary(root, manifestPath).status;
