import { measureApplyPhase, type ApplyPhase } from "../github/apply-performance.js";
import { reconcileRepositoryCreation } from "../github/reconcile-repository-creation.js";
import type { LoadedGraiderConfig } from "../config/config-models.js";
import { getEffectiveAssignmentGrading } from "../config/effective-grading.js";
import { parseTemplateRepository } from "../config/github-config-validation.js";
import type { Clock } from "../core/clock.js";
import {
  DiagnosticCode,
  createConfigDiagnostic,
  createWarningDiagnostic
} from "../diagnostics/error-catalog.js";
import type { Diagnostic } from "../diagnostics/diagnostic.js";
import type { GitHubClient } from "../github/github-client.js";
import { GitHubClientError, createGitHubDiagnostic } from "../github/github-errors.js";
import type {
  GitHubPermission,
  GitHubRepository,
  GitHubWorkflow
} from "../github/github-models.js";
import { type RetryOptions, withGitHubRetry } from "../github/github-retry.js";
import type { Manifest, ManifestRepositoryRecord } from "../manifest/manifest-models.js";
import { writeManifest } from "../manifest/manifest-renderer.js";
import {
  createEmptyManifest,
  updateActionsState,
  updatePermissionState,
  updateRepositoryIdentity,
  upsertRepositoryRecord
} from "../manifest/manifest-updater.js";
import type { PlanOperation } from "../planning/operation-models.js";
import type { Plan } from "../planning/plan-models.js";
import type { ApplyRepositoryTarget } from "../planning/repository-targets.js";
import type { RosterStudent } from "../roster/roster-models.js";
import { getWorkflowDispatchIdentifier } from "../workflows/workflow-paths.js";
import {
  WorkflowDeploymentPermissionError,
  ensureManagedGradingWorkflow,
  isManagedGradingWorkflowEligible
} from "../workflows/managed-workflow-deployment.js";
import { GRAIDER_MANAGED_WORKFLOW_PATH } from "../workflows/managed-workflow-policy.js";
import {
  reportApplyRepositoryProgress,
  type ApplyRepositoryProgressObserver
} from "./apply-progress.js";
import { recoverRepositoryBaseline } from "./recover-repository-baseline.js";

const EMPTY_COUNT = 0;
const PRIVATE_REPOSITORY = true;
const DEFAULT_ACTIONS_ENABLED = true;
const STUDENT_PERMISSION: Exclude<GitHubPermission, "none"> = "admin";
const FACULTY_PERMISSION: Exclude<GitHubPermission, "none"> = "admin";
const CREATE_REPOSITORY_PLAN_TYPE = "create_repository";
const CREATE_REPOSITORY_FROM_TEMPLATE_PLAN_TYPE = "create_repository_from_template";
const FIRST_REPOSITORY_POSITION = 1;
export const FRESH_REPOSITORY_ACTIONS_MAX_ATTEMPTS = 4;
const FRESH_REPOSITORY_READ_BACKOFF_MS = 1_000;
const HTTP_NOT_FOUND = 404;
const WORKFLOW_ENDPOINT = "/repos/{owner}/{repo}/actions/workflows/{workflow_id}";

class WorkflowNotIndexedError extends GitHubClientError {
  constructor() {
    super("api_error", "The grading workflow is not yet visible to GitHub Actions.", {
      statusCode: HTTP_NOT_FOUND
    });
  }
}

const isRepositoryCreationOperation = (operation: PlanOperation): boolean =>
  operation.type === CREATE_REPOSITORY_PLAN_TYPE ||
  operation.type === CREATE_REPOSITORY_FROM_TEMPLATE_PLAN_TYPE;

const isRepositoryUpdateOperation = (operation: PlanOperation): boolean =>
  operation.type === "add_student_collaborator" ||
  operation.type === "add_faculty_team_permission" ||
  operation.type === "enable_actions" ||
  operation.type === "ensure_managed_grading_workflow";

const hasConfiguredTemplate = (config: LoadedGraiderConfig): boolean =>
  config.assignment.template !== undefined;

const PERMISSION_RANK = {
  none: 0,
  pull: 1,
  triage: 2,
  push: 3,
  maintain: 4,
  admin: 5
} as const satisfies Record<GitHubPermission, number>;

export interface ApplyExecutionInput {
  config: LoadedGraiderConfig;
  plan: Plan;
  targets?: readonly ApplyRepositoryTarget[];
  manifest?: Manifest;
  manifestPath: string;
  students: RosterStudent[];
  githubClient: GitHubClient;
  clock: Clock;
  retryOptions?: Partial<RetryOptions>;
  onRepositoryProgress?: ApplyRepositoryProgressObserver;
}

// Observations are private to one execution. No cached authorization or failed requests.
interface ApplyExecutionContext extends ApplyExecutionInput {
  readonly createdRepositories: Map<string, GitHubRepository>;
  readonly verifiedWorkflows: Map<string, GitHubWorkflow | null>;
  readonly deployedWorkflowRepositories: Set<string>;
}

const getVerificationWorkflow = async (
  input: ApplyExecutionContext,
  operation: PlanOperation,
  workflowIdentifier: string
): Promise<GitHubWorkflow | null> => {
  const repositoryName = operation.repository_name ?? "";
  const key = JSON.stringify([
    input.config.course.github.organization,
    repositoryName,
    workflowIdentifier
  ]);
  if (input.verifiedWorkflows.has(key)) return input.verifiedWorkflows.get(key) ?? null;
  const recentlyWritten =
    input.createdRepositories.has(repositoryName) ||
    input.deployedWorkflowRepositories.has(repositoryName);
  let workflow: GitHubWorkflow | null;
  try {
    workflow = await withGitHubRetry(
      async () => {
        const observation = await input.githubClient.getWorkflow(
          input.config.course.github.organization,
          repositoryName,
          workflowIdentifier
        );
        if (observation === null && recentlyWritten) throw new WorkflowNotIndexedError();
        return observation;
      },
      {
        ...input.retryOptions,
        ...(recentlyWritten
          ? {
              maxAttempts: FRESH_REPOSITORY_ACTIONS_MAX_ATTEMPTS,
              initialBackoffMs: FRESH_REPOSITORY_READ_BACKOFF_MS
            }
          : {})
      }
    );
  } catch (error: unknown) {
    if (!(error instanceof WorkflowNotIndexedError)) throw error;
    workflow = null;
  }
  input.verifiedWorkflows.set(key, workflow);
  return workflow;
};

const operationPhase = (operation: PlanOperation): ApplyPhase => {
  if (isRepositoryCreationOperation(operation)) return "repositoryCreation";
  if (
    operation.type === "add_student_collaborator" ||
    operation.type === "add_faculty_team_permission"
  )
    return "permissions";
  if (operation.type === "enable_actions") return "actionsConfiguration";
  if (operation.type === "ensure_managed_grading_workflow") return "workflowDeployment";
  return "verification";
};

export interface ApplySummary {
  created: number;
  existing: number;
  verified: number;
  noop: number;
  skipped: number;
  blocked: number;
  failed: number;
  warnings: number;
  errors: number;
}

export type ApplyRepositoryOutcomeStatus = "created" | "updated" | "skipped" | "failed" | "blocked";

export interface ApplyRepositoryOutcome {
  studentId: string;
  githubUsername: string;
  section: string;
  repository: string;
  status: ApplyRepositoryOutcomeStatus;
  reason: string;
  diagnostics: readonly Diagnostic[];
}

export interface ApplyExecutionResult {
  manifest: Manifest;
  summary: ApplySummary;
  repositories: readonly ApplyRepositoryOutcome[];
  warnings: Diagnostic[];
  errors: Diagnostic[];
}

interface ApplyState {
  manifest: Manifest;
  summary: ApplySummary;
  warnings: Diagnostic[];
  errors: Diagnostic[];
}

interface ApplyRepositoryOutcomeState {
  readonly created: boolean;
  readonly updated: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly planReason?: string;
}

const hasErrorDiagnostic = (diagnostics: readonly Diagnostic[]): boolean =>
  diagnostics.some((diagnostic) => diagnostic.severity === "error");

const getRepositoryOutcomeReason = (
  status: ApplyRepositoryOutcomeStatus,
  diagnostics: readonly Diagnostic[],
  planReason: string | undefined
): string => {
  if (status === "created") {
    return diagnostics.length > EMPTY_COUNT
      ? "repository_created_with_issues"
      : "repository_created";
  }
  if (status === "updated") {
    return diagnostics.length > EMPTY_COUNT
      ? "repository_updated_with_issues"
      : "repository_updated";
  }
  if (status === "failed") return "repository_apply_failed";

  return (
    planReason ?? (status === "blocked" ? "repository_apply_blocked" : "repository_apply_skipped")
  );
};

const createEmptySummary = (): ApplySummary => ({
  created: EMPTY_COUNT,
  existing: EMPTY_COUNT,
  verified: EMPTY_COUNT,
  noop: EMPTY_COUNT,
  skipped: EMPTY_COUNT,
  blocked: EMPTY_COUNT,
  failed: EMPTY_COUNT,
  warnings: EMPTY_COUNT,
  errors: EMPTY_COUNT
});

const createOperationContext = (
  operation: PlanOperation,
  extraContext: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> => ({
  operationType: operation.type,
  ...(operation.repository_name === undefined ? {} : { repositoryName: operation.repository_name }),
  ...(operation.student_id === undefined ? {} : { student_id: operation.student_id }),
  ...(operation.github_username === undefined
    ? {}
    : { github_username: operation.github_username }),
  ...(operation.section === undefined ? {} : { section: operation.section }),
  ...extraContext
});

const attachOperationContext = (
  diagnostic: Diagnostic,
  operation: PlanOperation,
  extraContext: Readonly<Record<string, unknown>> = {}
): Diagnostic => ({
  ...diagnostic,
  context: {
    ...diagnostic.context,
    ...createOperationContext(operation, extraContext)
  }
});

const normalizeGitHubError = (
  error: unknown,
  operation: PlanOperation,
  extraContext: Readonly<Record<string, unknown>> = {}
): Diagnostic =>
  attachOperationContext(
    error instanceof GitHubClientError
      ? createGitHubDiagnostic(error)
      : createConfigDiagnostic(
          DiagnosticCode.GithubApiError,
          "Unexpected GitHub client failure during apply."
        ),
    operation,
    {
      ...extraContext,
      ...(error instanceof GitHubClientError && error.endpoint !== undefined
        ? { endpoint: error.endpoint, requestMethod: error.requestMethod }
        : {})
    }
  );

const runGitHubOperation = async <T>(
  input: ApplyExecutionContext,
  operation: () => Promise<T>
): Promise<T> => withGitHubRetry(operation, input.retryOptions);

const runFreshRepositoryActionsRead = async <T>(
  input: ApplyExecutionContext,
  operation: PlanOperation,
  read: () => Promise<T>
): Promise<T> =>
  withGitHubRetry(read, {
    ...input.retryOptions,
    ...(input.createdRepositories.has(operation.repository_name ?? "")
      ? {
          maxAttempts: FRESH_REPOSITORY_ACTIONS_MAX_ATTEMPTS,
          initialBackoffMs: FRESH_REPOSITORY_READ_BACKOFF_MS
        }
      : {})
  });

const createWorkflowMissingDiagnostic = (
  operation: PlanOperation,
  workflowPath: string
): Diagnostic =>
  attachOperationContext(
    createConfigDiagnostic(
      DiagnosticCode.GradingWorkflowMissing,
      `Grading workflow was not found for ${operation.repository_name ?? "repository"}.`
    ),
    operation,
    {
      workflowPath,
      endpoint: WORKFLOW_ENDPOINT,
      requestMethod: "GET",
      remediation:
        "Check the workflow file and Actions access, then rerun Apply to verify. Repository creation is retained."
    }
  );

const createWorkflowDispatchDiagnostic = (
  operation: PlanOperation,
  workflowPath: string
): Diagnostic =>
  attachOperationContext(
    createConfigDiagnostic(
      DiagnosticCode.WorkflowDispatchUnsupported,
      `Workflow dispatch is not supported for ${operation.repository_name ?? "repository"}.`
    ),
    operation,
    {
      workflowPath,
      endpoint: WORKFLOW_ENDPOINT,
      requestMethod: "GET",
      remediation: "Check that the active workflow includes workflow_dispatch, then rerun Apply."
    }
  );

const createWorkflowDeploymentConflictDiagnostic = (
  operation: PlanOperation,
  unsupportedVersion: boolean
): Diagnostic =>
  attachOperationContext(
    createConfigDiagnostic(
      unsupportedVersion
        ? DiagnosticCode.WorkflowDeploymentVersionUnsupported
        : DiagnosticCode.WorkflowDeploymentConflict,
      unsupportedVersion
        ? `Repository ${operation.repository_name ?? "repository"} contains a Graider workflow with an unsupported ownership version; it was preserved.`
        : `Repository ${operation.repository_name ?? "repository"} contains an existing ${GRAIDER_MANAGED_WORKFLOW_PATH} that is not managed by Graider; it was preserved.`
    ),
    operation,
    { workflowPath: GRAIDER_MANAGED_WORKFLOW_PATH }
  );

const createWorkflowDeploymentForbiddenDiagnostic = (operation: PlanOperation): Diagnostic =>
  attachOperationContext(
    createConfigDiagnostic(
      DiagnosticCode.WorkflowDeploymentForbidden,
      `Graider could not create or update ${GRAIDER_MANAGED_WORKFLOW_PATH} in ${operation.repository_name ?? "the student repository"}. The credential needs authorization to modify workflow files.`
    ),
    operation,
    {
      workflowPath: GRAIDER_MANAGED_WORKFLOW_PATH,
      remediation:
        "Authorize the credential for repository Contents and workflow-file writes, including any required organization approval, then rerun Apply. Repository creation is retained."
    }
  );

const operationTargetKey = (operation: PlanOperation): string =>
  operation.target_id ?? `${operation.section ?? ""}:${operation.student_id ?? ""}`;

const getEffectiveWorkflowPath = (config: LoadedGraiderConfig): string | undefined => {
  const grading = getEffectiveAssignmentGrading(config);

  return isManagedGradingWorkflowEligible(grading)
    ? GRAIDER_MANAGED_WORKFLOW_PATH
    : grading.workflow;
};

const createPermissionWarning = (
  operation: PlanOperation,
  currentPermission: GitHubPermission,
  expectedPermission: Exclude<GitHubPermission, "none">
): Diagnostic =>
  attachOperationContext(
    createWarningDiagnostic(
      DiagnosticCode.PermissionNotDowngraded,
      `Existing permission ${currentPermission} is higher than requested ${expectedPermission}; leaving it unchanged.`,
      { currentPermission, expectedPermission }
    ),
    operation
  );

const findTarget = (
  input: ApplyExecutionContext,
  operation: PlanOperation
): ApplyRepositoryTarget | undefined =>
  (input.targets ?? input.plan.targets).find((target) => target.targetId === operation.target_id);

const findStudent = (
  input: ApplyExecutionContext,
  students: readonly RosterStudent[],
  operation: PlanOperation
): RosterStudent | undefined =>
  students.find(
    (student) =>
      student.studentId === (findTarget(input, operation)?.primaryStudentId ?? operation.student_id)
  );

const findManifestRecord = (
  input: ApplyExecutionContext,
  manifest: Manifest,
  operation: PlanOperation
): ManifestRepositoryRecord | undefined =>
  manifest.repositories.find(
    (record) =>
      record.studentId === (findTarget(input, operation)?.primaryStudentId ?? operation.student_id)
  );

const createManifestRecord = (
  config: LoadedGraiderConfig,
  student: RosterStudent,
  repository: GitHubRepository,
  observedAt: string,
  createdFromTemplate: boolean,
  templateCommitSha?: string,
  studentDefaultBranchCommitSha?: string
): ManifestRepositoryRecord => ({
  studentId: student.studentId,
  githubUsername: student.githubUsername,
  section: student.section,
  rosterStatus: student.status,
  repository: {
    owner: repository.owner,
    name: repository.name,
    fullName: repository.fullName,
    id: repository.id,
    htmlUrl: repository.htmlUrl,
    createdFromTemplate,
    ...(createdFromTemplate && config.assignment.template !== undefined
      ? { templateRepository: config.assignment.template.repository }
      : {}),
    ...(templateCommitSha === undefined ? {} : { templateCommitSha }),
    ...(studentDefaultBranchCommitSha === undefined ? {} : { studentDefaultBranchCommitSha }),
    ...(createdFromTemplate
      ? {
          templateSyncBaselineStatus:
            templateCommitSha === undefined || studentDefaultBranchCommitSha === undefined
              ? ("baseline_required" as const)
              : ("initialized" as const)
        }
      : {}),
    createdAt: observedAt,
    lastObservedAt: observedAt
  },
  permissions: {},
  actions: {
    enabled: false
  },
  lifecycle: {
    repositoryArchived: false,
    studentAccessRemoved: false,
    status: "created",
    lastChangedAt: observedAt
  },
  warnings: [],
  errors: []
});

const createInitialManifest = async (
  config: LoadedGraiderConfig,
  plan: Plan,
  githubClient: GitHubClient
): Promise<Manifest> => {
  if (!hasConfiguredTemplate(config)) {
    return createEmptyManifest({
      assignment: {
        termCode: config.summary.termCode,
        courseCode: config.course.course.code,
        assignmentSlug: config.summary.assignmentSlug,
        assignmentTitle: config.assignment.assignment.title
      },
      source: {
        sourceFiles: plan.source.source_files,
        inputFingerprint: plan.source.input_fingerprint
      }
    });
  }

  const template = config.assignment.template;
  if (template === undefined)
    return createEmptyManifest({
      assignment: {
        termCode: config.summary.termCode,
        courseCode: config.course.course.code,
        assignmentSlug: config.summary.assignmentSlug,
        assignmentTitle: config.assignment.assignment.title
      },
      source: {
        sourceFiles: plan.source.source_files,
        inputFingerprint: plan.source.input_fingerprint
      }
    });

  const parsedTemplate = parseTemplateRepository(
    config.course.github.organization,
    template.repository
  );
  const templateRepository =
    parsedTemplate.status === "success"
      ? await githubClient
          .getTemplateRepository(parsedTemplate.repository.owner, parsedTemplate.repository.repo)
          .catch(() => null)
      : null;

  return createEmptyManifest({
    assignment: {
      termCode: config.summary.termCode,
      courseCode: config.course.course.code,
      assignmentSlug: config.summary.assignmentSlug,
      assignmentTitle: config.assignment.assignment.title
    },
    source: {
      sourceFiles: plan.source.source_files,
      inputFingerprint: plan.source.input_fingerprint
    },
    template: {
      repository: template.repository,
      branch: template.branch,
      ...(templateRepository?.latestCommitSha === undefined
        ? {}
        : { commitSha: templateRepository.latestCommitSha })
    }
  });
};

const persistManifest = (state: ApplyState, manifestPath: string): ApplyState => {
  const writeResult = writeManifest(manifestPath, state.manifest);

  if (writeResult.status === "failure" && writeResult.diagnostic !== undefined) {
    return recordError(state, writeResult.diagnostic);
  }

  return state;
};

const recordWarning = (state: ApplyState, diagnostic: Diagnostic): ApplyState => ({
  ...state,
  warnings: [...state.warnings, diagnostic],
  summary: {
    ...state.summary,
    warnings: state.summary.warnings + 1
  }
});

const recordError = (state: ApplyState, diagnostic: Diagnostic): ApplyState => ({
  ...state,
  errors: [...state.errors, diagnostic],
  summary: {
    ...state.summary,
    failed: state.summary.failed + 1,
    errors: state.summary.errors + 1
  }
});

/** Replace diagnostics only for the operation just attempted; retain unrelated evidence. */
const checkpointOperationDiagnostics = (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  warningsBefore: number,
  errorsBefore: number
): ApplyState => {
  const matchesOperation = (diagnostic: Diagnostic): boolean =>
    diagnostic.context?.repositoryName === operation.repository_name &&
    (diagnostic.context?.operationType === operation.type ||
      (isRepositoryCreationOperation(operation) &&
        diagnostic.context?.operationType === "verify_repository_baseline"));
  const warnings = state.warnings.slice(warningsBefore);
  const errors = state.errors.slice(errorsBefore);
  // A failed checkpoint must block later writes rather than trigger another checkpoint.
  if (errors.some((diagnostic) => diagnostic.code === DiagnosticCode.ManifestWriteFailed))
    return state;
  const record = findManifestRecord(input, state.manifest, operation);
  if (
    warnings.length === EMPTY_COUNT &&
    errors.length === EMPTY_COUNT &&
    ![
      ...state.manifest.warnings,
      ...state.manifest.errors,
      ...(record?.warnings ?? []),
      ...(record?.errors ?? [])
    ].some(matchesOperation)
  )
    return state;

  const manifest = {
    ...state.manifest,
    warnings: [
      ...state.manifest.warnings.filter((diagnostic) => !matchesOperation(diagnostic)),
      ...warnings
    ],
    errors: [
      ...state.manifest.errors.filter((diagnostic) => !matchesOperation(diagnostic)),
      ...errors
    ]
  };
  return persistManifest(
    {
      ...state,
      manifest:
        record === undefined
          ? manifest
          : upsertRepositoryRecord(manifest, {
              ...record,
              warnings: [
                ...record.warnings.filter((diagnostic) => !matchesOperation(diagnostic)),
                ...warnings
              ],
              errors: [
                ...record.errors.filter((diagnostic) => !matchesOperation(diagnostic)),
                ...errors
              ]
            })
    },
    input.manifestPath
  );
};

const incrementSummary = (state: ApplyState, key: keyof ApplySummary): ApplyState => ({
  ...state,
  summary: {
    ...state.summary,
    [key]: state.summary[key] + 1
  }
});

const hasAtLeastPermission = (
  currentPermission: GitHubPermission,
  expectedPermission: Exclude<GitHubPermission, "none">
): boolean => PERMISSION_RANK[currentPermission] >= PERMISSION_RANK[expectedPermission];

const hasHigherPermission = (
  currentPermission: GitHubPermission,
  expectedPermission: Exclude<GitHubPermission, "none">
): boolean => PERMISSION_RANK[currentPermission] > PERMISSION_RANK[expectedPermission];

const executeCreateRepository = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  observedAt: string
): Promise<ApplyState> => {
  const student = findStudent(input, input.students, operation);

  if (student === undefined || operation.repository_name === undefined) {
    return state;
  }

  const repositoryName = operation.repository_name;
  const createdFromTemplate = operation.type === CREATE_REPOSITORY_FROM_TEMPLATE_PLAN_TYPE;
  let nextState = state;

  try {
    if (createdFromTemplate) {
      const template = input.config.assignment.template;
      if (template === undefined) {
        return recordError(
          state,
          createConfigDiagnostic(
            DiagnosticCode.InvalidTemplateRepository,
            "Template-backed repository creation requires assignment template configuration."
          )
        );
      }
      const parsedTemplate = parseTemplateRepository(
        input.config.course.github.organization,
        template.repository
      );

      if (parsedTemplate.status === "failure") {
        return recordError(state, parsedTemplate.diagnostic);
      }

      const repository = await runGitHubOperation(input, () =>
        reconcileRepositoryCreation(
          input.githubClient,
          input.config.course.github.organization,
          repositoryName,
          () =>
            input.githubClient.createRepositoryFromTemplate({
              templateOwner: parsedTemplate.repository.owner,
              templateRepo: parsedTemplate.repository.repo,
              owner: input.config.course.github.organization,
              name: repositoryName,
              private: PRIVATE_REPOSITORY
            })
        )
      );

      input.createdRepositories.set(repositoryName, repository);
      const templateCommitSha = state.manifest.template?.commitSha;
      nextState = persistManifest(
        incrementSummary(
          {
            ...state,
            manifest: upsertRepositoryRecord(
              state.manifest,
              createManifestRecord(
                input.config,
                student,
                repository,
                observedAt,
                true,
                templateCommitSha
              )
            )
          },
          "created"
        ),
        input.manifestPath
      );
      if (nextState.errors.length > state.errors.length) {
        return nextState;
      }

      const studentDefaultBranchCommitSha = await runGitHubOperation(input, () =>
        input.githubClient.getDefaultBranchCommitSha(repository.owner, repository.name)
      );

      return studentDefaultBranchCommitSha === undefined
        ? nextState
        : persistManifest(
            {
              ...nextState,
              manifest: updateRepositoryIdentity(nextState.manifest, {
                studentId: student.studentId,
                repository: {
                  ...(templateCommitSha === undefined ? {} : { templateCommitSha }),
                  studentDefaultBranchCommitSha,
                  templateSyncBaselineStatus: "initialized"
                }
              })
            },
            input.manifestPath
          );
    } else {
      const repository = await runGitHubOperation(input, () =>
        reconcileRepositoryCreation(
          input.githubClient,
          input.config.course.github.organization,
          repositoryName,
          () =>
            input.githubClient.createRepository({
              owner: input.config.course.github.organization,
              name: repositoryName,
              private: PRIVATE_REPOSITORY
            })
        )
      );

      input.createdRepositories.set(repositoryName, repository);
      return persistManifest(
        incrementSummary(
          {
            ...state,
            manifest: upsertRepositoryRecord(
              state.manifest,
              createManifestRecord(input.config, student, repository, observedAt, false)
            )
          },
          "created"
        ),
        input.manifestPath
      );
    }
  } catch (error: unknown) {
    return recordError(
      nextState,
      normalizeGitHubError(
        error,
        operation,
        input.createdRepositories.has(repositoryName)
          ? {
              operationType: "verify_repository_baseline",
              endpoint: "/repos/{owner}/{repo}/commits",
              requestMethod: "GET",
              remediation:
                "Repository creation is retained. Rerun Apply to reconcile the template baseline."
            }
          : {}
      )
    );
  }
};

/** Retry explicit creation-baseline failures; legacy template-sync repair keeps its own path. */
const executeTrackedRepositoryBaseline = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation
): Promise<ApplyState> => {
  const record = findManifestRecord(input, state.manifest, operation);
  const matchesBaseline = (diagnostic: Diagnostic): boolean =>
    diagnostic.context?.operationType === "verify_repository_baseline" &&
    diagnostic.context.repositoryName === operation.repository_name;
  const hasBaselineError = [...state.manifest.errors, ...(record?.errors ?? [])].some(
    matchesBaseline
  );
  if (record === undefined || !record.repository.createdFromTemplate || !hasBaselineError)
    return state;
  const errorsBefore = state.errors.length;
  let nextState: ApplyState;
  try {
    // Never replace an existing anchor with a different commit.
    if (
      record.repository.owner.toLowerCase() !==
        input.config.course.github.organization.toLowerCase() ||
      record.repository.name !== operation.repository_name
    )
      throw new GitHubClientError(
        "api_error",
        "The original repository baseline requires manual verification."
      );
    const anchors = await recoverRepositoryBaseline(input.githubClient, record.repository);
    if (
      record.repository.studentDefaultBranchCommitSha !== undefined &&
      record.repository.studentDefaultBranchCommitSha !== anchors.studentDefaultBranchCommitSha
    )
      throw new GitHubClientError(
        "api_error",
        "The recorded student baseline does not match the verified original template commit."
      );
    nextState = persistManifest(
      {
        ...state,
        manifest: updateRepositoryIdentity(state.manifest, {
          studentId: record.studentId,
          repository: anchors
        })
      },
      input.manifestPath
    );
    // Clear stale evidence only after the verified anchors are durable.
    if (nextState.errors.length > errorsBefore) return nextState;
  } catch (error: unknown) {
    nextState = recordError(
      state,
      normalizeGitHubError(error, operation, {
        operationType: "verify_repository_baseline",
        remediation:
          "The baseline remains required. Verify the original template and repository history, then rerun Apply."
      })
    );
  }
  const errors = nextState.errors.slice(errorsBefore);
  // Persist this attempt's failure instead of presenting an older failure as current.
  const reconcileErrors = (diagnostics: readonly Diagnostic[]): Diagnostic[] => [
    ...diagnostics.filter((diagnostic) => !matchesBaseline(diagnostic)),
    ...errors
  ];
  const updatedRecord = findManifestRecord(input, nextState.manifest, operation);
  if (updatedRecord === undefined) return nextState;
  return persistManifest(
    {
      ...nextState,
      manifest: upsertRepositoryRecord(
        {
          ...nextState.manifest,
          errors: reconcileErrors(nextState.manifest.errors)
        },
        {
          ...updatedRecord,
          errors: reconcileErrors(updatedRecord.errors)
        }
      )
    },
    input.manifestPath
  );
};

const executeStudentCollaborator = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  observedAt: string
): Promise<ApplyState> => {
  if (operation.repository_name === undefined || operation.github_username === undefined) {
    return state;
  }

  const repositoryName = operation.repository_name;
  const githubUsername = operation.github_username;

  if (findManifestRecord(input, state.manifest, operation) === undefined) {
    return incrementSummary(state, "skipped");
  }

  try {
    const currentPermission = await runGitHubOperation(input, () =>
      input.githubClient.getCollaboratorPermission(
        input.config.course.github.organization,
        repositoryName,
        githubUsername
      )
    );
    let nextState = state;
    let appliedPermission = currentPermission;

    if (hasAtLeastPermission(currentPermission.permission, STUDENT_PERMISSION)) {
      nextState = incrementSummary(nextState, "noop");

      if (hasHigherPermission(currentPermission.permission, STUDENT_PERMISSION)) {
        nextState = recordWarning(
          nextState,
          createPermissionWarning(operation, currentPermission.permission, STUDENT_PERMISSION)
        );
      }
    } else {
      appliedPermission = await runGitHubOperation(input, () =>
        input.githubClient.addCollaborator({
          owner: input.config.course.github.organization,
          repo: repositoryName,
          username: githubUsername,
          permission: STUDENT_PERMISSION
        })
      );
      if (!appliedPermission.pendingInvite) {
        appliedPermission = await runGitHubOperation(input, async () => {
          const permission = await input.githubClient.getCollaboratorPermission(
            input.config.course.github.organization,
            repositoryName,
            githubUsername
          );
          if (!hasAtLeastPermission(permission.permission, STUDENT_PERMISSION))
            throw new GitHubClientError(
              "api_error",
              "Student admin permission was not verified after the write. Check collaborator access and rerun Apply."
            );
          return permission;
        });
      }
      nextState = incrementSummary(nextState, "verified");
    }

    if (appliedPermission.pendingInvite) {
      nextState = recordWarning(
        nextState,
        attachOperationContext(
          createWarningDiagnostic(
            DiagnosticCode.StudentInvitationPending,
            "Student access is pending invitation acceptance. Ask the student to accept the repository invitation, then rerun Apply."
          ),
          operation
        )
      );
    }

    const permission = appliedPermission.permission;
    if (permission === "none")
      throw new GitHubClientError(
        "api_error",
        "The student permission grant could not be confirmed. Check collaborator access and rerun Apply."
      );

    return persistManifest(
      {
        ...nextState,
        manifest: updatePermissionState(nextState.manifest, {
          studentId: operation.student_id ?? "",
          permissions: {
            student: {
              username: githubUsername,
              permission,
              pendingInvite: appliedPermission.pendingInvite,
              lastObservedAt: observedAt,
              lastAppliedAt: observedAt
            }
          }
        })
      },
      input.manifestPath
    );
  } catch (error: unknown) {
    return recordError(state, normalizeGitHubError(error, operation));
  }
};

const executeTeamPermission = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  teamSlug: string,
  expectedPermission: Exclude<GitHubPermission, "none">,
  observedAt: string
): Promise<ApplyState> => {
  if (operation.repository_name === undefined) {
    return state;
  }

  const repositoryName = operation.repository_name;

  if (findManifestRecord(input, state.manifest, operation) === undefined) {
    return incrementSummary(state, "skipped");
  }

  try {
    const currentPermission = await runGitHubOperation(input, () =>
      input.githubClient.getTeamPermission(
        input.config.course.github.organization,
        repositoryName,
        teamSlug
      )
    );
    let nextState = state;

    if (hasAtLeastPermission(currentPermission.permission, expectedPermission)) {
      nextState = incrementSummary(nextState, "noop");

      if (hasHigherPermission(currentPermission.permission, expectedPermission)) {
        nextState = recordWarning(
          nextState,
          createPermissionWarning(operation, currentPermission.permission, expectedPermission)
        );
      }
    } else {
      await runGitHubOperation(input, () =>
        input.githubClient.addTeamPermission({
          owner: input.config.course.github.organization,
          repo: repositoryName,
          teamSlug,
          permission: expectedPermission
        })
      );
      await runGitHubOperation(input, async () => {
        const permission = await input.githubClient.getTeamPermission(
          input.config.course.github.organization,
          repositoryName,
          teamSlug
        );
        if (!hasAtLeastPermission(permission.permission, expectedPermission))
          throw new GitHubClientError(
            "api_error",
            "Faculty team permission was not verified after the write. Check team repository access and rerun Apply."
          );
      });
      nextState = incrementSummary(nextState, "verified");
    }

    return persistManifest(
      {
        ...nextState,
        manifest: updatePermissionState(nextState.manifest, {
          studentId: operation.student_id ?? "",
          permissions: {
            facultyTeam: {
              teamSlug,
              permission:
                currentPermission.permission === "none" ||
                !hasAtLeastPermission(currentPermission.permission, expectedPermission)
                  ? expectedPermission
                  : currentPermission.permission,
              lastObservedAt: observedAt,
              lastAppliedAt: observedAt
            }
          }
        })
      },
      input.manifestPath
    );
  } catch (error: unknown) {
    return recordError(state, normalizeGitHubError(error, operation, { teamSlug }));
  }
};

const executeEnableActions = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  observedAt: string
): Promise<ApplyState> => {
  if (operation.repository_name === undefined) {
    return state;
  }

  const repositoryName = operation.repository_name;

  if (findManifestRecord(input, state.manifest, operation) === undefined) {
    return incrementSummary(state, "skipped");
  }

  try {
    const actionsState = await runFreshRepositoryActionsRead(input, operation, () =>
      input.githubClient.getActionsState(input.config.course.github.organization, repositoryName)
    );
    let nextState = state;

    if (actionsState === "enabled") {
      nextState = incrementSummary(nextState, "noop");
    } else {
      await runGitHubOperation(input, () =>
        input.githubClient.enableActions(input.config.course.github.organization, repositoryName)
      );
      await runFreshRepositoryActionsRead(input, operation, async () => {
        const observed = await input.githubClient.getActionsState(
          input.config.course.github.organization,
          repositoryName
        );
        if (observed !== "enabled")
          throw new GitHubClientError(
            "api_error",
            "Actions remain disabled after enablement. Check organization Actions policy and rerun Apply."
          );
        return observed;
      });
      nextState = incrementSummary(nextState, "verified");
    }

    return persistManifest(
      {
        ...nextState,
        manifest: updateActionsState(nextState.manifest, {
          studentId: operation.student_id ?? "",
          actions: {
            enabled: DEFAULT_ACTIONS_ENABLED,
            lastObservedAt: observedAt
          }
        })
      },
      input.manifestPath
    );
  } catch (error: unknown) {
    return recordError(
      state,
      normalizeGitHubError(error, operation, {
        endpoint: "/repos/{owner}/{repo}/actions/permissions",
        remediation:
          "Check repository administration access, OAuth repo scope and organization Actions policy, then rerun Apply. A persistent 404 may indicate missing access; repository creation is retained."
      })
    );
  }
};

const executeVerifyWorkflow = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  observedAt: string,
  blockedWorkflowTargets: ReadonlySet<string>
): Promise<ApplyState> => {
  const workflowPath = getEffectiveWorkflowPath(input.config);

  if (operation.repository_name === undefined || workflowPath === undefined) {
    return state;
  }

  if (blockedWorkflowTargets.has(operationTargetKey(operation))) {
    return incrementSummary(state, "skipped");
  }

  const workflowDispatchIdentifier = getWorkflowDispatchIdentifier(workflowPath);

  if (findManifestRecord(input, state.manifest, operation) === undefined) {
    return incrementSummary(state, "skipped");
  }

  try {
    const workflow = await getVerificationWorkflow(input, operation, workflowDispatchIdentifier);

    if (workflow === null) {
      return persistManifest(
        recordError(
          {
            ...state,
            manifest: updateActionsState(state.manifest, {
              studentId: operation.student_id ?? "",
              actions: {
                gradingWorkflowPath: workflowPath,
                gradingWorkflowFound: false,
                lastObservedAt: observedAt
              }
            })
          },
          createWorkflowMissingDiagnostic(operation, workflowPath)
        ),
        input.manifestPath
      );
    }

    return persistManifest(
      incrementSummary(
        {
          ...state,
          manifest: updateActionsState(state.manifest, {
            studentId: operation.student_id ?? "",
            actions: {
              gradingWorkflowPath: workflow.path,
              gradingWorkflowFound: true,
              lastObservedAt: observedAt
            }
          })
        },
        "verified"
      ),
      input.manifestPath
    );
  } catch (error: unknown) {
    return recordError(
      state,
      normalizeGitHubError(error, operation, {
        workflowPath,
        endpoint: WORKFLOW_ENDPOINT,
        requestMethod: "GET",
        remediation:
          "Check the workflow file and Actions access, then rerun Apply to verify. Repository creation is retained."
      })
    );
  }
};

const executeVerifyDispatch = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  observedAt: string,
  blockedWorkflowTargets: ReadonlySet<string>
): Promise<ApplyState> => {
  const workflowPath = getEffectiveWorkflowPath(input.config);

  if (operation.repository_name === undefined || workflowPath === undefined) {
    return state;
  }

  if (blockedWorkflowTargets.has(operationTargetKey(operation))) {
    return incrementSummary(state, "skipped");
  }

  const workflowDispatchIdentifier = getWorkflowDispatchIdentifier(workflowPath);

  if (findManifestRecord(input, state.manifest, operation) === undefined) {
    return incrementSummary(state, "skipped");
  }

  try {
    const workflow = await getVerificationWorkflow(input, operation, workflowDispatchIdentifier);

    if (workflow === null || !workflow.supportsDispatch) {
      return persistManifest(
        recordError(
          {
            ...state,
            manifest: updateActionsState(state.manifest, {
              studentId: operation.student_id ?? "",
              actions: {
                workflowDispatchSupported: false,
                lastObservedAt: observedAt
              }
            })
          },
          createWorkflowDispatchDiagnostic(operation, workflowPath)
        ),
        input.manifestPath
      );
    }

    return persistManifest(
      incrementSummary(
        {
          ...state,
          manifest: updateActionsState(state.manifest, {
            studentId: operation.student_id ?? "",
            actions: {
              workflowDispatchSupported: true,
              lastObservedAt: observedAt
            }
          })
        },
        "verified"
      ),
      input.manifestPath
    );
  } catch (error: unknown) {
    return recordError(
      state,
      normalizeGitHubError(error, operation, {
        workflowPath,
        endpoint: WORKFLOW_ENDPOINT,
        requestMethod: "GET",
        remediation:
          "Check the workflow_dispatch trigger and Actions access, then rerun Apply to verify. Repository creation is retained."
      })
    );
  }
};

const executeEnsureManagedWorkflow = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  blockedWorkflowTargets: Set<string>
): Promise<ApplyState> => {
  if (operation.repository_name === undefined) return state;
  if (findManifestRecord(input, state.manifest, operation) === undefined) {
    return incrementSummary(state, "skipped");
  }

  const owner = input.config.course.github.organization;
  const repositoryName = operation.repository_name;

  try {
    const repository =
      input.createdRepositories.get(repositoryName) ??
      (await runGitHubOperation(input, () =>
        input.githubClient.getRepository(owner, repositoryName)
      ));
    if (repository === null) {
      blockedWorkflowTargets.add(operationTargetKey(operation));
      return recordError(
        state,
        attachOperationContext(
          createConfigDiagnostic(
            DiagnosticCode.StudentRepositoryMissing,
            `Student repository ${owner}/${repositoryName} was not found while deploying the grading workflow.`,
            { owner }
          ),
          operation,
          { workflowPath: GRAIDER_MANAGED_WORKFLOW_PATH }
        )
      );
    }

    const result = await runGitHubOperation(input, () =>
      ensureManagedGradingWorkflow({
        githubClient: input.githubClient,
        owner,
        repo: repositoryName,
        defaultBranch: repository.defaultBranch,
        grading: getEffectiveAssignmentGrading(input.config)
      })
    );

    if (result.status === "conflict_unmanaged") {
      blockedWorkflowTargets.add(operationTargetKey(operation));
      return recordError(state, createWorkflowDeploymentConflictDiagnostic(operation, false));
    }
    if (result.status === "conflict_unsupported_version") {
      blockedWorkflowTargets.add(operationTargetKey(operation));
      return recordError(state, createWorkflowDeploymentConflictDiagnostic(operation, true));
    }

    if (result.status === "created" || result.status === "updated")
      input.deployedWorkflowRepositories.add(repositoryName);

    return incrementSummary(state, result.status === "noop" ? "noop" : "verified");
  } catch (error: unknown) {
    blockedWorkflowTargets.add(operationTargetKey(operation));
    return recordError(
      state,
      error instanceof WorkflowDeploymentPermissionError
        ? createWorkflowDeploymentForbiddenDiagnostic(operation)
        : normalizeGitHubError(error, operation, {
            workflowPath: GRAIDER_MANAGED_WORKFLOW_PATH,
            remediation:
              "Review the GitHub error and repository access, then rerun Apply to install or verify the managed workflow. Repository creation is retained."
          })
    );
  }
};

const executeOperation = async (
  input: ApplyExecutionContext,
  state: ApplyState,
  operation: PlanOperation,
  observedAt: string,
  blockedWorkflowTargets: Set<string>,
  durabilityBlockedTargets: ReadonlySet<string>
): Promise<ApplyState> => {
  if (durabilityBlockedTargets.has(operationTargetKey(operation))) {
    return incrementSummary(state, "skipped");
  }

  if (operation.status === "skipped") {
    return incrementSummary(state, "skipped");
  }

  if (operation.status === "noop") {
    let nextState = isRepositoryCreationOperation(operation)
      ? await executeTrackedRepositoryBaseline(input, state, operation)
      : state;
    const record = findManifestRecord(input, nextState.manifest, operation);
    // A fresh plan has checked the immutable repository identity. Clear legacy
    // creation failures only after any required baseline recovery is durable.
    if (
      isRepositoryCreationOperation(operation) &&
      nextState.errors.length === state.errors.length &&
      record?.repository.id !== undefined &&
      (!record.repository.createdFromTemplate ||
        (record.repository.templateSyncBaselineStatus === "initialized" &&
          record.repository.templateCommitSha !== undefined &&
          record.repository.studentDefaultBranchCommitSha !== undefined))
    )
      nextState = checkpointOperationDiagnostics(
        input,
        nextState,
        operation,
        state.warnings.length,
        state.errors.length
      );
    return incrementSummary(nextState, "existing");
  }

  if (operation.status !== "planned") {
    return state;
  }

  if (isRepositoryCreationOperation(operation)) {
    return executeCreateRepository(input, state, operation, observedAt);
  }

  if (operation.type === "add_student_collaborator") {
    return executeStudentCollaborator(input, state, operation, observedAt);
  }

  if (operation.type === "add_faculty_team_permission") {
    return executeTeamPermission(
      input,
      state,
      operation,
      input.config.course.github.faculty_team,
      FACULTY_PERMISSION,
      observedAt
    );
  }

  if (operation.type === "enable_actions") {
    return executeEnableActions(input, state, operation, observedAt);
  }

  if (operation.type === "ensure_managed_grading_workflow") {
    return executeEnsureManagedWorkflow(input, state, operation, blockedWorkflowTargets);
  }

  if (operation.type === "verify_grading_workflow") {
    return executeVerifyWorkflow(input, state, operation, observedAt, blockedWorkflowTargets);
  }

  return executeVerifyDispatch(input, state, operation, observedAt, blockedWorkflowTargets);
};

export const executeApplyPlan = async (
  request: ApplyExecutionInput
): Promise<ApplyExecutionResult> => {
  const input: ApplyExecutionContext = {
    ...request,
    createdRepositories: new Map(),
    verifiedWorkflows: new Map(),
    deployedWorkflowRepositories: new Set()
  };
  const initialManifest =
    input.manifest ??
    (await measureApplyPhase("repositoryCreation", () =>
      createInitialManifest(input.config, input.plan, input.githubClient)
    ));
  let state: ApplyState = {
    manifest: initialManifest,
    summary: createEmptySummary(),
    warnings: [],
    errors: []
  };
  state = persistManifest(state, input.manifestPath);
  const observedAt = input.clock.now().toISOString();
  const blockedWorkflowTargets = new Set<string>();
  const durabilityBlockedTargets = new Set<string>();
  const repositoryOutcomes = new Map<string, ApplyRepositoryOutcomeState>();
  const repositoryTargets = input.plan.operations.reduce<ApplyRepositoryTarget[]>(
    (targets, operation) => {
      const target = operation.target_id === undefined ? undefined : findTarget(input, operation);
      return target === undefined ||
        target.mode !== "individual" ||
        targets.some((candidate) => candidate.targetId === target.targetId)
        ? targets
        : [...targets, target];
    },
    []
  );
  const repositoryPositions = new Map(
    repositoryTargets.map((target, index) => [target.targetId, index + FIRST_REPOSITORY_POSITION])
  );
  const reportedTargetIds = new Set<string>();

  if (state.errors.length > EMPTY_COUNT) {
    return {
      ...state,
      repositories: input.plan.targets
        .filter((target) => target.mode === "individual")
        .map((target) => ({
          studentId: target.primaryStudentId ?? target.targetId,
          githubUsername: target.githubUsernames[0] ?? "",
          section: target.sectionIds[0] ?? "",
          repository: target.repositoryName,
          status: "failed" as const,
          reason: "repository_apply_failed",
          diagnostics: target.diagnostics
        }))
    };
  }

  for (const operation of input.plan.operations) {
    const target = operation.target_id === undefined ? undefined : findTarget(input, operation);
    const repositoryPosition =
      target === undefined ? undefined : repositoryPositions.get(target.targetId);
    if (
      target !== undefined &&
      repositoryPosition !== undefined &&
      !reportedTargetIds.has(target.targetId)
    ) {
      reportedTargetIds.add(target.targetId);
      reportApplyRepositoryProgress(input.onRepositoryProgress, {
        current: repositoryPosition,
        total: repositoryTargets.length,
        repository: `${input.config.course.github.organization}/${target.repositoryName}`,
        mode: "individual",
        studentId: target.primaryStudentId ?? target.targetId
      });
    }
    const errorsBefore = state.errors.length;
    const warningsBefore = state.warnings.length;
    const createdBefore = state.summary.created;
    const verifiedBefore = state.summary.verified;
    const skippedBefore = state.summary.skipped;
    state = await measureApplyPhase(operationPhase(operation), () =>
      executeOperation(
        input,
        state,
        operation,
        observedAt,
        blockedWorkflowTargets,
        durabilityBlockedTargets
      )
    );
    state = {
      ...state,
      warnings: [
        ...state.warnings.slice(0, warningsBefore),
        ...state.warnings
          .slice(warningsBefore)
          .map((diagnostic) =>
            diagnostic.context?.operationType === undefined
              ? attachOperationContext(diagnostic, operation)
              : diagnostic
          )
      ],
      errors: [
        ...state.errors.slice(0, errorsBefore),
        ...state.errors
          .slice(errorsBefore)
          .map((diagnostic) =>
            diagnostic.context?.operationType === undefined
              ? attachOperationContext(diagnostic, operation)
              : diagnostic
          )
      ]
    };

    if (operation.status === "planned" && state.summary.skipped === skippedBefore) {
      state = checkpointOperationDiagnostics(input, state, operation, warningsBefore, errorsBefore);
    }

    if (
      operation.target_id !== undefined &&
      state.errors
        .slice(errorsBefore)
        .some((diagnostic) => diagnostic.code === DiagnosticCode.ManifestWriteFailed)
    ) {
      durabilityBlockedTargets.add(operationTargetKey(operation));
    }

    if (operation.target_id === undefined) {
      continue;
    }

    const current = repositoryOutcomes.get(operation.target_id) ?? {
      created: false,
      updated: false,
      diagnostics: []
    };
    const operationDiagnostics = [
      ...state.warnings.slice(warningsBefore),
      ...state.errors.slice(errorsBefore)
    ];
    repositoryOutcomes.set(operation.target_id, {
      created:
        current.created ||
        (isRepositoryCreationOperation(operation) && state.summary.created > createdBefore),
      updated:
        current.updated ||
        (isRepositoryUpdateOperation(operation) && state.summary.verified > verifiedBefore),
      diagnostics: [...current.diagnostics, ...operationDiagnostics],
      ...(current.planReason === undefined && operation.reason !== undefined
        ? { planReason: operation.reason }
        : current.planReason === undefined
          ? {}
          : { planReason: current.planReason })
    });
  }

  return {
    ...state,
    repositories: input.plan.targets
      .filter((target) => target.mode === "individual")
      .map((target) => {
        const outcome = repositoryOutcomes.get(target.targetId);
        const diagnostics = [...target.diagnostics, ...(outcome?.diagnostics ?? [])];
        const status: ApplyRepositoryOutcomeStatus = hasErrorDiagnostic(diagnostics)
          ? "failed"
          : outcome?.created === true
            ? "created"
            : outcome?.updated === true
              ? "updated"
              : "skipped";

        return {
          studentId: target.primaryStudentId ?? target.targetId,
          githubUsername: target.githubUsernames[0] ?? "",
          section: target.sectionIds[0] ?? "",
          repository: target.repositoryName,
          status,
          reason: getRepositoryOutcomeReason(status, diagnostics, outcome?.planReason),
          diagnostics
        };
      })
  };
};
