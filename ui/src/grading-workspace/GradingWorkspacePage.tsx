import { ReviewImportWorkflow } from "../review-import/ReviewImportWorkflow";
import { GradingSubmissionTiming } from "./GradingSubmissionTiming";
import { gradingWorkspaceRequestKey, prepareGradingWorkspace } from "./gradingWorkspacePreparation";
import { getStudentSort, rememberStudentSort, sortGradingStudents } from "./studentSort";
import { mapCanonicalSourceRangeToCombinedLineRange } from "./submissionSourceView";
import { RECENT_COMMENT_LIMIT } from "../../electron/recentCommentLimit";
import { RecentCommentsMenu } from "./RecentCommentsMenu";
import { ReportPreviewViewer } from "./ReportPreviewViewer";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type {
  GradingBulkReportPublicationProgress,
  GradingReportPublicationOutcome,
  GradingEditorViewState,
  GradingStudentCommentResult,
  MarkGradingStudentCompleteResult,
  GradingStudentManualAdjustmentResult,
  GradingStudentCommitHistoryResult,
  GradingStudentEvidenceResult,
  GradingStudentWorkflowRepairResult,
  GradingBulkWorkflowRepairResult,
  GradingStudentSnapshotResult,
  GradingStudentViewStateResult,
  GradingWorkspacePrepareRequest,
  BulkPublishGradingStudentReportsResult,
  PublishGradingStudentReportResult,
  PreviewGradingStudentReportResult
} from "../../electron/ipc";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ConfirmationWithPreviewModal } from "../components/ConfirmationWithPreviewModal";
import { Toast, useToast } from "../components/Toast";
import {
  commitHistoryResultToLoadState,
  type CommitHistoryLoadState
} from "./GradingCommitHistoryPanel";
import {
  evidenceResultToLoadState,
  GradingEvidencePanel,
  type EvidenceLoadState,
  type GradingEvidenceFocusRequest
} from "./GradingEvidencePanel";
import {
  GradingPublishReviewPanel,
  GradingGradeSummaryTable,
  type PublishReviewDetailState,
  type PublishReviewOutcome,
  type PublishReviewPublishedRow,
  type PublishReviewReadyRow
} from "./GradingPublishReviewPanel";
import type { GradingSourceAnnotation } from "./MonacoSourceViewer";
import { filterReusableComments, listReusableCommentTags } from "./commentLibrarySearch";
import {
  commentLibraryLoadFailureMessage,
  commentLibraryMutationFailureMessage,
  commentLibraryPublicationWarning,
  updateReusableCommentList
} from "./commentLibraryFeedback";
import { isGradingStudentSourceDto, type CanonicalSourceRange } from "./submissionSourceView";
import { GradingFooterHintBar } from "./GradingFooterHintBar";
import { GradingKeyboardCheatSheetModal } from "./GradingKeyboardCheatSheetModal";
import { GradingProgressHeader } from "./GradingProgressHeader";
import { GradingScorePanel } from "./GradingScorePanel";
import {
  GradingStudentListPane,
  type GradingStudentListEntry,
  type StudentFilterId
} from "./GradingStudentListPane";
import { GradingSubmissionViewerPane, type SourceLoadState } from "./GradingSubmissionViewerPane";
import {
  GradingAppliedCommentsPanel,
  type DeleteCommentConfirmation
} from "./GradingAppliedCommentsPanel";
import {
  GradingManualAdjustmentsPanel,
  type ManualAdjustmentEditorState,
  type DeleteManualAdjustmentConfirmation
} from "./GradingManualAdjustmentsPanel";
import {
  GradingWorkflowRepairPanel,
  type WorkflowRepairState,
  type WorkflowRepairConfirmation,
  type WorkflowRepairNotice,
  type BulkWorkflowRepairState
} from "./GradingWorkflowRepairPanel";
import { GradingCommentEditorForm, type CommentEditorState } from "./GradingCommentEditorForm";
import { type CommentLibraryLoadState, type ReusableComment } from "./GradingCommentLibraryBrowser";
import {
  emptyReusableCommentEditorValue,
  type ReusableCommentEditorValue
} from "./ReusableCommentEditor";
import {
  GradingCommentWorkspace,
  type GradingCommentWorkspaceMode
} from "./GradingCommentWorkspace";

type Student = {
  repositoryUrl?: string;
  studentId: string;
  section: string;
  firstName?: string;
  lastName?: string;
  gradingStatus: string;
};
type Ready = {
  status: "success";
  assignment: { title: string; termCode: string; slug: string; dueAt?: string };
  requiredFiles: string[];
  rubric: { id: string; name: string; points: number }[];
  students: Student[];
};
type PreparationResult = Ready | { status: string; studentId?: string };
const isReady = (value: PreparationResult | null): value is Ready =>
  value?.status === "success" && "students" in value;
const label = (status: string): string =>
  ({
    not_started: "Not Started",
    in_progress: "In Progress",
    complete: "Complete",
    published: "Published"
  })[status] ?? status;

const effectiveGradingStatus = (
  overrides: Readonly<Record<string, string>>,
  studentId: string,
  fallbackStatus: string
): string => overrides[studentId] ?? fallbackStatus;

const UNGRADED_STATUSES: readonly string[] = ["not_started", "in_progress"];

const PUBLISH_REVIEW_DETAIL_CONCURRENCY = 5;

const STUDENT_FILTER_EMPTY_MESSAGE: Readonly<Record<StudentFilterId, string>> = {
  to_grade: "No students need grading right now.",
  graded: "No graded reports are waiting to be published.",
  published: "No reports have been published yet.",
  all: "No assigned students."
};

type Snapshot = Extract<GradingStudentSnapshotResult, { readonly status: "success" }>;
type SnapshotLoadState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly studentId: string }
  | { readonly status: "success"; readonly snapshot: Snapshot }
  | { readonly status: "failure"; readonly studentId: string; readonly message: string };

interface MarkCompleteConfirmation {
  readonly setScoreToZero?: boolean;
  readonly studentId: string;
}

interface ReportPublicationConfirmation {
  readonly studentId: string;
  readonly operation: "publish" | "republish";
}

interface DiscardDraftConfirmation {
  readonly kind: "comment" | "adjustment";
  readonly perform: () => void;
}

interface ReportPublicationNotice {
  readonly studentId: string;
  readonly tone: "success" | "warning" | "error";
  readonly message: string;
  readonly warnings?: readonly string[];
}

type SuccessfulReportPreview = Extract<
  PreviewGradingStudentReportResult,
  { readonly status: "success" }
>;

type ReportPreviewState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly studentId: string }
  | {
      readonly status: "success";
      readonly studentId: string;
      readonly html: string;
      readonly warnings: SuccessfulReportPreview["warnings"];
    }
  | { readonly status: "failure"; readonly studentId: string; readonly message: string };

interface PendingViewStateSave {
  readonly studentId: string;
  readonly viewState: GradingEditorViewState;
}

type LibraryEditorState =
  | {
      readonly operation: "create";
      readonly value: ReusableCommentEditorValue;
      readonly promotion?: PromotionOffer;
    }
  | {
      readonly operation: "edit";
      readonly commentId: string;
      readonly value: ReusableCommentEditorValue;
    };

interface PromotionOffer {
  readonly studentId: string;
  readonly appliedCommentId: string;
  readonly value: ReusableCommentEditorValue;
}

const workflowRepairUnavailableMessage = (status: string): string => {
  const messages: Readonly<Record<string, string>> = {
    grading_not_eligible:
      "Workflow repair is unavailable for this assignment's grading configuration.",
    repository_not_recorded:
      "Workflow repair is unavailable because this student has no recorded repository.",
    repository_unavailable:
      "Workflow repair is unavailable because the recorded repository could not be verified.",
    github_auth_unavailable:
      "Workflow repair is unavailable because GitHub authentication could not be resolved.",
    student_not_accessible: "Workflow repair is unavailable for this student.",
    assignment_config_error:
      "Workflow repair is unavailable because assignment configuration could not be read.",
    submission_commit_unavailable:
      "Workflow replacement is available, but grading cannot start because the submission commit could not be verified. Refresh or re-download the student's repository, then try again, or replace the workflow without running grading.",
    registry_error:
      "Workflow repair is unavailable because the local repository records could not be read safely."
  };
  return messages[status] ?? "Workflow repair is currently unavailable.";
};

const workflowRepairResultNotice = (
  result: Extract<GradingStudentWorkflowRepairResult, { readonly status: "success" }>
): WorkflowRepairNotice => {
  const workflowMessages: Readonly<Record<string, string>> = {
    created: "Graider workflow created.",
    replaced_managed: "Outdated Graider workflow replaced.",
    replaced_unmanaged: "Unmanaged workflow replaced with the Graider workflow.",
    replaced_unsupported:
      "Unsupported managed workflow replaced with the current Graider workflow.",
    already_current: "Graider workflow was already current.",
    write_failed: "Workflow write failed. No grading run was started.",
    stale: "The workflow changed after preview. Reload before replacing it.",
    read_failed: "The existing workflow could not be read. No grading run was started.",
    not_attempted: "Workflow repair was not attempted."
  };
  const workflowMessage =
    workflowMessages[result.result.workflow.status] ?? "Workflow repair finished.";
  if (result.result.dispatch.status === "dispatched")
    return {
      studentId: result.studentId,
      tone: "success",
      message: `${workflowMessage} Grading run dispatched successfully.`
    };
  if (
    result.result.dispatch.status === "failed" &&
    result.result.workflow.status !== "read_failed" &&
    result.result.workflow.status !== "write_failed" &&
    result.result.workflow.status !== "not_attempted"
  )
    return {
      studentId: result.studentId,
      tone: "warning",
      message: `${workflowMessage} Workflow repair succeeded, but the grading run could not be started.`
    };
  return { studentId: result.studentId, tone: "error", message: workflowMessage };
};

export const VIEW_STATE_AUTOSAVE_DEBOUNCE_MS = 400;

const submissionChangedWarning =
  "The local submission changed after grading state was created. Existing grading state was not modified. Editor position restoration and autosave are disabled for this student.";

const viewStateFailureMessage = (result: GradingStudentViewStateResult | undefined): string => {
  const messages: Readonly<Record<string, string>> = {
    repository_not_recorded:
      "This student's local repository is not recorded, so editor position could not be loaded or saved.",
    repository_unavailable:
      "This student's local repository is unavailable, so editor position could not be loaded or saved.",
    registry_error: "The local repository registry could not be read safely.",
    submission_commit_unavailable:
      "The local submission commit could not be verified, so editor position was not loaded or saved.",
    grading_state_error:
      "Grading state could not be read or saved safely. Existing grading state was not modified.",
    student_not_accessible: "This student is not accessible to the current faculty member.",
    faculty_identity_required: "Configure your local faculty MSOE username before grading.",
    no_assigned_sections: "Your faculty username is not assigned to sections for this term.",
    roster_error: "Roster data must be corrected before editor position can be saved.",
    term_config_error: "Term configuration could not be read safely."
  };
  return result?.status === "submission_changed"
    ? submissionChangedWarning
    : (messages[result?.status ?? ""] ?? "Editor position could not be loaded or saved safely.");
};

const sourceFailureMessage = (value: unknown): string => {
  const status =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>).status
      : undefined;
  const messages: Readonly<Record<string, string>> = {
    repository_not_recorded:
      "Download this student's repository through Graider before grading source can be shown.",
    repository_unavailable:
      "The downloaded repository is no longer available. Download it again through Graider.",
    registry_error: "The local repository registry could not be read.",
    student_not_accessible: "This student is not accessible to the current faculty member.",
    faculty_identity_required: "Configure your local faculty MSOE username before grading.",
    no_assigned_sections: "Your faculty username is not assigned to sections for this term.",
    roster_error: "Roster data must be corrected before source can be shown.",
    submission_commit_unavailable:
      "The local submission commit could not be verified, so source is unavailable.",
    grading_state_error: "Grading state could not be read safely, so source is unavailable.",
    assignment_config_error: "Assignment configuration could not be read.",
    source_error: "The configured source files could not be loaded safely."
  };
  if (status === "submission_changed") return snapshotSubmissionChangedWarning;
  return typeof status === "string"
    ? (messages[status] ?? "Student source could not be loaded.")
    : "Student source could not be loaded.";
};

const snapshotSubmissionChangedWarning =
  "The local submission changed after grading state was created. Existing grading state belongs to a different local submission and is not being applied.";

const snapshotFailureMessage = (result: GradingStudentSnapshotResult | undefined): string => {
  if (result?.status === "submission_changed") return snapshotSubmissionChangedWarning;
  if (result?.status === "grading_state_error" && result.code === "rubric_category_mismatch")
    return "Grading state references a rubric category that is no longer configured.";
  const messages: Readonly<Record<string, string>> = {
    repository_not_recorded:
      "Download this student's repository through Graider before grading details can be shown.",
    repository_unavailable:
      "The downloaded repository is no longer available. Download it again through Graider.",
    registry_error: "The local repository registry could not be read safely.",
    submission_commit_unavailable:
      "The local submission commit could not be verified, so grading details were not loaded.",
    grading_state_error: "Grading state could not be read safely.",
    student_not_accessible: "This student is not accessible to the current faculty member.",
    faculty_identity_required: "Configure your local faculty MSOE username before grading.",
    no_assigned_sections: "Your faculty username is not assigned to sections for this term.",
    roster_error: "Roster data must be corrected before grading details can be shown.",
    term_config_error: "Term configuration could not be read safely.",
    assignment_config_error: "Assignment configuration could not be read safely."
  };
  return messages[result?.status ?? ""] ?? "Grading details could not be loaded safely.";
};

const gradingMutationFailureMessage = (
  result:
    | GradingStudentCommentResult
    | GradingStudentManualAdjustmentResult
    | MarkGradingStudentCompleteResult
    | undefined
): string => {
  if (result?.status === "submission_changed") return snapshotSubmissionChangedWarning;
  const code = "code" in (result ?? {}) ? (result as { readonly code?: string }).code : undefined;
  const codeMessages: Readonly<Record<string, string>> = {
    rubric_category_mismatch: "The selected rubric category is no longer configured.",
    source_location_mismatch:
      "The selected source location is no longer valid for this assignment.",
    duplicate_applied_comment_id:
      "That comment could not be uniquely recorded. Try applying it again.",
    zero_score_override_missing:
      "This student no longer has a saved zero override. Reload grading details before retrying."
  };
  if (code !== undefined && codeMessages[code] !== undefined) return codeMessages[code];
  const messages: Readonly<Record<string, string>> = {
    repository_not_recorded:
      "Download this student's repository through Graider before applying grading feedback.",
    repository_unavailable:
      "The downloaded repository is unavailable, so grading feedback was not applied.",
    registry_error: "The local repository registry could not be read safely.",
    submission_commit_unavailable:
      "The local submission commit could not be verified, so grading feedback was not applied.",
    grading_state_error: "Grading state could not be updated safely.",
    assignment_config_error: "Assignment configuration could not be read safely.",
    student_not_accessible: "This student is not accessible to the current faculty member.",
    faculty_identity_required: "Configure your local faculty MSOE username before grading.",
    no_assigned_sections: "Your faculty username is not assigned to sections for this term.",
    roster_error: "Roster data must be corrected before applying grading feedback.",
    term_config_error: "Term configuration could not be read safely.",
    not_found: "The selected grading record could not be found."
  };
  return messages[result?.status ?? ""] ?? "The grading change could not be applied safely.";
};

const publicationWarningMessage = (warning: string): string =>
  ({
    automated_evidence_unavailable: "The report was published without automated evidence.",
    automated_evidence_invalid:
      "The report was published without automated evidence because the available evidence could not be trusted.",
    commit_history_unavailable: "The report was published without commit history."
  })[warning] ?? "The report was published with an informational warning.";

const previewWarningMessage = (warning: string): string =>
  ({
    automated_evidence_unavailable: "Automated evidence is unavailable and will be omitted.",
    automated_evidence_invalid:
      "Available automated evidence could not be trusted and will be omitted.",
    commit_history_unavailable: "Commit history is unavailable and will be omitted."
  })[warning] ?? "This preview includes an informational warning.";

const publicationFailureMessage = (
  result: Pick<PublishGradingStudentReportResult, "status">
): string => {
  const messages: Readonly<Record<string, string>> = {
    grading_state_missing: "Complete this student's grading before publishing the report.",
    grading_not_complete: "Mark this student's grading Complete before publishing the report.",
    grading_state_error: "Grading state could not be read safely for publication.",
    assignment_config_error: "Assignment configuration could not be read safely for publication.",
    source_unavailable:
      "The trusted submission source is unavailable, so the report was not published.",
    repository_not_recorded:
      "The student's repository is not recorded, so the report was not published.",
    repository_unavailable:
      "The student's repository is unavailable, so the report was not published.",
    registry_error: "The local repository registry could not be read safely.",
    submission_commit_unavailable:
      "The submission commit could not be verified, so the report was not published.",
    report_destination_unavailable:
      "A Graider report destination is not configured for this assignment.",
    unsafe_report_destination:
      "The configured report destination is unsafe, so the report was not published.",
    github_auth_unavailable:
      "GitHub authentication is unavailable. Check the configured GitHub token and try again.",
    report_write_permission_unavailable:
      "Graider cannot publish the report because the GitHub token lacks repository Contents write permission.",
    report_render_failed: "The grading report could not be rendered safely.",
    report_publish_failed: "The grading report could not be published safely.",
    faculty_identity_required: "Configure your local faculty MSOE username before publishing.",
    no_assigned_sections: "Your faculty username is not assigned to sections for this term.",
    student_not_accessible: "This student is not accessible to the current faculty member.",
    roster_error: "Roster data must be corrected before publishing.",
    term_config_error: "Term configuration could not be read safely."
  };
  return messages[result.status] ?? "The grading report could not be published safely.";
};

const bulkPublicationResultLabel = (result: GradingReportPublicationOutcome): string => {
  if (result.status === "success") {
    const base = result.remoteWrite === "unchanged" ? "Already up to date" : "Published";
    return result.warnings.length === 0 ? base : `${base} with warnings`;
  }
  if (result.status === "publication_state_record_failed")
    return "Report published; Published status not recorded";
  if (result.status === "publication_stale") return "Publication stale";
  if (result.status === "submission_changed") return "Submission changed";
  if (result.status === "grading_not_complete" || result.status === "grading_state_missing")
    return "Not eligible";
  return `Failed: ${publicationFailureMessage(result)}`;
};

const publishReviewOutcomeTone = (
  result: GradingReportPublicationOutcome
): "success" | "warning" | "error" => {
  if (result.status === "success") return result.warnings.length === 0 ? "success" : "warning";
  if (
    result.status === "publication_state_record_failed" ||
    result.status === "publication_stale" ||
    result.status === "submission_changed"
  )
    return "warning";
  return "error";
};

const publishReviewOutcomeFromResult = (
  result: GradingReportPublicationOutcome
): PublishReviewOutcome => ({
  tone: publishReviewOutcomeTone(result),
  message: bulkPublicationResultLabel(result),
  warnings: result.status === "success" ? result.warnings.map(publicationWarningMessage) : []
});

const withoutLoadingGradeDetails = (
  current: Readonly<Record<string, PublishReviewDetailState>>
): Readonly<Record<string, PublishReviewDetailState>> => {
  const entries = Object.entries(current);
  return entries.some(([, detail]) => detail.status === "loading")
    ? Object.fromEntries(entries.filter(([, detail]) => detail.status !== "loading"))
    : current;
};

const scoreSummaryLabel = (grade: Snapshot["grade"]): string =>
  grade.categories.length === 0 && grade.finalScoreOverride === undefined
    ? "No rubric — enter a score manually"
    : `${grade.totalScore} / ${grade.pointsPossible}`;

const reportContentSummaryLabel = (studentSnapshot: Snapshot): string => {
  const commentCount = studentSnapshot.appliedComments.length;
  const adjustmentCount = studentSnapshot.manualAdjustments.length;
  if (commentCount === 0 && adjustmentCount === 0) return "No comments or adjustments yet";
  const parts: string[] = [];
  if (commentCount > 0)
    parts.push(`${commentCount} ${commentCount === 1 ? "comment" : "comments"}`);
  if (adjustmentCount > 0)
    parts.push(`${adjustmentCount} manual ${adjustmentCount === 1 ? "adjustment" : "adjustments"}`);
  return parts.join(" · ");
};

const signedAmount = (amount: number): string => (amount > 0 ? `+${amount}` : String(amount));

const sourceLocationLabel = (location: {
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
}): string =>
  location.startLine === location.endLine
    ? `${location.file}, line ${location.startLine}`
    : `${location.file}, lines ${location.startLine}–${location.endLine}`;

const sourceTargetLabel = (location: CanonicalSourceRange): string =>
  location.startLine === location.endLine
    ? `${location.file}: ${location.startLine}`
    : `${location.file}: ${location.startLine}-${location.endLine}`;

const isGradingShortcutSuppressedTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;
  if (target.closest(".grading-comment-list .grading-delete-comment-confirmation") !== null)
    return true;
  if (target.closest(".grading-source-editor") !== null) return false;
  if (target.closest(".grading-comment-formatting-controls") !== null) return true;
  if (target.closest(".repository-document__find") !== null) return true;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
};

export const GradingWorkspacePage = ({
  request
}: {
  request: GradingWorkspacePrepareRequest;
}): ReactElement => {
  const [preparedResult, setResult] = useState<PreparationResult | null>(null);
  const [preparedRequestKey, setPreparedRequestKey] = useState<string>();
  const [preparationAttempt, setPreparationAttempt] = useState(0);
  const requestKey = gradingWorkspaceRequestKey(request);
  const currentRequestKeyRef = useRef(requestKey);
  currentRequestKeyRef.current = requestKey;
  // Hide the previous assignment before effects run with the new request.
  const result = preparedRequestKey === requestKey ? preparedResult : null;
  const [repositoryUpdateStudentId, setRepositoryUpdateStudentId] = useState<string>();
  const [repositoryUpdateNotice, setRepositoryUpdateNotice] = useState<{
    studentId: string;
    message: string;
  }>();
  const [completionNotice, setCompletionNotice] = useState<string>();
  const [selectedStudentId, setSelectedStudentId] = useState<string>();
  const [studentSort, setStudentSort] = useState(getStudentSort);
  const [studentFilter, setStudentFilter] = useState<StudentFilterId>("to_grade");
  const [source, setSource] = useState<SourceLoadState>({ status: "idle" });
  const [snapshot, setSnapshot] = useState<SnapshotLoadState>({ status: "idle" });
  const [evidence, setEvidence] = useState<EvidenceLoadState>({ status: "idle" });
  const [commitHistory, setCommitHistory] = useState<CommitHistoryLoadState>({ status: "idle" });
  const [workflowRepair, setWorkflowRepair] = useState<WorkflowRepairState>({ status: "idle" });
  const [workflowRepairConfirmation, setWorkflowRepairConfirmation] =
    useState<WorkflowRepairConfirmation>();
  const [workflowRepairRunAfterReplacement, setWorkflowRepairRunAfterReplacement] = useState(true);
  const [workflowRepairNotice, setWorkflowRepairNotice] = useState<WorkflowRepairNotice>();
  const [bulkWorkflowRepairState, setBulkWorkflowRepairState] =
    useState<BulkWorkflowRepairState>("idle");
  const [bulkWorkflowRepairConfirmation, setBulkWorkflowRepairConfirmation] = useState(false);
  const [bulkWorkflowRepairResult, setBulkWorkflowRepairResult] =
    useState<GradingBulkWorkflowRepairResult>();
  const [libraryReadRevision, setLibraryReadRevision] = useState<string>();
  const [commentLibrary, setCommentLibrary] = useState<CommentLibraryLoadState>({
    status: "loading"
  });
  const [recentCommentIds, setRecentCommentIds] = useState<readonly string[]>([]);
  const [sourceNavigation, setSourceNavigation] = useState<{
    studentId: string;
    target: CanonicalSourceRange;
    source: SourceLoadState;
  }>();
  const [commentSearch, setCommentSearch] = useState("");
  const [selectedCommentTags, setSelectedCommentTags] = useState<readonly string[]>([]);
  const [commentWorkspaceMode, setCommentWorkspaceMode] = useState<
    GradingCommentWorkspaceMode | undefined
  >();
  const [libraryEditor, setLibraryEditor] = useState<LibraryEditorState>();
  const [promotedCommentIds, setPromotedCommentIds] = useState<ReadonlySet<string>>(new Set());
  const [libraryDeleteConfirmation, setLibraryDeleteConfirmation] = useState<ReusableComment>();
  const [libraryMutationPending, setLibraryMutationPending] = useState(false);
  const [libraryMutationMessage, setLibraryMutationMessage] = useState<string>();
  const [canonicalSourceTarget, setCanonicalSourceTarget] = useState<CanonicalSourceRange>();
  const [commentEditor, setCommentEditor] = useState<CommentEditorState>();
  const [deleteConfirmation, setDeleteConfirmation] = useState<DeleteCommentConfirmation>();
  const [manualAdjustmentEditor, setManualAdjustmentEditor] =
    useState<ManualAdjustmentEditorState>();
  const [deleteManualAdjustmentConfirmation, setDeleteManualAdjustmentConfirmation] =
    useState<DeleteManualAdjustmentConfirmation>();
  const [markCompleteConfirmation, setMarkCompleteConfirmation] =
    useState<MarkCompleteConfirmation>();
  const [reportPublicationConfirmation, setReportPublicationConfirmation] =
    useState<ReportPublicationConfirmation>();
  const [reportPublicationStudentId, setReportPublicationStudentId] = useState<string>();
  const [reportPublicationNotice, setReportPublicationNotice] = useState<ReportPublicationNotice>();
  const [discardDraftConfirmation, setDiscardDraftConfirmation] =
    useState<DiscardDraftConfirmation>();
  const { message: toastMessage, showToast } = useToast();
  const [reportPreview, setReportPreview] = useState<ReportPreviewState>({ status: "idle" });
  const [publishReviewFinished, setPublishReviewFinished] = useState(false);
  const [publishReviewOpen, setPublishReviewOpen] = useState(false);
  const gradedSummaryOpenRef = useRef(false);
  gradedSummaryOpenRef.current = studentFilter === "graded";
  const [publishReviewSelectedIds, setPublishReviewSelectedIds] = useState<readonly string[]>([]);
  const [publishReviewDetails, setPublishReviewDetails] = useState<
    Readonly<Record<string, PublishReviewDetailState>>
  >({});
  const [publishReviewProgress, setPublishReviewProgress] =
    useState<GradingBulkReportPublicationProgress>();
  const [publishReviewIncrementalOutcomes, setPublishReviewIncrementalOutcomes] = useState<
    Readonly<Record<string, PublishReviewOutcome>>
  >({});
  const publicationProgressCleanup = useRef<(() => void) | undefined>(undefined);
  const publicationRunId = useRef<string | undefined>(undefined);
  // Keep canonical ordering stable while authoritative status refreshes regroup this run.
  const [publicationSort, setPublicationSort] = useState<typeof studentSort>();
  const [publishReviewRunning, setPublishReviewRunning] = useState(false);
  const [publishReviewResults, setPublishReviewResults] =
    useState<BulkPublishGradingStudentReportsResult["results"]>();
  const [publishReviewRefreshFailedStudentIds, setPublishReviewRefreshFailedStudentIds] = useState<
    readonly string[]
  >([]);
  const [gradingMutationError, setGradingMutationError] = useState<string>();
  const [gradingMutationStudentId, setGradingMutationStudentId] = useState<string>();
  const [studentStatusOverrides, setStudentStatusOverrides] = useState<
    Readonly<Record<string, string>>
  >({});
  const [viewStateWarnings, setViewStateWarnings] = useState<Readonly<Record<string, string>>>({});
  const [evidencePanelOpen, setEvidencePanelOpen] = useState(false);
  const [evidenceFocusRequest, setEvidenceFocusRequest] = useState<GradingEvidenceFocusRequest>();
  const [cheatSheetOpen, setCheatSheetOpen] = useState(false);
  const filterPillsContainerRef = useRef<HTMLDivElement>(null);
  const selectedStudentRowRef = useRef<HTMLButtonElement>(null);
  const completionFocusRequest = useRef<{ studentId: string; revision: number } | undefined>(
    undefined
  );
  const evidencePanelPriorFocusRef = useRef<HTMLElement | null>(null);
  const commentEditorBaseline = useRef<CommentEditorState | undefined>(undefined);
  const commentEditorBaselineSourceTarget = useRef<CanonicalSourceRange | undefined>(undefined);
  const manualAdjustmentEditorBaseline = useRef<ManualAdjustmentEditorState | undefined>(undefined);
  const sourceRequestGeneration = useRef(0);
  const sourceRevisionMismatchRef = useRef(false);
  const snapshotRequestGeneration = useRef(0);
  const evidenceRequestGeneration = useRef(0);
  const commitHistoryRequestGeneration = useRef(0);
  const workflowRepairRequestGeneration = useRef(0);
  const reportPublicationRequestGeneration = useRef(0);
  const reportPreviewRequestGeneration = useRef(0);
  const bulkPublicationRequestGeneration = useRef(0);
  const publishReviewDetailGeneration = useRef(0);
  const publishReviewDetailRequestGenerations = useRef(new Map<string, number>());
  const publishReviewOpenRef = useRef(false);
  useEffect(() => {
    setPublishReviewProgress(undefined);
    setPublishReviewIncrementalOutcomes({});
    setPublishReviewRunning(false);
    setPublicationSort(undefined);
    setPublishReviewOpen(false);
    publishReviewOpenRef.current = false;
    return () => {
      publicationRunId.current = undefined;
      publicationProgressCleanup.current?.();
      publicationProgressCleanup.current = undefined;
      bulkPublicationRequestGeneration.current += 1;
    };
  }, [request.courseFolderId, request.courseFolderPath, request.termCode, request.assignmentSlug]);
  const selected =
    isReady(result) && selectedStudentId !== undefined
      ? result.students.findIndex((candidate) => candidate.studentId === selectedStudentId)
      : 0;
  const currentStudentId = isReady(result) ? result.students[selected]?.studentId : undefined;
  const currentStudentIdRef = useRef<string | undefined>(currentStudentId);
  const selectionTiming = useRef<
    { studentId: string; started: number; recorded: Set<string> } | undefined
  >(undefined);
  const beginSelectionTiming = (studentId: string | undefined): void => {
    if (studentId !== undefined)
      selectionTiming.current = { studentId, started: performance.now(), recorded: new Set() };
  };
  useEffect(() => {
    const timing = selectionTiming.current;
    if (timing === undefined || timing.studentId !== currentStudentId) return;
    const record = (stage: string): void => {
      if (timing.recorded.has(stage)) return;
      timing.recorded.add(stage);
      const name = `graider.student-switch.${stage}`;
      performance.clearMeasures(name);
      performance.measure(name, { start: timing.started, end: performance.now() });
    };
    record("selection");
    if (snapshot.status === "success" && snapshot.snapshot.studentId === currentStudentId)
      record("snapshot");
    if (source.status === "success" && source.source.studentId === currentStudentId)
      record("source-visible");
  }, [currentStudentId, snapshot, source]);
  const pendingViewStateSaves = useRef(new Map<string, GradingEditorViewState>());
  const autosaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const viewStateSavePromises = useRef(new Map<string, Promise<void>>());
  const gradingMutationStudents = useRef(new Set<string>());
  const gradingMutationBlockedStudents = useRef(new Set<string>());
  const autosaveBlockedStudents = useRef(new Set<string>());
  const mounted = useRef(true);
  const selectionRevision = useRef(0);
  if (currentStudentIdRef.current !== currentStudentId) selectionRevision.current += 1;
  currentStudentIdRef.current = currentStudentId;

  useEffect(() => {
    const pending = completionFocusRequest.current;
    completionFocusRequest.current = undefined;
    if (pending?.studentId === currentStudentId && pending?.revision === selectionRevision.current)
      selectedStudentRowRef.current?.focus();
  }, [currentStudentId]);

  const setStudentWarning = useCallback((studentId: string, message?: string): void => {
    if (!mounted.current) return;
    setViewStateWarnings((current) => {
      if (message === undefined) {
        if (!(studentId in current)) return current;
        const next = { ...current };
        delete next[studentId];
        return next;
      }
      return current[studentId] === message ? current : { ...current, [studentId]: message };
    });
  }, []);

  const cancelPendingForStudent = useCallback((studentId: string): void => {
    pendingViewStateSaves.current.delete(studentId);
    const timer = autosaveTimers.current.get(studentId);
    if (timer !== undefined) clearTimeout(timer);
    autosaveTimers.current.delete(studentId);
  }, []);

  const persistViewState = useCallback(
    (pending: PendingViewStateSave): Promise<void> => {
      if (autosaveBlockedStudents.current.has(pending.studentId)) return Promise.resolve();
      const operation = window.graiderUI
        .saveGradingStudentViewState({
          courseFolderId: request.courseFolderId,
          courseFolderPath: request.courseFolderPath,
          termCode: request.termCode,
          assignmentSlug: request.assignmentSlug,
          studentId: pending.studentId,
          viewState: pending.viewState
        })
        .then((saveResult) => {
          if (saveResult.status === "success") {
            setStudentWarning(pending.studentId);
            return;
          }
          if (saveResult.status === "submission_changed") {
            autosaveBlockedStudents.current.add(pending.studentId);
            gradingMutationBlockedStudents.current.add(pending.studentId);
            cancelPendingForStudent(pending.studentId);
          }
          setStudentWarning(pending.studentId, viewStateFailureMessage(saveResult));
        })
        .catch(() => {
          setStudentWarning(
            pending.studentId,
            "Editor position could not be saved safely. The source viewer remains read-only."
          );
        });
      viewStateSavePromises.current.set(pending.studentId, operation);
      void operation.finally(() => {
        if (viewStateSavePromises.current.get(pending.studentId) === operation)
          viewStateSavePromises.current.delete(pending.studentId);
      });
      return operation;
    },
    [
      cancelPendingForStudent,
      request.assignmentSlug,
      request.courseFolderId,
      request.courseFolderPath,
      request.termCode,
      setStudentWarning
    ]
  );

  const flushPendingViewState = useCallback(
    async (studentId?: string, forceDuringGradingMutation = false): Promise<void> => {
      const studentIds =
        studentId === undefined
          ? [
              ...new Set([
                ...pendingViewStateSaves.current.keys(),
                ...autosaveTimers.current.keys()
              ])
            ]
          : [studentId];
      await Promise.all(
        studentIds.map(async (pendingStudentId) => {
          const timer = autosaveTimers.current.get(pendingStudentId);
          if (timer !== undefined) clearTimeout(timer);
          autosaveTimers.current.delete(pendingStudentId);
          const inFlight = viewStateSavePromises.current.get(pendingStudentId);
          if (inFlight !== undefined) await inFlight;
          const pending = pendingViewStateSaves.current.get(pendingStudentId);
          if (
            pending !== undefined &&
            (forceDuringGradingMutation || !gradingMutationStudents.current.has(pendingStudentId))
          ) {
            pendingViewStateSaves.current.delete(pendingStudentId);
            await persistViewState({ studentId: pendingStudentId, viewState: pending });
          }
        })
      );
    },
    [persistViewState]
  );

  const scheduleViewStateSave = useCallback(
    (studentId: string, viewState: GradingEditorViewState): void => {
      if (
        currentStudentIdRef.current !== studentId ||
        autosaveBlockedStudents.current.has(studentId)
      )
        return;
      pendingViewStateSaves.current.set(studentId, viewState);
      const existingTimer = autosaveTimers.current.get(studentId);
      if (existingTimer !== undefined) clearTimeout(existingTimer);
      autosaveTimers.current.delete(studentId);
      if (gradingMutationStudents.current.has(studentId)) return;
      const timer = setTimeout(() => {
        autosaveTimers.current.delete(studentId);
        const pending = pendingViewStateSaves.current.get(studentId);
        pendingViewStateSaves.current.delete(studentId);
        if (pending !== undefined) void persistViewState({ studentId, viewState: pending });
      }, VIEW_STATE_AUTOSAVE_DEBOUNCE_MS);
      autosaveTimers.current.set(studentId, timer);
    },
    [persistViewState]
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void flushPendingViewState();
    };
  }, [flushPendingViewState]);

  useEffect(() => {
    let active = true;
    publishReviewDetailGeneration.current += 1;
    publishReviewDetailRequestGenerations.current.clear();
    setPublishReviewDetails({});
    setPreparedRequestKey(requestKey);
    setResult(null);
    setSelectedStudentId(undefined);
    void prepareGradingWorkspace(request)
      .then((value) => {
        if (active) {
          const prepared = value as PreparationResult;
          const students = isReady(prepared)
            ? sortGradingStudents(
                prepared.students.map((student, index) => ({
                  student,
                  index,
                  status: student.gradingStatus
                })),
                getStudentSort()
              )
            : [];
          const initialStudent =
            students.find((entry) => UNGRADED_STATUSES.includes(entry.status)) ?? students[0];
          setSelectedStudentId(initialStudent?.student.studentId);
          setStudentStatusOverrides({});
          setResult(prepared);
        }
      })
      .catch(() => {
        if (active) setResult({ status: "preparation_failed" });
      });
    return () => {
      active = false;
    };
  }, [requestKey, preparationAttempt]);

  useEffect(() => {
    let active = true;
    setCommentLibrary({ status: "loading" });
    setCommentSearch("");
    setSelectedCommentTags([]);
    const loadLibrary = window.graiderUI.loadGradingCommentLibrary;
    if (loadLibrary === undefined) {
      setCommentLibrary({
        status: "failure",
        message: "The shared comment library is unavailable."
      });
      return () => {
        active = false;
      };
    }
    void loadLibrary({ courseFolderId: request.courseFolderId, termCode: request.termCode })
      .then((value) => {
        if (!active) return;
        if (value.status === "success" && "comments" in value) {
          setLibraryReadRevision(value.courseReadRevision);
          setCommentLibrary({ status: "success", comments: value.comments });
          setRecentCommentIds(value.recentCommentIds ?? []);
          return;
        }
        setCommentLibrary({ status: "failure", message: commentLibraryLoadFailureMessage(value) });
      })
      .catch(() => {
        if (active)
          setCommentLibrary({
            status: "failure",
            message: "The shared comment library could not be loaded safely."
          });
      });
    return () => {
      active = false;
    };
  }, [request.courseFolderId, request.termCode]);

  const selectedStudent = isReady(result) ? result.students[selected] : undefined;

  useEffect(() => {
    workflowRepairRequestGeneration.current += 1;
    setWorkflowRepair({ status: "idle" });
    setWorkflowRepairConfirmation(undefined);
    setWorkflowRepairNotice(undefined);
  }, [
    currentStudentId,
    request.courseFolderId,
    request.courseFolderPath,
    request.termCode,
    request.assignmentSlug
  ]);

  const checkWorkflowRepair = (): void => {
    const generation = workflowRepairRequestGeneration.current + 1;
    workflowRepairRequestGeneration.current = generation;
    setWorkflowRepairConfirmation(undefined);
    setWorkflowRepairNotice(undefined);
    if (!isReady(result) || selectedStudent === undefined) {
      setWorkflowRepair({ status: "idle" });
      return;
    }
    const studentId = selectedStudent.studentId;
    const repair = window.graiderUI.repairGradingStudentWorkflow;
    if (repair === undefined) {
      setWorkflowRepair({
        status: "unavailable",
        studentId,
        message: "Workflow repair is unavailable in this application build."
      });
      return;
    }
    setWorkflowRepair({ status: "loading", studentId });
    void repair({
      courseFolderId: request.courseFolderId,
      courseFolderPath: request.courseFolderPath,
      termCode: request.termCode,
      assignmentSlug: request.assignmentSlug,
      studentId,
      confirmed: false,
      // Availability is installation-only, so a missing grading-state SHA
      // must not hide the intentional replacement escape hatch.
      runAfterReplacement: false
    })
      .then((value) => {
        if (
          !mounted.current ||
          workflowRepairRequestGeneration.current !== generation ||
          currentStudentIdRef.current !== studentId
        )
          return;
        if (value.status === "ready" && value.studentId === studentId) {
          setWorkflowRepairRunAfterReplacement(true);
          setWorkflowRepairConfirmation({
            studentId,
            repositoryFullName: value.repositoryFullName
          });
        }
        setWorkflowRepair(
          value.status === "ready" && value.studentId === studentId
            ? {
                status: "ready",
                studentId,
                repositoryFullName: value.repositoryFullName
              }
            : {
                status: "unavailable",
                studentId,
                message: workflowRepairUnavailableMessage(value.status)
              }
        );
      })
      .catch(() => {
        if (
          workflowRepairRequestGeneration.current === generation &&
          currentStudentIdRef.current === studentId
        )
          setWorkflowRepair({
            status: "unavailable",
            studentId,
            message: "Workflow repair availability could not be checked safely."
          });
      });
  };

  const confirmWorkflowRepair = async (): Promise<void> => {
    const confirmation = workflowRepairConfirmation;
    const repair = window.graiderUI.repairGradingStudentWorkflow;
    if (
      confirmation === undefined ||
      repair === undefined ||
      confirmation.studentId !== currentStudentIdRef.current
    ) {
      // Stale, or the repair API is unavailable. Both are unreachable in
      // practice today -- this modal only opens once openWorkflowRepairConfirmation
      // has already confirmed workflowRepair.status is "ready", which itself
      // requires repair !== undefined, and window.graiderUI does not change
      // mid-session -- but the guard stays as defence in depth. See
      // confirmPublishReport's identical stale case above for why this
      // closes without a notice: workflowRepairNotice is scoped to a
      // student id the user may no longer be viewing.
      setWorkflowRepairConfirmation(undefined);
      return;
    }
    const generation = workflowRepairRequestGeneration.current + 1;
    workflowRepairRequestGeneration.current = generation;
    setWorkflowRepair({ status: "running", ...confirmation });
    setWorkflowRepairNotice(undefined);
    let value: GradingStudentWorkflowRepairResult;
    try {
      value = await repair({
        courseFolderId: request.courseFolderId,
        courseFolderPath: request.courseFolderPath,
        termCode: request.termCode,
        assignmentSlug: request.assignmentSlug,
        studentId: confirmation.studentId,
        confirmed: true,
        runAfterReplacement: workflowRepairRunAfterReplacement
      });
    } catch {
      if (
        mounted.current &&
        workflowRepairRequestGeneration.current === generation &&
        currentStudentIdRef.current === confirmation.studentId
      ) {
        setWorkflowRepairConfirmation(undefined);
        setWorkflowRepairNotice({
          studentId: confirmation.studentId,
          tone: "error",
          message: "Workflow repair could not be completed safely."
        });
        setWorkflowRepair({ status: "ready", ...confirmation });
      }
      return;
    }
    if (
      !mounted.current ||
      workflowRepairRequestGeneration.current !== generation ||
      currentStudentIdRef.current !== confirmation.studentId
    )
      return;
    setWorkflowRepairConfirmation(undefined);
    if (value.status === "success" && value.studentId === confirmation.studentId) {
      setWorkflowRepairNotice(workflowRepairResultNotice(value));
      setWorkflowRepair({
        status: "ready",
        studentId: confirmation.studentId,
        repositoryFullName: value.result.repository.fullName
      });
      return;
    }
    setWorkflowRepairNotice({
      studentId: confirmation.studentId,
      tone: "error",
      message: workflowRepairUnavailableMessage(value.status)
    });
    setWorkflowRepair({
      status: "unavailable",
      studentId: confirmation.studentId,
      message: workflowRepairUnavailableMessage(value.status)
    });
  };

  const confirmBulkWorkflowRepair = async (): Promise<void> => {
    const repair = window.graiderUI.repairGradingAssignmentWorkflows;
    if (repair === undefined) return;
    setBulkWorkflowRepairState("running");
    setBulkWorkflowRepairConfirmation(false);
    try {
      setBulkWorkflowRepairResult(
        await repair({
          courseFolderId: request.courseFolderId,
          courseFolderPath: request.courseFolderPath,
          termCode: request.termCode,
          assignmentSlug: request.assignmentSlug,
          confirmed: true
        })
      );
    } finally {
      if (mounted.current) setBulkWorkflowRepairState("idle");
    }
  };
  const orderedSubmissions = useMemo(
    () =>
      isReady(result)
        ? sortGradingStudents(
            result.students.map((candidate, index) => ({
              student: candidate,
              index,
              status: effectiveGradingStatus(
                studentStatusOverrides,
                candidate.studentId,
                candidate.gradingStatus
              )
            })),
            publicationSort ?? studentSort
          )
        : [],
    [result, studentStatusOverrides, studentSort, publicationSort]
  );
  const latestOrderedSubmissions = useRef(orderedSubmissions);
  latestOrderedSubmissions.current = orderedSubmissions;
  const completeStudentIds = useMemo(
    () =>
      orderedSubmissions
        .filter((entry) => entry.status === "complete")
        .map((entry) => entry.student.studentId),
    [orderedSubmissions]
  );
  const publishReviewReadyEntries = useMemo(
    () =>
      orderedSubmissions
        .filter((entry) => entry.status === "complete")
        .map((entry) => ({ studentId: entry.student.studentId, section: entry.student.section })),
    [orderedSubmissions]
  );
  const publishReviewPublishedEntries = useMemo(
    () =>
      orderedSubmissions
        .filter((entry) => entry.status === "published")
        .map((entry) => ({ studentId: entry.student.studentId, section: entry.student.section })),
    [orderedSubmissions]
  );
  const toGradeCount = orderedSubmissions.filter((entry) =>
    UNGRADED_STATUSES.includes(entry.status)
  ).length;
  const gradedOnlyCount = orderedSubmissions.filter((entry) => entry.status === "complete").length;
  const publishedCount = orderedSubmissions.filter((entry) => entry.status === "published").length;
  const allStudentsCount = orderedSubmissions.length;
  const gradedOrPublishedCount = gradedOnlyCount + publishedCount;
  const orderedVisibleSubmissions = useMemo(
    () =>
      orderedSubmissions.filter((entry) => {
        if (studentFilter === "all") return true;
        if (studentFilter === "to_grade") return UNGRADED_STATUSES.includes(entry.status);
        if (studentFilter === "graded") return entry.status === "complete";
        return entry.status === "published";
      }),
    [orderedSubmissions, studentFilter]
  );
  const nextStudentNeedingGradingIndex = useMemo(() => {
    const position = orderedSubmissions.findIndex((entry) => entry.index === selected);
    const searchOrder = [
      ...orderedSubmissions.slice(position + 1),
      ...orderedSubmissions.slice(0, position)
    ];
    return searchOrder.find((entry) => UNGRADED_STATUSES.includes(entry.status))?.index;
  }, [orderedSubmissions, selected]);
  const loadEvidence = useCallback(
    async (studentId: string): Promise<void> => {
      const generation = evidenceRequestGeneration.current + 1;
      evidenceRequestGeneration.current = generation;
      setEvidence({ status: "loading", studentId });
      const loader = window.graiderUI.loadGradingStudentEvidence;
      if (loader === undefined) {
        setEvidence({ status: "not_applicable" });
        return;
      }
      try {
        const value: GradingStudentEvidenceResult = await loader({
          courseFolderId: request.courseFolderId,
          courseFolderPath: request.courseFolderPath,
          termCode: request.termCode,
          assignmentSlug: request.assignmentSlug,
          studentId
        });
        if (
          !mounted.current ||
          evidenceRequestGeneration.current !== generation ||
          currentStudentIdRef.current !== studentId
        )
          return;
        setEvidence(evidenceResultToLoadState(value, studentId));
      } catch {
        if (
          !mounted.current ||
          evidenceRequestGeneration.current !== generation ||
          currentStudentIdRef.current !== studentId
        )
          return;
        setEvidence({
          status: "message",
          studentId,
          message: "Automated evidence could not be trusted or read. You can continue grading.",
          tone: "warning"
        });
      }
    },
    [request.assignmentSlug, request.courseFolderId, request.courseFolderPath, request.termCode]
  );

  useEffect(() => {
    evidenceRequestGeneration.current += 1;
    setEvidence(
      !isReady(result) || selectedStudent === undefined
        ? { status: "idle" }
        : { status: "unrequested", studentId: selectedStudent.studentId }
    );
  }, [result, selectedStudent]);

  useEffect(() => {
    const generation = commitHistoryRequestGeneration.current + 1;
    commitHistoryRequestGeneration.current = generation;
    if (!isReady(result) || selectedStudent === undefined) {
      setCommitHistory({ status: "idle" });
      return;
    }
    const studentId = selectedStudent.studentId;
    setCommitHistory({ status: "loading", studentId });
    const loader = window.graiderUI.loadGradingStudentCommitHistory;
    if (loader === undefined) {
      setCommitHistory({ status: "idle" });
      return;
    }
    void loader({
      courseFolderId: request.courseFolderId,
      courseFolderPath: request.courseFolderPath,
      termCode: request.termCode,
      assignmentSlug: request.assignmentSlug,
      studentId
    })
      .then((value: GradingStudentCommitHistoryResult) => {
        if (
          !mounted.current ||
          commitHistoryRequestGeneration.current !== generation ||
          currentStudentIdRef.current !== studentId
        )
          return;
        setCommitHistory(commitHistoryResultToLoadState(value, studentId));
      })
      .catch(() => {
        if (
          !mounted.current ||
          commitHistoryRequestGeneration.current !== generation ||
          currentStudentIdRef.current !== studentId
        )
          return;
        setCommitHistory({
          status: "message",
          studentId,
          message: "Commit history could not be loaded safely.",
          tone: "warning"
        });
      });
  }, [
    request.assignmentSlug,
    request.courseFolderId,
    request.courseFolderPath,
    request.termCode,
    result,
    selectedStudent
  ]);

  useEffect(() => {
    const generation = snapshotRequestGeneration.current + 1;
    snapshotRequestGeneration.current = generation;
    if (!isReady(result) || selectedStudent === undefined) {
      setSnapshot({ status: "idle" });
      return;
    }
    const studentId = selectedStudent.studentId;
    setSnapshot({ status: "loading", studentId });
    const loadSnapshot = window.graiderUI.loadGradingStudentSnapshot;
    if (loadSnapshot === undefined) {
      setSnapshot({
        status: "failure",
        studentId,
        message: "Grading details are unavailable."
      });
      return;
    }
    void loadSnapshot({
      snapshotPurpose: "selected-student",
      courseFolderId: request.courseFolderId,
      courseFolderPath: request.courseFolderPath,
      termCode: request.termCode,
      assignmentSlug: request.assignmentSlug,
      studentId
    })
      .then((value) => {
        if (snapshotRequestGeneration.current !== generation) return;
        if (value.status === "success" && value.studentId === studentId) {
          if (!sourceRevisionMismatchRef.current)
            gradingMutationBlockedStudents.current.delete(studentId);
          setSnapshot({ status: "success", snapshot: value });
          setStudentStatusOverrides((current) =>
            current[studentId] === value.gradingStatus
              ? current
              : { ...current, [studentId]: value.gradingStatus }
          );
          return;
        }
        if (value.status === "submission_changed") {
          gradingMutationBlockedStudents.current.add(studentId);
          autosaveBlockedStudents.current.add(studentId);
          cancelPendingForStudent(studentId);
        }
        setSnapshot({
          status: "failure",
          studentId,
          message: snapshotFailureMessage(value)
        });
      })
      .catch(() => {
        if (snapshotRequestGeneration.current !== generation) return;
        setSnapshot({
          status: "failure",
          studentId,
          message: "Grading details could not be loaded safely."
        });
      });
  }, [
    cancelPendingForStudent,
    request.assignmentSlug,
    request.courseFolderId,
    request.courseFolderPath,
    request.termCode,
    result,
    selectedStudent
  ]);

  useEffect(() => {
    setCompletionNotice(undefined);
    setCanonicalSourceTarget(undefined);
    setCommentEditor(undefined);
    commentEditorBaseline.current = undefined;
    commentEditorBaselineSourceTarget.current = undefined;
    setDeleteConfirmation(undefined);
    setManualAdjustmentEditor(undefined);
    manualAdjustmentEditorBaseline.current = undefined;
    setDeleteManualAdjustmentConfirmation(undefined);
    setMarkCompleteConfirmation(undefined);
    setReportPublicationConfirmation(undefined);
    setReportPublicationNotice(undefined);
    setDiscardDraftConfirmation(undefined);
    reportPublicationRequestGeneration.current += 1;
    reportPreviewRequestGeneration.current += 1;
    setReportPreview({ status: "idle" });
    setGradingMutationError(undefined);
    evidencePanelPriorFocusRef.current = null;
  }, [currentStudentId]);

  useEffect(() => {
    const generation = sourceRequestGeneration.current + 1;
    sourceRequestGeneration.current = generation;
    sourceRevisionMismatchRef.current = false;
    if (!isReady(result) || selectedStudent === undefined) {
      setSource({ status: "idle" });
      return;
    }
    setSource({ status: "loading", studentId: selectedStudent.studentId });
    const identity = {
      courseFolderId: request.courseFolderId,
      courseFolderPath: request.courseFolderPath,
      termCode: request.termCode,
      assignmentSlug: request.assignmentSlug,
      studentId: selectedStudent.studentId
    };
    // Start both local reads together; mount the editor only with restored state.
    // Convert rejection immediately so a slow source cannot leave it unhandled.
    const pendingViewState = window.graiderUI.loadGradingStudentViewState(identity).then(
      (value) => ({ value }),
      () => ({ value: undefined })
    );
    void window.graiderUI
      .loadGradingStudentSource(identity)
      .then(async (value) => {
        if (sourceRequestGeneration.current !== generation) return;
        if (!isGradingStudentSourceDto(value) || value.studentId !== selectedStudent.studentId) {
          setSource({
            status: "failure",
            studentId: selectedStudent.studentId,
            message: sourceFailureMessage(value)
          });
          return;
        }
        let viewStateResult: GradingStudentViewStateResult;
        try {
          const restored = await pendingViewState;
          if (restored.value === undefined) throw new Error("View state unavailable");
          viewStateResult = restored.value;
        } catch {
          if (sourceRequestGeneration.current !== generation) return;
          setStudentWarning(
            selectedStudent.studentId,
            "Editor position could not be loaded safely. The source viewer remains read-only."
          );
          setSource({
            status: "success",
            source: value,
            initialViewState: null,
            autosaveEnabled: false
          });
          return;
        }
        if (sourceRequestGeneration.current !== generation) return;
        if (
          viewStateResult.status === "success" &&
          value.documentRevision !== undefined &&
          value.documentRevision !== viewStateResult.submissionCommitSha
        ) {
          sourceRevisionMismatchRef.current = true;
          autosaveBlockedStudents.current.add(selectedStudent.studentId);
          gradingMutationBlockedStudents.current.add(selectedStudent.studentId);
          cancelPendingForStudent(selectedStudent.studentId);
          setStudentWarning(selectedStudent.studentId, snapshotSubmissionChangedWarning);
          setSource({
            status: "success",
            source: value,
            initialViewState: null,
            autosaveEnabled: false
          });
          return;
        }
        if (
          viewStateResult.status === "success" &&
          viewStateResult.studentId === selectedStudent.studentId
        ) {
          autosaveBlockedStudents.current.delete(selectedStudent.studentId);
          setStudentWarning(selectedStudent.studentId);
          setSource({
            status: "success",
            source: value,
            initialViewState: viewStateResult.viewState,
            autosaveEnabled: true
          });
          return;
        }
        if (viewStateResult.status === "submission_changed") {
          autosaveBlockedStudents.current.add(selectedStudent.studentId);
          gradingMutationBlockedStudents.current.add(selectedStudent.studentId);
          cancelPendingForStudent(selectedStudent.studentId);
        }
        setStudentWarning(selectedStudent.studentId, viewStateFailureMessage(viewStateResult));
        setSource({
          status: "success",
          source: value,
          initialViewState: null,
          autosaveEnabled: false
        });
      })
      .catch(() => {
        if (sourceRequestGeneration.current !== generation) return;
        setSource({
          status: "failure",
          studentId: selectedStudent.studentId,
          message: "Student source could not be loaded."
        });
      });
  }, [
    cancelPendingForStudent,
    request.assignmentSlug,
    request.courseFolderId,
    request.courseFolderPath,
    request.termCode,
    result,
    selectedStudent,
    setStudentWarning
  ]);
  const availableCommentTags = useMemo(
    () =>
      commentLibrary.status === "success" ? listReusableCommentTags(commentLibrary.comments) : [],
    [commentLibrary]
  );
  const matchingComments = useMemo(
    () =>
      commentLibrary.status === "success"
        ? filterReusableComments(commentLibrary.comments, commentSearch, selectedCommentTags)
        : [],
    [commentLibrary, commentSearch, selectedCommentTags]
  );
  const updateLibraryComments = (
    update: (comments: readonly ReusableComment[]) => readonly ReusableComment[]
  ): void => {
    setCommentLibrary((current) =>
      current.status === "success"
        ? { status: "success", comments: update(current.comments) }
        : current
    );
  };
  const saveLibraryEditor = async (value: ReusableCommentEditorValue): Promise<void> => {
    const editor = libraryEditor;
    if (editor === undefined || libraryMutationPending) return;
    const promotion = editor.operation === "create" ? editor.promotion : undefined;
    if (
      editor.operation === "create" &&
      window.graiderUI.createGradingLibraryComment === undefined
    ) {
      setLibraryMutationMessage("The shared comment library is unavailable.");
      return;
    }
    if (editor.operation === "edit" && window.graiderUI.editGradingLibraryComment === undefined) {
      setLibraryMutationMessage("The shared comment library is unavailable.");
      return;
    }
    setLibraryMutationPending(true);
    setLibraryMutationMessage(undefined);
    try {
      const result =
        editor.operation === "create"
          ? await window.graiderUI.createGradingLibraryComment!({
              ...(libraryReadRevision ? { expectedCourseRevision: libraryReadRevision } : {}),
              courseFolderId: request.courseFolderId,
              termCode: request.termCode,
              comment: value
            })
          : await window.graiderUI.editGradingLibraryComment!({
              ...(libraryReadRevision ? { expectedCourseRevision: libraryReadRevision } : {}),
              courseFolderId: request.courseFolderId,
              termCode: request.termCode,
              commentId: editor.commentId,
              replacement: value
            });
      if (result.status !== "success" || !("comment" in result)) {
        setLibraryMutationMessage(commentLibraryMutationFailureMessage(result));
      } else {
        setLibraryReadRevision(result.courseReadRevision);
        updateLibraryComments((comments) =>
          updateReusableCommentList(comments, editor.operation, result.comment)
        );
        setLibraryEditor(undefined);
        if (promotion !== undefined)
          setPromotedCommentIds((current) => new Set([...current, promotion.appliedCommentId]));

        const warning = commentLibraryPublicationWarning(result);
        if (warning === undefined)
          showToast(
            promotion === undefined
              ? editor.operation === "create"
                ? "Reusable comment created."
                : "Reusable comment updated."
              : "Comment saved to course library."
          );
        else if (promotion === undefined) setLibraryMutationMessage(warning);
        else showToast(warning);
        if (promotion !== undefined) setCommentWorkspaceMode(undefined);
      }
    } catch {
      setLibraryMutationMessage("The reusable comment could not be saved safely.");
    } finally {
      if (mounted.current) setLibraryMutationPending(false);
    }
  };
  const deleteLibraryComment = async (): Promise<void> => {
    const comment = libraryDeleteConfirmation;
    const remove = window.graiderUI.deleteGradingLibraryComment;
    if (comment === undefined || remove === undefined || libraryMutationPending) return;
    setLibraryMutationPending(true);
    setLibraryMutationMessage(undefined);
    try {
      const result = await remove({
        courseFolderId: request.courseFolderId,
        termCode: request.termCode,
        commentId: comment.id,
        ...(libraryReadRevision ? { expectedCourseRevision: libraryReadRevision } : {})
      });
      if (result.status !== "success")
        setLibraryMutationMessage(commentLibraryMutationFailureMessage(result));
      else {
        setLibraryReadRevision(result.courseReadRevision);
        updateLibraryComments((comments) => updateReusableCommentList(comments, "delete", comment));
        setLibraryDeleteConfirmation(undefined);
        const warning = commentLibraryPublicationWarning(result);
        if (warning === undefined) showToast("Reusable comment deleted.");
        else setLibraryMutationMessage(warning);
      }
    } catch {
      setLibraryMutationMessage("The reusable comment could not be deleted safely.");
    } finally {
      if (mounted.current) setLibraryMutationPending(false);
    }
  };
  const sourceAnnotations = useMemo<readonly GradingSourceAnnotation[]>(() => {
    if (snapshot.status !== "success") return [];
    return snapshot.snapshot.appliedComments.flatMap((comment) => {
      if (comment.sourceLocation === undefined || comment.sourceAnchor?.status === "stale")
        return [];
      const rubricCategoryName = snapshot.snapshot.grade.categories.find(
        (category) => category.id === comment.rubricCategoryId
      )?.name;
      return [
        {
          id: comment.id,
          text: comment.text,
          deduction: comment.deduction,
          ...(rubricCategoryName === undefined ? {} : { rubricCategoryName }),
          sourceLocation: comment.sourceLocation
        }
      ];
    });
  }, [snapshot]);

  // Only one editor or confirmation panel may be open at a time (the sibling-panel
  // invariant): every panel-open path funnels through requestPanelOpen, which
  // closes every other panel first. Switching the selected student is gated the
  // same way through requestStudentSwitch, since the student-switch effect below
  // clears every panel just as silently. The comment and manual-adjustment editors
  // are the only panels that can hold unsaved typed input, so opening anything
  // else, or switching students, while one of them has unsaved changes is routed
  // through a discard prompt instead of silently overwriting or abandoning it.
  // For the comment editor, "unsaved changes" includes re-anchoring an edited
  // comment to different source lines (targetMode / sourceTarget), not just the
  // typed title, text, deduction, and rubric category.
  const commentEditorContentKey = (
    editor: CommentEditorState,
    newCommentSourceTarget: CanonicalSourceRange | undefined
  ): string =>
    JSON.stringify([
      editor.title,
      editor.text,
      editor.deduction,
      editor.rubricCategoryId,
      editor.targetMode,
      editor.operation === "edit" ? editor.sourceTarget : newCommentSourceTarget
    ]);

  const manualAdjustmentEditorContentKey = (editor: ManualAdjustmentEditorState): string =>
    JSON.stringify([editor.rubricCategoryId, editor.amount, editor.note]);

  // A save already in flight for this exact editor is not "unsaved" — the user
  // already committed to saving it, and runGradingMutation resolves it correctly
  // regardless of which student ends up selected by the time it completes.
  const hasUnsavedCommentDraft = (): boolean =>
    commentEditor !== undefined &&
    gradingMutationStudentId !== commentEditor.studentId &&
    commentEditorBaseline.current !== undefined &&
    commentEditorContentKey(commentEditor, canonicalSourceTarget) !==
      commentEditorContentKey(
        commentEditorBaseline.current,
        commentEditorBaselineSourceTarget.current
      );

  const hasUnsavedManualAdjustmentDraft = (): boolean =>
    manualAdjustmentEditor !== undefined &&
    gradingMutationStudentId !== manualAdjustmentEditor.studentId &&
    manualAdjustmentEditorBaseline.current !== undefined &&
    manualAdjustmentEditorContentKey(manualAdjustmentEditor) !==
      manualAdjustmentEditorContentKey(manualAdjustmentEditorBaseline.current);

  const closeAllGradingPanels = (): void => {
    setCommentEditor(undefined);
    commentEditorBaseline.current = undefined;
    commentEditorBaselineSourceTarget.current = undefined;
    setDeleteConfirmation(undefined);
    setManualAdjustmentEditor(undefined);
    manualAdjustmentEditorBaseline.current = undefined;
    setDeleteManualAdjustmentConfirmation(undefined);
    setMarkCompleteConfirmation(undefined);
    setReportPublicationConfirmation(undefined);
    setWorkflowRepairConfirmation(undefined);
    setBulkWorkflowRepairConfirmation(false);
    setGradingMutationError(undefined);
  };

  // Shared by every action that must not silently clobber a dirty draft:
  // opening a different panel and switching the selected student both call
  // this, and only differ in what they do once they're clear to proceed.
  const withDraftGuard = (perform: () => void): void => {
    if (hasUnsavedCommentDraft()) {
      setDiscardDraftConfirmation({ kind: "comment", perform });
      return;
    }
    if (hasUnsavedManualAdjustmentDraft()) {
      setDiscardDraftConfirmation({ kind: "adjustment", perform });
      return;
    }
    perform();
  };

  const requestPanelOpen = (perform: () => void): void =>
    withDraftGuard(() => {
      closeAllGradingPanels();
      perform();
    });

  // Switching students already clears every panel via the effect below once
  // the selection changes, so this only needs to guard against a dirty draft —
  // it does not need to close panels itself the way requestPanelOpen does.
  const requestStudentSwitch = (perform: () => void): void => withDraftGuard(perform);
  const latestStudentSwitch = useRef(requestStudentSwitch);
  latestStudentSwitch.current = requestStudentSwitch;

  const pullLatestChanges = async (studentId: string): Promise<void> => {
    const pull = window.graiderUI.pullLatestGradingStudentChanges;
    if (
      pull === undefined ||
      repositoryUpdateStudentId !== undefined ||
      gradingMutationStudentId !== undefined
    )
      return;
    gradingMutationStudents.current.add(studentId);
    const wasAutosaveBlocked = autosaveBlockedStudents.current.has(studentId);
    const wasGradingBlocked = gradingMutationBlockedStudents.current.has(studentId);
    setRepositoryUpdateStudentId(studentId);
    setGradingMutationStudentId(studentId);
    setRepositoryUpdateNotice(undefined);
    let keepBlocked = false;
    try {
      await flushPendingViewState(studentId, true);
      autosaveBlockedStudents.current.add(studentId);
      gradingMutationBlockedStudents.current.add(studentId);
      const updated = await pull({ ...request, studentId });
      keepBlocked =
        updated.status === "submission_changed" || updated.status === "update_state_record_failed";
      if (!mounted.current || currentRequestKeyRef.current !== requestKey) return;
      setRepositoryUpdateNotice({
        studentId,
        message:
          updated.message ??
          {
            success:
              "Latest changes pulled. Grading work preserved. Automated checks have not been rerun.",
            unchanged: "This repository is already up to date.",
            submission_changed:
              "The repository changed outside Graider. Its expected SHA was preserved. Review the manual changes before continuing.",
            github_auth_unavailable: "GitHub authentication is required to pull latest changes.",
            student_not_accessible:
              "This student is outside your assigned sections. Check faculty access.",
            faculty_identity_required:
              "Set your faculty identity before updating a student repository.",
            no_assigned_sections: "Your faculty identity has no assigned sections in this term.",
            repository_not_recorded: "Download this student repository before pulling changes.",
            repository_unavailable:
              "The recorded local student repository is missing or unavailable. Restore its folder before retrying.",
            registry_error:
              "The local repository registry could not be read. Review your local workspace configuration.",
            grading_state_error:
              "Saved grading state could not be read safely. Restore it before retrying."
          }[updated.status] ??
          "Unable to update this repository safely. Grading work was preserved."
      });
      if (updated.status === "success" || updated.status === "unchanged") {
        publishReviewDetailRequestGenerations.current.set(
          studentId,
          (publishReviewDetailRequestGenerations.current.get(studentId) ?? 0) + 1
        );
        setPublishReviewDetails((current) => {
          const next = { ...current };
          delete next[studentId];
          return next;
        });
        gradingMutationBlockedStudents.current.delete(studentId);
        autosaveBlockedStudents.current.delete(studentId);
        if (currentStudentIdRef.current === studentId) {
          setCanonicalSourceTarget(undefined);
          setReportPreview({ status: "idle" });
          // Refresh the existing readers; none of these dispatch grading workflows.
          setResult((current) => (isReady(current) ? { ...current } : current));
        }
      }
    } catch {
      if (mounted.current)
        setRepositoryUpdateNotice({
          studentId,
          message: "Unable to pull latest changes. Check the repository and GitHub authentication."
        });
    } finally {
      gradingMutationStudents.current.delete(studentId);
      if (!keepBlocked && !wasAutosaveBlocked) autosaveBlockedStudents.current.delete(studentId);
      if (!keepBlocked && !wasGradingBlocked)
        gradingMutationBlockedStudents.current.delete(studentId);
      if (mounted.current) {
        setRepositoryUpdateStudentId(undefined);
        setGradingMutationStudentId(undefined);
      }
    }
  };

  const confirmDiscardDraft = (): void => {
    const pending = discardDraftConfirmation;
    if (pending === undefined) return;
    closeAllGradingPanels();
    pending.perform();
    setDiscardDraftConfirmation(undefined);
  };

  const cancelDiscardDraft = (): void => {
    setDiscardDraftConfirmation(undefined);
  };

  const openApplyEditor = (comment: ReusableComment): void => {
    if (!isReady(result) || selectedStudent === undefined) return;
    const defaultCategory =
      comment.defaultRubricCategoryId !== undefined &&
      result.rubric.some((category) => category.id === comment.defaultRubricCategoryId)
        ? comment.defaultRubricCategoryId
        : "";
    const nextEditor: CommentEditorState = {
      operation: "add",
      studentId: selectedStudent.studentId,
      reusableCommentId: comment.id,
      reusableCommentTitle: comment.title,
      title: comment.title,
      text: comment.text,
      deduction: String(Math.abs(comment.defaultDeduction)),
      rubricCategoryId: defaultCategory,
      targetMode: canonicalSourceTarget === undefined ? "general" : "source"
    };
    requestPanelOpen(() => {
      setCommentEditor(nextEditor);
      commentEditorBaseline.current = nextEditor;
      commentEditorBaselineSourceTarget.current = canonicalSourceTarget;
      setCommentWorkspaceMode("author");
    });
  };

  const openAddCommentEditor = (): void => {
    if (
      !isReady(result) ||
      selectedStudent === undefined ||
      canonicalSourceTarget === undefined ||
      selectedStudent.studentId !== currentStudentIdRef.current
    )
      return;
    const nextEditor: CommentEditorState = {
      operation: "add",
      studentId: selectedStudent.studentId,
      title: "",
      text: "",
      deduction: "0",
      rubricCategoryId: "",
      targetMode: "source"
    };
    requestPanelOpen(() => {
      setCommentEditor(nextEditor);
      commentEditorBaseline.current = nextEditor;
      commentEditorBaselineSourceTarget.current = canonicalSourceTarget;
      setCommentWorkspaceMode("author");
    });
  };

  const openGeneralCommentEditor = (): void => {
    if (!isReady(result) || selectedStudent === undefined) return;
    const nextEditor: CommentEditorState = {
      operation: "add",
      studentId: selectedStudent.studentId,
      title: "",
      text: "",
      deduction: "0",
      rubricCategoryId: "",
      targetMode: "general"
    };
    requestPanelOpen(() => {
      setCommentEditor(nextEditor);
      commentEditorBaseline.current = nextEditor;
      commentEditorBaselineSourceTarget.current = canonicalSourceTarget;
      setCommentWorkspaceMode("author");
    });
  };

  const openEditEditor = (
    comment: Snapshot["appliedComments"][number],
    duplicated = false
  ): void => {
    if (!isReady(result) || selectedStudent === undefined) return;
    const nextEditor: CommentEditorState = {
      operation: "edit",
      studentId: selectedStudent.studentId,
      commentId: comment.id,
      title: comment.title ?? "",
      text: comment.text,
      deduction: String(Math.abs(comment.deduction)),
      rubricCategoryId: comment.rubricCategoryId ?? "",
      targetMode: comment.sourceLocation === undefined ? "general" : "source",
      ...(comment.sourceLocation === undefined ? {} : { sourceTarget: comment.sourceLocation })
    };
    const open = (): void => {
      setCommentEditor(nextEditor);
      commentEditorBaseline.current = nextEditor;
      commentEditorBaselineSourceTarget.current = canonicalSourceTarget;
      setCommentWorkspaceMode("author");
    };
    if (duplicated) open();
    else requestPanelOpen(open);
  };

  const openCommentLibrary = (): void => {
    requestPanelOpen(() => {
      setLibraryMutationMessage(undefined);
      setCommentWorkspaceMode("library");
    });
  };

  const closeCommentWorkspace = (): void => {
    withDraftGuard(() => {
      setCommentEditor(undefined);
      commentEditorBaseline.current = undefined;
      commentEditorBaselineSourceTarget.current = undefined;
      setLibraryEditor(undefined);
      setLibraryMutationMessage(undefined);
      setGradingMutationError(undefined);
      setCommentWorkspaceMode(undefined);
    });
  };

  const openAddManualAdjustmentEditor = (): void => {
    if (!isReady(result) || selectedStudent === undefined || result.rubric.length === 0) return;
    const nextEditor: ManualAdjustmentEditorState = {
      operation: "add",
      studentId: selectedStudent.studentId,
      rubricCategoryId: "",
      amount: "",
      note: ""
    };
    requestPanelOpen(() => {
      setManualAdjustmentEditor(nextEditor);
      manualAdjustmentEditorBaseline.current = nextEditor;
    });
  };

  const openEditManualAdjustmentEditor = (
    adjustment: Snapshot["manualAdjustments"][number]
  ): void => {
    if (!isReady(result) || selectedStudent === undefined) return;
    const nextEditor: ManualAdjustmentEditorState = {
      operation: "edit",
      studentId: selectedStudent.studentId,
      adjustmentId: adjustment.id,
      rubricCategoryId: adjustment.rubricCategoryId,
      amount: String(adjustment.amount),
      note: adjustment.note ?? ""
    };
    requestPanelOpen(() => {
      setManualAdjustmentEditor(nextEditor);
      manualAdjustmentEditorBaseline.current = nextEditor;
    });
  };

  const openDeleteCommentConfirmation = (comment: Snapshot["appliedComments"][number]): void => {
    if (!isReady(result) || selectedStudent === undefined) return;
    const confirmation: DeleteCommentConfirmation = {
      studentId: selectedStudent.studentId,
      commentId: comment.id,
      text: comment.text,
      deduction: comment.deduction,
      ...(comment.sourceLocation === undefined ? {} : { sourceLocation: comment.sourceLocation })
    };
    requestPanelOpen(() => setDeleteConfirmation(confirmation));
  };

  const openDeleteManualAdjustmentConfirmation = (
    adjustment: Snapshot["manualAdjustments"][number]
  ): void => {
    if (!isReady(result) || selectedStudent === undefined) return;
    const confirmation: DeleteManualAdjustmentConfirmation = {
      studentId: selectedStudent.studentId,
      adjustmentId: adjustment.id,
      rubricCategoryId: adjustment.rubricCategoryId,
      amount: adjustment.amount,
      ...(adjustment.note === undefined ? {} : { note: adjustment.note })
    };
    requestPanelOpen(() => setDeleteManualAdjustmentConfirmation(confirmation));
  };

  const openMarkCompleteConfirmation = (studentId: string): void => {
    requestPanelOpen(() => setMarkCompleteConfirmation({ studentId }));
  };

  const openReportPublicationConfirmation = (
    studentId: string,
    operation: "publish" | "republish"
  ): void => {
    requestPanelOpen(() => {
      setReportPublicationNotice(undefined);
      setReportPublicationConfirmation({ studentId, operation });
    });
  };

  const openWorkflowRepairConfirmation = (): void => {
    requestPanelOpen(checkWorkflowRepair);
  };

  const openBulkWorkflowRepairConfirmation = (): void => {
    requestPanelOpen(() => setBulkWorkflowRepairConfirmation(true));
  };

  const runGradingMutation = async (
    studentId: string,
    mutate: () => Promise<
      | GradingStudentCommentResult
      | GradingStudentManualAdjustmentResult
      | MarkGradingStudentCompleteResult
    >,
    closeMutationEditor: () => void = () => {
      setCommentEditor(undefined);
      setDeleteConfirmation(undefined);
    },
    onMutationPersisted?: () => void
  ): Promise<boolean> => {
    if (studentId !== currentStudentIdRef.current || gradingMutationStudents.current.has(studentId))
      return false;
    if (gradingMutationBlockedStudents.current.has(studentId)) {
      setGradingMutationError(snapshotSubmissionChangedWarning);
      return false;
    }
    const loadSnapshot = window.graiderUI.loadGradingStudentSnapshot;
    if (loadSnapshot === undefined) {
      setGradingMutationError("Updating grading comments is unavailable.");
      return false;
    }
    gradingMutationStudents.current.add(studentId);
    setGradingMutationStudentId(studentId);
    setGradingMutationError(undefined);
    const isCurrentMutation = (): boolean =>
      mounted.current && currentRequestKeyRef.current === requestKey;
    let commentWasSaved = false;
    try {
      await flushPendingViewState(studentId, true);
      if (!isCurrentMutation()) return false;
      if (gradingMutationBlockedStudents.current.has(studentId)) {
        if (currentStudentIdRef.current === studentId)
          setGradingMutationError(snapshotSubmissionChangedWarning);
        return false;
      }
      const mutationResult = await mutate();
      if (!isCurrentMutation()) return false;
      if (mutationResult.status !== "success") {
        if (mutationResult.status === "submission_changed") {
          gradingMutationBlockedStudents.current.add(studentId);
          autosaveBlockedStudents.current.add(studentId);
          cancelPendingForStudent(studentId);
        }
        if (currentStudentIdRef.current === studentId)
          setGradingMutationError(gradingMutationFailureMessage(mutationResult));
        return false;
      }
      commentWasSaved = true;
      // Persisted feedback supersedes cached summaries even if the local reload fails.
      publishReviewDetailRequestGenerations.current.set(
        studentId,
        (publishReviewDetailRequestGenerations.current.get(studentId) ?? 0) + 1
      );
      setPublishReviewDetails((current) => ({
        ...current,
        [studentId]: { status: "unavailable" }
      }));
      onMutationPersisted?.();
      if (currentStudentIdRef.current === studentId) {
        closeMutationEditor();
      }
      const refreshed = await loadSnapshot({
        ...request,
        studentId,
        snapshotPurpose: "selected-student"
      });
      if (!isCurrentMutation()) return false;
      if (refreshed.status !== "success" || refreshed.studentId !== studentId) {
        if (refreshed.status === "submission_changed") {
          gradingMutationBlockedStudents.current.add(studentId);
          autosaveBlockedStudents.current.add(studentId);
          cancelPendingForStudent(studentId);
        }
        if (currentStudentIdRef.current === studentId)
          setGradingMutationError(
            refreshed.status === "submission_changed"
              ? snapshotSubmissionChangedWarning
              : "The grading change was saved, but current grading details could not be reloaded safely."
          );
        return false;
      }
      publishReviewDetailRequestGenerations.current.set(
        studentId,
        (publishReviewDetailRequestGenerations.current.get(studentId) ?? 0) + 1
      );
      setPublishReviewDetails((current) => ({
        ...current,
        [studentId]: {
          status: "success",
          scoreLabel: scoreSummaryLabel(refreshed.grade),
          summaryLabel: reportContentSummaryLabel(refreshed)
        }
      }));
      setStudentStatusOverrides((current) => ({
        ...current,
        [studentId]: refreshed.gradingStatus
      }));
      if (currentStudentIdRef.current === studentId) {
        snapshotRequestGeneration.current += 1;
        setSnapshot({ status: "success", snapshot: refreshed });
        closeMutationEditor();
        setGradingMutationError(undefined);
      }
      return true;
    } catch {
      if (isCurrentMutation() && currentStudentIdRef.current === studentId)
        setGradingMutationError(
          commentWasSaved
            ? "The grading change was saved, but current grading details could not be reloaded safely."
            : "The grading state could not be updated safely."
        );
      return false;
    } finally {
      gradingMutationStudents.current.delete(studentId);
      setGradingMutationStudentId((current) => (current === studentId ? undefined : current));
      void flushPendingViewState(studentId);
    }
  };

  const editingAppliedComment =
    commentEditor?.operation === "edit" && snapshot.status === "success"
      ? snapshot.snapshot.appliedComments.find((comment) => comment.id === commentEditor.commentId)
      : undefined;
  const canPromoteComment =
    commentEditor !== undefined &&
    (commentEditor.operation === "add"
      ? commentEditor.reusableCommentId === undefined
      : editingAppliedComment?.sourceCommentId === undefined &&
        !promotedCommentIds.has(commentEditor.commentId)) &&
    !(
      commentLibrary.status === "success" &&
      commentLibrary.comments.some(
        (comment) =>
          comment.title === commentEditor.title.trim() &&
          comment.text === commentEditor.text &&
          Math.abs(comment.defaultDeduction) === Number(commentEditor.deduction) &&
          (comment.defaultRubricCategoryId ?? "") === commentEditor.rubricCategoryId
      )
    );

  const duplicateComment = async (): Promise<void> => {
    if (
      editingAppliedComment !== undefined &&
      commentEditor !== undefined &&
      window.graiderUI.addGradingStudentComment !== undefined
    ) {
      const studentId = commentEditor.studentId;
      const duplicateId = globalThis.crypto.randomUUID();
      let duplicate: Snapshot["appliedComments"][number] | undefined;
      let opened = false;
      await runGradingMutation(
        studentId,
        async () => {
          const result = await window.graiderUI.addGradingStudentComment!({
            ...request,
            studentId,
            duplicateOfCommentId: editingAppliedComment.id,
            comment: { id: duplicateId, text: "", deduction: 0 }
          });
          if (result.status === "success")
            duplicate = result.appliedComments.find((comment) => comment.id === duplicateId);
          return result;
        },
        () => {
          if (!opened && duplicate !== undefined) {
            opened = true;
            openEditEditor(duplicate, true);
          }
        }
      );
    }
  };

  const saveCommentEditor = async (promote = false): Promise<void> => {
    if (
      !isReady(result) ||
      commentEditor === undefined ||
      commentEditor.studentId !== currentStudentIdRef.current
    )
      return;
    const deduction = Number(commentEditor.deduction);
    const title = commentEditor.title.trim();
    const text = commentEditor.text.trim();
    if (title === "" && text === "") {
      setGradingMutationError("Enter a comment title or comment text.");
      return;
    }
    if (commentEditor.deduction.trim() === "" || !Number.isFinite(deduction)) {
      setGradingMutationError("Deduction must be a finite number.");
      return;
    }
    if (deduction < 0) {
      setGradingMutationError("Deduction must be zero or greater.");
      return;
    }
    if (
      commentEditor.rubricCategoryId !== "" &&
      !result.rubric.some((category) => category.id === commentEditor.rubricCategoryId)
    ) {
      setGradingMutationError("Select a configured rubric category or None.");
      return;
    }
    const sourceLocation =
      commentEditor.targetMode === "source"
        ? commentEditor.operation === "edit"
          ? commentEditor.sourceTarget
          : canonicalSourceTarget
        : undefined;
    if (commentEditor.targetMode === "source" && sourceLocation === undefined) {
      setGradingMutationError("Select a valid source line or range, or choose General.");
      return;
    }
    const studentId = commentEditor.studentId;
    const identity = { ...request, studentId };
    if (commentEditor.operation === "add") {
      const addComment = window.graiderUI.addGradingStudentComment;
      if (addComment === undefined) {
        setGradingMutationError("Applying grading comments is unavailable.");
        return;
      }
      const editor = commentEditor;
      const appliedCommentId = globalThis.crypto.randomUUID();
      const appliedComment = {
        id: appliedCommentId,
        ...(editor.reusableCommentId === undefined
          ? {}
          : { sourceCommentId: editor.reusableCommentId }),
        ...(editor.reusableCommentId === undefined
          ? {}
          : {
              tags:
                commentLibrary.status === "success"
                  ? (commentLibrary.comments.find(
                      (comment) => comment.id === editor.reusableCommentId
                    )?.tags ?? [])
                  : []
            }),
        ...(title === "" ? {} : { title }),
        text,
        deduction,
        ...(editor.rubricCategoryId === "" ? {} : { rubricCategoryId: editor.rubricCategoryId }),
        ...(sourceLocation === undefined ? {} : { sourceLocation })
      };
      const promotion: PromotionOffer | undefined =
        editor.reusableCommentId === undefined
          ? {
              studentId,
              appliedCommentId,
              value: {
                title,
                text,
                // Applied comments submit a nonnegative deduction magnitude;
                // reusable defaults store the equivalent score adjustment.
                defaultDeduction: -deduction,
                ...(editor.rubricCategoryId === ""
                  ? {}
                  : { defaultRubricCategoryId: editor.rubricCategoryId }),
                tags: []
              }
            }
          : undefined;
      let persisted = false;
      const saved = await runGradingMutation(
        studentId,
        () =>
          addComment({
            ...identity,
            comment: appliedComment
          }),
        undefined,
        () => {
          persisted = true;
          if (editor.reusableCommentId !== undefined) {
            const id = editor.reusableCommentId;
            setRecentCommentIds((current) =>
              [id, ...current.filter((entry) => entry !== id)].slice(0, RECENT_COMMENT_LIMIT)
            );
          }
        }
      );
      if ((saved || persisted) && currentStudentIdRef.current === studentId) {
        if (promote && promotion !== undefined) {
          setCommentEditor(undefined);
          setLibraryEditor({ operation: "create", value: promotion.value, promotion });
          setCommentWorkspaceMode("library");
        } else setCommentWorkspaceMode(undefined);
      }
      return;
    }
    const editComment = window.graiderUI.editGradingStudentComment;
    if (editComment === undefined) {
      setGradingMutationError("Editing grading comments is unavailable.");
      return;
    }
    const editor = commentEditor;
    const saved = await runGradingMutation(studentId, () =>
      editComment({
        ...identity,
        commentId: editor.commentId,
        replacement: {
          ...(title === "" ? {} : { title }),
          text: editor.text,
          deduction,
          ...(editor.rubricCategoryId === "" ? {} : { rubricCategoryId: editor.rubricCategoryId }),
          ...(sourceLocation === undefined ? {} : { sourceLocation })
        }
      })
    );
    if (saved) {
      if (promote) {
        const promotion: PromotionOffer = {
          studentId,
          appliedCommentId: editor.commentId,
          value: {
            title,
            text: editor.text,
            defaultDeduction: -deduction,
            ...(editor.rubricCategoryId === ""
              ? {}
              : { defaultRubricCategoryId: editor.rubricCategoryId }),
            tags: editingAppliedComment?.tags ?? []
          }
        };
        setLibraryEditor({ operation: "create", value: promotion.value, promotion });
        setCommentWorkspaceMode("library");
      } else setCommentWorkspaceMode(undefined);
    }
  };

  const confirmDeleteComment = async (): Promise<void> => {
    if (
      deleteConfirmation === undefined ||
      deleteConfirmation.studentId !== currentStudentIdRef.current
    )
      return;
    const deleteComment = window.graiderUI.deleteGradingStudentComment;
    if (deleteComment === undefined) {
      setGradingMutationError("Deleting grading comments is unavailable.");
      return;
    }
    const confirmation = deleteConfirmation;
    await runGradingMutation(confirmation.studentId, () =>
      deleteComment({
        ...request,
        studentId: confirmation.studentId,
        commentId: confirmation.commentId
      })
    );
  };

  const saveManualAdjustmentEditor = async (): Promise<void> => {
    if (
      !isReady(result) ||
      manualAdjustmentEditor === undefined ||
      manualAdjustmentEditor.studentId !== currentStudentIdRef.current
    )
      return;
    if (manualAdjustmentEditor.rubricCategoryId === "") {
      setGradingMutationError("Select a rubric category.");
      return;
    }
    if (
      !result.rubric.some((category) => category.id === manualAdjustmentEditor.rubricCategoryId)
    ) {
      setGradingMutationError("Select a configured rubric category.");
      return;
    }
    const amount = Number(manualAdjustmentEditor.amount);
    if (manualAdjustmentEditor.amount.trim() === "" || !Number.isFinite(amount)) {
      setGradingMutationError("Adjustment amount must be a finite number.");
      return;
    }
    const studentId = manualAdjustmentEditor.studentId;
    const identity = { ...request, studentId };
    const note = manualAdjustmentEditor.note.trim();
    if (manualAdjustmentEditor.operation === "add") {
      const addAdjustment = window.graiderUI.addGradingStudentManualAdjustment;
      if (addAdjustment === undefined) {
        setGradingMutationError("Adding manual adjustments is unavailable.");
        return;
      }
      const editor = manualAdjustmentEditor;
      await runGradingMutation(
        studentId,
        () =>
          addAdjustment({
            ...identity,
            adjustment: {
              id: globalThis.crypto.randomUUID(),
              rubricCategoryId: editor.rubricCategoryId,
              amount,
              ...(note === "" ? {} : { note })
            }
          }),
        () => {
          setManualAdjustmentEditor(undefined);
          setDeleteManualAdjustmentConfirmation(undefined);
        }
      );
      return;
    }
    const editAdjustment = window.graiderUI.editGradingStudentManualAdjustment;
    if (editAdjustment === undefined) {
      setGradingMutationError("Editing manual adjustments is unavailable.");
      return;
    }
    const editor = manualAdjustmentEditor;
    await runGradingMutation(
      studentId,
      () =>
        editAdjustment({
          ...identity,
          adjustmentId: editor.adjustmentId,
          replacement: {
            rubricCategoryId: editor.rubricCategoryId,
            amount,
            ...(note === "" ? {} : { note })
          }
        }),
      () => {
        setManualAdjustmentEditor(undefined);
        setDeleteManualAdjustmentConfirmation(undefined);
      }
    );
  };

  const confirmDeleteManualAdjustment = async (): Promise<void> => {
    if (
      deleteManualAdjustmentConfirmation === undefined ||
      deleteManualAdjustmentConfirmation.studentId !== currentStudentIdRef.current
    )
      return;
    const deleteAdjustment = window.graiderUI.deleteGradingStudentManualAdjustment;
    if (deleteAdjustment === undefined) {
      setGradingMutationError("Deleting manual adjustments is unavailable.");
      return;
    }
    const confirmation = deleteManualAdjustmentConfirmation;
    await runGradingMutation(
      confirmation.studentId,
      () =>
        deleteAdjustment({
          ...request,
          studentId: confirmation.studentId,
          adjustmentId: confirmation.adjustmentId
        }),
      () => {
        setManualAdjustmentEditor(undefined);
        setDeleteManualAdjustmentConfirmation(undefined);
      }
    );
  };

  const undoZeroAndComplete = async (studentId: string): Promise<void> => {
    const mutate = window.graiderUI.markGradingStudentComplete;
    if (mutate === undefined) {
      setGradingMutationError("Undoing zero and complete is unavailable.");
      return;
    }
    let persisted = false;
    const succeeded = await runGradingMutation(
      studentId,
      () => mutate({ ...request, studentId, undoZeroAndComplete: true }),
      () => {},
      () => {
        persisted = true;
        setStudentStatusOverrides((current) => ({ ...current, [studentId]: "in_progress" }));
        if (currentStudentIdRef.current === studentId) {
          // Persisted undo invalidates the displayed score/report even if snapshot reload fails.
          setSnapshot({ status: "loading", studentId });
          reportPreviewRequestGeneration.current += 1;
          setReportPreview({ status: "idle" });
          setReportPublicationConfirmation(undefined);
          setReportPublicationNotice(undefined);
          setCompletionNotice(undefined);
        }
      }
    );
    if (persisted && !succeeded && currentStudentIdRef.current === studentId)
      setSnapshot({
        status: "failure",
        studentId,
        message:
          "Zero override removed and grading reopened. Reload grading details before continuing; the updated score could not be loaded safely."
      });
  };

  const confirmMarkComplete = async (): Promise<boolean> => {
    if (
      markCompleteConfirmation === undefined ||
      markCompleteConfirmation.studentId !== currentStudentIdRef.current
    )
      return false;
    const markComplete = window.graiderUI.markGradingStudentComplete;
    if (markComplete === undefined) {
      setGradingMutationError("Marking grading complete is unavailable.");
      return false;
    }
    const confirmation = markCompleteConfirmation;
    const revision = selectionRevision.current;
    const succeeded = await runGradingMutation(
      confirmation.studentId,
      () =>
        markComplete({
          ...request,
          studentId: confirmation.studentId,
          ...(confirmation.setScoreToZero ? { setScoreToZero: true } : {})
        }),
      () => setMarkCompleteConfirmation(undefined)
    );
    if (
      succeeded &&
      selectionRevision.current === revision &&
      currentStudentIdRef.current === confirmation.studentId
    ) {
      const entries = latestOrderedSubmissions.current;
      const position = entries.findIndex(
        (entry) => entry.student.studentId === confirmation.studentId
      );
      const candidates = [...entries.slice(position + 1), ...entries.slice(0, position)];
      const next = candidates.find((entry) => UNGRADED_STATUSES.includes(entry.status));
      if (next)
        latestStudentSwitch.current(() => {
          void flushPendingViewState(confirmation.studentId);
          completionFocusRequest.current = {
            studentId: next.student.studentId,
            revision: revision + 1
          };
          setSelectedStudentId(next.student.studentId);
        });
      else setCompletionNotice("Grading is finished. No students remain to grade.");
    }
    return succeeded;
  };

  const refreshSnapshotAfterPublication = async (
    studentId: string,
    publicationGeneration: number
  ): Promise<boolean> => {
    const loadSnapshot = window.graiderUI.loadGradingStudentSnapshot;
    if (loadSnapshot === undefined) return false;
    const snapshotGeneration = snapshotRequestGeneration.current + 1;
    snapshotRequestGeneration.current = snapshotGeneration;
    try {
      const refreshed = await loadSnapshot({
        ...request,
        studentId,
        snapshotPurpose: "selected-student"
      });
      if (
        !mounted.current ||
        reportPublicationRequestGeneration.current !== publicationGeneration ||
        snapshotRequestGeneration.current !== snapshotGeneration ||
        currentStudentIdRef.current !== studentId
      )
        return false;
      if (refreshed.status !== "success" || refreshed.studentId !== studentId) {
        if (refreshed.status === "submission_changed") {
          gradingMutationBlockedStudents.current.add(studentId);
          autosaveBlockedStudents.current.add(studentId);
          cancelPendingForStudent(studentId);
        }
        return false;
      }
      gradingMutationBlockedStudents.current.delete(studentId);
      setStudentStatusOverrides((current) => ({
        ...current,
        [studentId]: refreshed.gradingStatus
      }));
      setSnapshot({ status: "success", snapshot: refreshed });
      return true;
    } catch {
      return false;
    }
  };

  const previewReport = async (studentId: string): Promise<void> => {
    const preview = window.graiderUI.previewGradingStudentReport;
    if (preview === undefined) {
      setReportPreview({
        status: "failure",
        studentId,
        message: "Previewing grading reports is unavailable."
      });
      return;
    }

    const previewGeneration = reportPreviewRequestGeneration.current + 1;
    reportPreviewRequestGeneration.current = previewGeneration;
    const isCurrentPreview = (): boolean =>
      mounted.current &&
      reportPreviewRequestGeneration.current === previewGeneration &&
      currentStudentIdRef.current === studentId;
    setReportPreview({ status: "loading", studentId });

    try {
      const previewResult = await preview({ ...request, studentId });
      if (!isCurrentPreview()) return;
      if ("studentId" in previewResult && previewResult.studentId !== studentId) {
        setReportPreview({
          status: "failure",
          studentId,
          message: "The report preview response could not be verified safely."
        });
        return;
      }
      if (previewResult.status === "success") {
        setReportPreview({
          status: "success",
          studentId,
          html: previewResult.html,
          warnings: previewResult.warnings
        });
        return;
      }
      setReportPreview({
        status: "failure",
        studentId,
        message: publicationFailureMessage(previewResult)
      });
    } catch {
      if (isCurrentPreview())
        setReportPreview({
          status: "failure",
          studentId,
          message: "The grading report could not be previewed safely."
        });
    }
  };

  const confirmPublishReport = async (): Promise<void> => {
    if (
      reportPublicationConfirmation === undefined ||
      reportPublicationConfirmation.studentId !== currentStudentIdRef.current
    ) {
      // Stale: this confirmation was for a student the faculty member has
      // since navigated away from. reportPublicationNotice only renders
      // when it matches the currently viewed student, so a notice here
      // would never be seen -- just close.
      setReportPublicationConfirmation(undefined);
      return;
    }
    const studentId = reportPublicationConfirmation.studentId;
    if (gradingMutationStudents.current.has(studentId)) {
      setReportPublicationNotice({
        studentId,
        tone: "warning",
        message: "Another change to this student is still running. Try again in a moment."
      });
      setReportPublicationConfirmation(undefined);
      return;
    }
    if (gradingMutationBlockedStudents.current.has(studentId)) {
      setReportPublicationNotice({
        studentId,
        tone: "warning",
        message: snapshotSubmissionChangedWarning
      });
      setReportPublicationConfirmation(undefined);
      return;
    }
    const publishReport = window.graiderUI.publishGradingStudentReport;
    if (publishReport === undefined) {
      setReportPublicationNotice({
        studentId,
        tone: "error",
        message: "Publishing grading reports is unavailable."
      });
      setReportPublicationConfirmation(undefined);
      return;
    }

    const publicationGeneration = reportPublicationRequestGeneration.current + 1;
    reportPublicationRequestGeneration.current = publicationGeneration;
    const isCurrentPublication = (): boolean =>
      mounted.current &&
      reportPublicationRequestGeneration.current === publicationGeneration &&
      currentStudentIdRef.current === studentId;
    gradingMutationStudents.current.add(studentId);
    setGradingMutationStudentId(studentId);
    setReportPublicationStudentId(studentId);
    setReportPublicationNotice(undefined);

    try {
      await flushPendingViewState(studentId, true);
      if (!isCurrentPublication()) return;
      if (gradingMutationBlockedStudents.current.has(studentId)) {
        setReportPublicationNotice({
          studentId,
          tone: "warning",
          message: snapshotSubmissionChangedWarning
        });
        return;
      }

      const publicationResult = await publishReport({ ...request, studentId });
      if (!isCurrentPublication()) return;
      if ("studentId" in publicationResult && publicationResult.studentId !== studentId) {
        setReportPublicationNotice({
          studentId,
          tone: "error",
          message: "The publication response could not be verified safely."
        });
        return;
      }

      if (publicationResult.status === "success") {
        const refreshed = await refreshSnapshotAfterPublication(studentId, publicationGeneration);
        if (!isCurrentPublication()) return;
        setReportPublicationNotice({
          studentId,
          tone: publicationResult.warnings.length === 0 ? "success" : "warning",
          message: refreshed
            ? `Published to ${publicationResult.reportPath}.`
            : `The report was published to ${publicationResult.reportPath}, but the current grading status could not be refreshed.`,
          ...(publicationResult.warnings.length === 0
            ? {}
            : { warnings: publicationResult.warnings.map(publicationWarningMessage) })
        });
        return;
      }

      if (publicationResult.status === "publication_state_record_failed") {
        await refreshSnapshotAfterPublication(studentId, publicationGeneration);
        if (!isCurrentPublication()) return;
        setReportPublicationNotice({
          studentId,
          tone: "warning",
          message:
            "The report was published to the student repository, but Graider could not record the Published status. You can retry publication safely.",
          ...(publicationResult.warnings.length === 0
            ? {}
            : { warnings: publicationResult.warnings.map(publicationWarningMessage) })
        });
        return;
      }

      if (publicationResult.status === "publication_stale") {
        await refreshSnapshotAfterPublication(studentId, publicationGeneration);
        if (!isCurrentPublication()) return;
        setReportPublicationNotice({
          studentId,
          tone: "warning",
          message: publicationResult.remoteReportPublished
            ? "Grading changed while publication was in progress. The remote report may contain an earlier grading version. Review the current grading and publish again."
            : "Grading changed while publication was in progress. Review the current grading and publish again."
        });
        return;
      }

      if (publicationResult.status === "submission_changed") {
        const remoteReportPublished =
          "remoteReportPublished" in publicationResult && publicationResult.remoteReportPublished;
        gradingMutationBlockedStudents.current.add(studentId);
        autosaveBlockedStudents.current.add(studentId);
        cancelPendingForStudent(studentId);
        await refreshSnapshotAfterPublication(studentId, publicationGeneration);
        if (!isCurrentPublication()) return;
        setReportPublicationNotice({
          studentId,
          tone: "warning",
          message: remoteReportPublished
            ? `${snapshotSubmissionChangedWarning} The remote report may contain feedback for the earlier submission, but current grading was not marked Published.`
            : `${snapshotSubmissionChangedWarning} The report was not published.`
        });
        return;
      }

      if (
        publicationResult.status === "grading_not_complete" ||
        publicationResult.status === "grading_state_missing"
      ) {
        await refreshSnapshotAfterPublication(studentId, publicationGeneration);
        if (!isCurrentPublication()) return;
      }
      setReportPublicationNotice({
        studentId,
        tone: "error",
        message: publicationFailureMessage(publicationResult)
      });
    } catch {
      if (isCurrentPublication())
        setReportPublicationNotice({
          studentId,
          tone: "error",
          message: "The grading report could not be published safely."
        });
    } finally {
      gradingMutationStudents.current.delete(studentId);
      setGradingMutationStudentId((current) => (current === studentId ? undefined : current));
      setReportPublicationStudentId((current) => (current === studentId ? undefined : current));
      if (reportPublicationRequestGeneration.current === publicationGeneration)
        setReportPublicationConfirmation(undefined);
      void flushPendingViewState(studentId);
    }
  };

  const fetchPublishReviewDetail = useCallback(
    async (
      studentId: string,
      reviewGeneration: number,
      loadingAlreadySet = false
    ): Promise<void> => {
      const loadSnapshot = window.graiderUI.loadGradingStudentSnapshot;
      if (loadSnapshot === undefined) {
        setPublishReviewDetails((current) => ({
          ...current,
          [studentId]: { status: "unavailable" }
        }));
        return;
      }
      const requestGeneration =
        (publishReviewDetailRequestGenerations.current.get(studentId) ?? 0) + 1;
      publishReviewDetailRequestGenerations.current.set(studentId, requestGeneration);
      if (!loadingAlreadySet)
        setPublishReviewDetails((current) => ({
          ...current,
          [studentId]: { status: "loading" }
        }));
      const isCurrentFetch = (): boolean =>
        mounted.current &&
        (publishReviewOpenRef.current || gradedSummaryOpenRef.current) &&
        publishReviewDetailGeneration.current === reviewGeneration &&
        publishReviewDetailRequestGenerations.current.get(studentId) === requestGeneration;
      try {
        const value = await loadSnapshot({
          ...request,
          studentId,
          snapshotPurpose: "background-summary"
        });
        if (!isCurrentFetch()) return;
        setPublishReviewDetails((current) => ({
          ...current,
          [studentId]:
            value.status === "success"
              ? {
                  status: "success",
                  scoreLabel: scoreSummaryLabel(value.grade),
                  summaryLabel: reportContentSummaryLabel(value)
                }
              : { status: "unavailable" }
        }));
      } catch {
        if (!isCurrentFetch()) return;
        setPublishReviewDetails((current) => ({
          ...current,
          [studentId]: { status: "unavailable" }
        }));
      }
    },
    [request]
  );

  const openPublishReview = (): void => {
    requestPanelOpen(() => {
      void flushPendingViewState(currentStudentId);
      setPublishReviewProgress(undefined);
      setPublishReviewIncrementalOutcomes({});
      setPublishReviewFinished(false);
      setPublishReviewResults(undefined);
      setPublishReviewRefreshFailedStudentIds([]);
      setPublishReviewSelectedIds(publishReviewReadyEntries.map((entry) => entry.studentId));
      publishReviewOpenRef.current = true;
      setPublishReviewOpen(true);
    });
  };

  const cancelPublishReview = (): void => {
    if (publishReviewRunning) return;
    // Invalidates the in-flight detail-fetch generation so workers stop claiming
    // queued student ids instead of draining the whole batch for a closed screen.
    publishReviewDetailGeneration.current += 1;
    publishReviewOpenRef.current = false;
    setPublishReviewDetails(withoutLoadingGradeDetails);
    setPublishReviewOpen(false);
  };

  const togglePublishReviewSelection = (studentId: string, isSelected: boolean): void => {
    setPublishReviewSelectedIds((current) =>
      isSelected
        ? current.includes(studentId)
          ? current
          : [...current, studentId]
        : current.filter((candidate) => candidate !== studentId)
    );
  };

  const retryPublishReviewDetail = (studentId: string): void => {
    void fetchPublishReviewDetail(studentId, publishReviewDetailGeneration.current);
  };

  const runPublishReview = async (): Promise<void> => {
    const studentIds = publishReviewReadyEntries
      .map((entry) => entry.studentId)
      .filter((studentId) => publishReviewSelectedIds.includes(studentId));
    if (studentIds.length === 0 || publishReviewRunning || publicationRunId.current !== undefined)
      return;
    const publishReports = window.graiderUI.bulkPublishGradingStudentReports;
    if (publishReports === undefined) {
      setGradingMutationError("Bulk report publication is unavailable.");
      return;
    }
    const generation = bulkPublicationRequestGeneration.current + 1;
    bulkPublicationRequestGeneration.current = generation;
    const isCurrentPublishReview = (): boolean =>
      mounted.current && bulkPublicationRequestGeneration.current === generation;
    const runId = crypto.randomUUID();
    publicationRunId.current = runId;
    publicationProgressCleanup.current?.();
    setPublicationSort(studentSort);
    setPublishReviewProgress({ total: studentIds.length, completed: 0 });
    setPublishReviewIncrementalOutcomes({});
    publicationProgressCleanup.current = window.graiderUI.onGradingBulkReportPublicationProgress?.(
      (event) => {
        if (
          isCurrentPublishReview() &&
          publishReviewOpenRef.current &&
          publicationRunId.current === runId &&
          event.runId === runId &&
          event.courseFolderId === request.courseFolderId &&
          event.termCode === request.termCode &&
          event.assignmentSlug === request.assignmentSlug
        ) {
          setPublishReviewProgress(event.progress);
          const completed = event.progress.lastCompleted;
          if (completed !== undefined) {
            setPublishReviewIncrementalOutcomes((current) => ({
              ...current,
              [completed.studentId]: publishReviewOutcomeFromResult(completed.result)
            }));
          }
        }
      }
    );
    setPublishReviewRunning(true);
    setPublishReviewResults(undefined);
    setPublishReviewRefreshFailedStudentIds([]);
    setGradingMutationError(undefined);
    setReportPublicationConfirmation(undefined);
    studentIds.forEach((studentId) => gradingMutationStudents.current.add(studentId));
    setGradingMutationStudentId(studentIds[0]);
    const selectedStudentId = currentStudentIdRef.current;

    try {
      if (selectedStudentId !== undefined && studentIds.includes(selectedStudentId))
        await flushPendingViewState(selectedStudentId, true);
      if (isCurrentPublishReview()) {
        const publicationResult = await publishReports({
          courseFolderId: request.courseFolderId,
          courseFolderPath: request.courseFolderPath,
          termCode: request.termCode,
          assignmentSlug: request.assignmentSlug,
          studentIds,
          runId
        });
        if (isCurrentPublishReview()) {
          setPublishReviewProgress({ total: studentIds.length, completed: studentIds.length });
          const refreshFailedStudentIds: string[] = [];
          const loadSnapshot = window.graiderUI.loadGradingStudentSnapshot;
          for (const studentId of studentIds) {
            let refreshed = false;
            if (loadSnapshot !== undefined) {
              try {
                const value = await loadSnapshot({
                  ...request,
                  studentId,
                  snapshotPurpose: "background-summary"
                });
                if (
                  isCurrentPublishReview() &&
                  value.status === "success" &&
                  value.studentId === studentId
                ) {
                  setStudentStatusOverrides((current) => ({
                    ...current,
                    [studentId]: value.gradingStatus
                  }));
                  setPublishReviewDetails((current) => ({
                    ...current,
                    [studentId]: {
                      status: "success",
                      scoreLabel: scoreSummaryLabel(value.grade),
                      summaryLabel: reportContentSummaryLabel(value)
                    }
                  }));
                  if (currentStudentIdRef.current === studentId)
                    setSnapshot({ status: "success", snapshot: value });
                  refreshed = true;
                }
              } catch {
                refreshed = false;
              }
            }
            if (!refreshed) refreshFailedStudentIds.push(studentId);
          }
          if (isCurrentPublishReview()) {
            setPublishReviewResults(publicationResult.results);
            setPublishReviewRefreshFailedStudentIds(refreshFailedStudentIds);
          }
        }
      }
    } catch {
      if (isCurrentPublishReview())
        setGradingMutationError(
          "Bulk report publication could not be completed safely. Individual results are unavailable."
        );
    } finally {
      studentIds.forEach((studentId) => gradingMutationStudents.current.delete(studentId));
      setGradingMutationStudentId((current) =>
        current !== undefined && studentIds.includes(current) ? undefined : current
      );
      if (isCurrentPublishReview()) {
        publicationRunId.current = undefined;
        publicationProgressCleanup.current?.();
        publicationProgressCleanup.current = undefined;
        setPublicationSort(undefined);
        setPublishReviewRunning(false);
        setPublishReviewFinished(true);
      }
      if (selectedStudentId !== undefined) void flushPendingViewState(selectedStudentId);
    }
  };

  useEffect(() => {
    if (!publishReviewOpen && studentFilter !== "graded") {
      publishReviewDetailGeneration.current += 1;
      setPublishReviewDetails(withoutLoadingGradeDetails);
    }
  }, [publishReviewOpen, studentFilter]);

  useEffect(() => {
    if (!publishReviewOpen && studentFilter !== "graded") return;
    const missingIds = publishReviewReadyEntries
      .map((entry) => entry.studentId)
      .filter((studentId) => publishReviewDetails[studentId] === undefined);
    if (missingIds.length === 0) return;
    const generation = publishReviewDetailGeneration.current + 1;
    publishReviewDetailGeneration.current = generation;
    setPublishReviewDetails((current) => {
      const next = { ...current };
      missingIds.forEach((studentId) => {
        next[studentId] = { status: "loading" };
      });
      return next;
    });
    const isCurrentFetch = (): boolean =>
      mounted.current &&
      (publishReviewOpenRef.current || gradedSummaryOpenRef.current) &&
      publishReviewDetailGeneration.current === generation;

    // Bounds concurrent git-backed snapshot fetches: each worker claims the next
    // queued student id only after its previous fetch resolves, so at most
    // PUBLISH_REVIEW_DETAIL_CONCURRENCY are in flight regardless of roster size.
    let nextQueueIndex = 0;
    const claimNextQueuedStudentId = (): string | undefined => {
      if (nextQueueIndex >= missingIds.length) return undefined;
      const studentId = missingIds[nextQueueIndex];
      nextQueueIndex += 1;
      return studentId;
    };
    const runDetailFetchWorker = async (): Promise<void> => {
      for (
        let studentId = claimNextQueuedStudentId();
        studentId !== undefined && isCurrentFetch();
        studentId = claimNextQueuedStudentId()
      ) {
        await fetchPublishReviewDetail(studentId, generation, true);
      }
    };
    const workerCount = Math.min(PUBLISH_REVIEW_DETAIL_CONCURRENCY, missingIds.length);
    for (let worker = 0; worker < workerCount; worker += 1) {
      void runDetailFetchWorker();
    }
  }, [
    fetchPublishReviewDetail,
    publishReviewOpen,
    studentFilter,
    publishReviewReadyEntries,
    publishReviewDetails
  ]);

  const currentEffectiveStatus =
    snapshot.status === "success"
      ? effectiveGradingStatus(
          studentStatusOverrides,
          snapshot.snapshot.studentId,
          snapshot.snapshot.gradingStatus
        )
      : undefined;
  const getStudentNavigationTarget = (
    entries: readonly GradingStudentListEntry[],
    direction: "next" | "previous"
  ): number | undefined => {
    if (entries.length === 0) return undefined;
    const currentPosition = entries.findIndex((entry) => entry.index === selected);
    if (currentPosition < 0)
      return direction === "next" ? entries[0]?.index : entries.at(-1)?.index;
    if (entries.length === 1) return undefined;
    const targetPosition =
      direction === "next"
        ? (currentPosition + 1) % entries.length
        : (currentPosition - 1 + entries.length) % entries.length;
    return entries[targetPosition]?.index;
  };
  const switchToStudent = (targetIndex: number | undefined): void => {
    if (targetIndex === undefined || targetIndex === selected) return;
    beginSelectionTiming(isReady(result) ? result.students[targetIndex]?.studentId : undefined);
    requestStudentSwitch(() => {
      void flushPendingViewState(currentStudentId);
      setSelectedStudentId(isReady(result) ? result.students[targetIndex]?.studentId : undefined);
    });
  };
  const goToFilteredStudent = (direction: "next" | "previous"): void => {
    switchToStudent(getStudentNavigationTarget(orderedVisibleSubmissions, direction));
  };
  const goToNextRosterStudent = (): void => {
    switchToStudent(getStudentNavigationTarget(orderedSubmissions, "next"));
  };
  const goToNextStudentNeedingGrading = (): void => {
    switchToStudent(nextStudentNeedingGradingIndex);
  };
  const focusStudentFilter = (): void => {
    const container = filterPillsContainerRef.current;
    if (container === null) return;
    const activePill = container.querySelector<HTMLElement>('button[aria-pressed="true"]');
    (activePill ?? container.querySelector<HTMLElement>("button"))?.focus();
  };
  const handleAutomatedChecksShortcut = (): void => {
    if (evidencePanelPriorFocusRef.current !== null) {
      const target = evidencePanelPriorFocusRef.current;
      evidencePanelPriorFocusRef.current = null;
      setEvidenceFocusRequest(undefined);
      target.focus();
      return;
    }
    const activeElement = document.activeElement;
    evidencePanelPriorFocusRef.current =
      activeElement instanceof HTMLElement ? activeElement : document.body;
    if (evidence.status === "unrequested" && selectedStudent)
      void loadEvidence(selectedStudent.studentId);
    setEvidencePanelOpen(true);
    setEvidenceFocusRequest((current) => ({ target: "checks", token: (current?.token ?? 0) + 1 }));
  };
  const handleCommitHistoryShortcut = (): void => {
    setEvidencePanelOpen(true);
    setEvidenceFocusRequest((current) => ({ target: "history", token: (current?.token ?? 0) + 1 }));
  };
  const markCompleteAndAdvance = (): void => {
    if (
      markCompleteConfirmation !== undefined &&
      markCompleteConfirmation.studentId === currentStudentId
    ) {
      void confirmMarkComplete();
      return;
    }
    if (
      currentStudentId !== undefined &&
      (currentEffectiveStatus === "not_started" || currentEffectiveStatus === "in_progress") &&
      !publishReviewRunning &&
      gradingMutationStudentId === undefined &&
      !gradingMutationBlockedStudents.current.has(currentStudentId)
    ) {
      openMarkCompleteConfirmation(currentStudentId);
    }
  };
  const applyReusableCommentByPosition = (position: number): void => {
    if (
      currentStudentId === undefined ||
      gradingMutationStudentId !== undefined ||
      gradingMutationBlockedStudents.current.has(currentStudentId)
    )
      return;
    const comment = matchingComments[position - 1];
    if (comment === undefined) return;
    openApplyEditor(comment);
  };
  const closeTopmostPanel = (): void => {
    if (cheatSheetOpen) {
      setCheatSheetOpen(false);
      return;
    }
    if (publishReviewOpen) {
      cancelPublishReview();
      return;
    }
    if (commentWorkspaceMode !== undefined) {
      closeCommentWorkspace();
      return;
    }
    if (commentEditor !== undefined) {
      setCommentEditor(undefined);
      setGradingMutationError(undefined);
      return;
    }
    if (deleteConfirmation !== undefined) {
      setDeleteConfirmation(undefined);
      setGradingMutationError(undefined);
      return;
    }
    if (manualAdjustmentEditor !== undefined) {
      setManualAdjustmentEditor(undefined);
      setGradingMutationError(undefined);
      return;
    }
    if (deleteManualAdjustmentConfirmation !== undefined) {
      setDeleteManualAdjustmentConfirmation(undefined);
      setGradingMutationError(undefined);
      return;
    }
    if (markCompleteConfirmation !== undefined) {
      setMarkCompleteConfirmation(undefined);
      setGradingMutationError(undefined);
      return;
    }
    if (reportPreview.status === "success") {
      setReportPreview({ status: "idle" });
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey) return;
      if (isGradingShortcutSuppressedTarget(event.target)) return;
      const key = event.key;
      if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === "k") {
        event.preventDefault();
        openCommentLibrary();
        return;
      }
      if (event.ctrlKey || event.metaKey) return;
      if (publishReviewOpen) {
        if (key === "Escape") {
          closeTopmostPanel();
          return;
        }
        if (key === "?") {
          event.preventDefault();
          setCheatSheetOpen(true);
        }
        return;
      }
      if (commentWorkspaceMode !== undefined) {
        if (key === "Escape") {
          closeCommentWorkspace();
          return;
        }
        if (key >= "1" && key <= "9") {
          event.preventDefault();
          applyReusableCommentByPosition(Number(key));
        }
        return;
      }
      if (key === "j" || key === "J") {
        event.preventDefault();
        if (event.shiftKey) goToNextRosterStudent();
        else goToFilteredStudent("next");
        return;
      }
      if (key === "k" || key === "K") {
        event.preventDefault();
        goToFilteredStudent("previous");
        return;
      }
      if (key === "/") {
        event.preventDefault();
        focusStudentFilter();
        return;
      }
      if (key === "c" || key === "C") {
        event.preventDefault();
        openAddCommentEditor();
        return;
      }
      if (key === "m" || key === "M") {
        event.preventDefault();
        openAddManualAdjustmentEditor();
        return;
      }
      if (key === "h" || key === "H") {
        event.preventDefault();
        handleCommitHistoryShortcut();
        return;
      }
      if (key === "a" || key === "A") {
        event.preventDefault();
        handleAutomatedChecksShortcut();
        return;
      }
      if (key === "Enter") {
        if (
          event.target instanceof Element &&
          event.target.closest('button, a[href], [role="button"], [role="link"], summary') !== null
        )
          return;
        event.preventDefault();
        markCompleteAndAdvance();
        return;
      }
      if (key === "p" || key === "P") {
        event.preventDefault();
        openPublishReview();
        return;
      }
      if (key === "Escape") {
        closeTopmostPanel();
        return;
      }
      if (key === "?") {
        event.preventDefault();
        setCheatSheetOpen(true);
        return;
      }
      if (key >= "1" && key <= "9") {
        event.preventDefault();
        applyReusableCommentByPosition(Number(key));
      }
    };
    // Re-registered every render (cheap: one listener, infrequent event) so the
    // handler always closes over the latest state instead of a stale render's.
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  });

  if (result === null)
    return (
      <main className="dashboard-shell">
        <p>Preparing grading workspace…</p>
      </main>
    );
  if (!isReady(result)) {
    const message: Record<string, string> = {
      faculty_identity_required: "Configure your local faculty MSOE username before grading.",
      no_assigned_sections: "Your faculty username is not assigned to sections for this term.",
      roster_error: "Roster data must be corrected before grading.",
      term_config_error: "Term configuration could not be prepared.",
      assignment_config_error: "Assignment configuration could not be prepared.",
      preparation_failed:
        "Grading workspace could not be prepared. Wait for any course action to finish, then retry. If it still fails, check course access and reopen the assignment.",
      grading_state_error: `Grading state for ${result.studentId ?? "a student"} could not be read.`
    };
    return (
      <main className="dashboard-shell">
        <p role={result.status === "preparation_failed" ? "alert" : undefined}>
          {message[result.status] ?? "Grading workspace could not be prepared."}
        </p>
        {result.status === "preparation_failed" ? (
          <button
            type="button"
            className="secondary-action"
            onClick={() => {
              setResult(null);
              setPreparationAttempt((attempt) => attempt + 1);
            }}
          >
            Retry preparation
          </button>
        ) : null}
      </main>
    );
  }
  const student = result.students[selected];
  const publishReviewOutcomeByStudentId: Readonly<Record<string, PublishReviewOutcome>> = {
    ...publishReviewIncrementalOutcomes,
    ...Object.fromEntries(
      (publishReviewResults ?? []).map(({ studentId, result: publicationResult }) => [
        studentId,
        publishReviewOutcomeFromResult({
          ...publicationResult,
          warnings: publicationResult.status === "success" ? publicationResult.warnings : []
        })
      ])
    )
  };
  const publishReviewReadyRows: readonly PublishReviewReadyRow[] = publishReviewReadyEntries.map(
    (entry) => {
      const outcome = publishReviewOutcomeByStudentId[entry.studentId];
      return {
        studentId: entry.studentId,
        section: entry.section,
        detail: publishReviewDetails[entry.studentId] ?? { status: "loading" },
        ...(outcome === undefined ? {} : { outcome })
      };
    }
  );
  const publishReviewPublishedRows: readonly PublishReviewPublishedRow[] =
    publishReviewPublishedEntries.map((entry) => {
      const outcome = publishReviewOutcomeByStudentId[entry.studentId];
      return {
        studentId: entry.studentId,
        section: entry.section,
        ...(outcome === undefined ? {} : { outcome })
      };
    });
  const publishedProgressPercent =
    allStudentsCount === 0 ? 0 : (publishedCount / allStudentsCount) * 100;
  const gradedNotPublishedProgressPercent =
    allStudentsCount === 0
      ? 0
      : ((gradedOrPublishedCount - publishedCount) / allStudentsCount) * 100;
  const header = (
    <GradingProgressHeader
      importReviews={
        <ReviewImportWorkflow
          request={request}
          disabled={gradingMutationStudentId !== undefined}
          onApplied={async (applied) => {
            const ids = [
              ...new Set(
                applied.outcomes
                  .filter((item) => item.status === "applied")
                  .map((item) => item.studentId)
              )
            ];
            if (!mounted.current || currentRequestKeyRef.current !== requestKey) return;
            for (const studentId of ids) {
              publishReviewDetailRequestGenerations.current.set(
                studentId,
                (publishReviewDetailRequestGenerations.current.get(studentId) ?? 0) + 1
              );
              setPublishReviewDetails((current) =>
                current[studentId] === undefined
                  ? current
                  : { ...current, [studentId]: { status: "unavailable" } }
              );
            }
            for (const studentId of ids) {
              const snapshotGeneration = snapshotRequestGeneration.current;
              const isCurrentRefresh = (): boolean =>
                mounted.current &&
                currentRequestKeyRef.current === requestKey &&
                snapshotRequestGeneration.current === snapshotGeneration;
              if (!isCurrentRefresh()) return;
              const refreshed = await window.graiderUI.loadGradingStudentSnapshot?.({
                snapshotPurpose: "import-refresh",
                ...request,
                studentId
              });
              // Stale imports must not publish details or invalidate a newer snapshot request.
              if (!isCurrentRefresh()) return;
              if (refreshed?.status !== "success") throw new Error("Grading refresh failed.");
              publishReviewDetailRequestGenerations.current.set(
                studentId,
                (publishReviewDetailRequestGenerations.current.get(studentId) ?? 0) + 1
              );
              setPublishReviewDetails((current) => ({
                ...current,
                [studentId]: {
                  status: "success",
                  scoreLabel: scoreSummaryLabel(refreshed.grade),
                  summaryLabel: reportContentSummaryLabel(refreshed)
                }
              }));
              setStudentStatusOverrides((current) => ({
                ...current,
                [studentId]: refreshed.gradingStatus
              }));
              if (currentStudentIdRef.current === studentId) {
                snapshotRequestGeneration.current += 1;
                setSnapshot({ status: "success", snapshot: refreshed });
              }
            }
          }}
        />
      }
      assignmentTitle={result.assignment.title}
      termCode={result.assignment.termCode}
      assignmentSlug={result.assignment.slug}
      allStudentsCount={allStudentsCount}
      gradedOrPublishedCount={gradedOrPublishedCount}
      publishedCount={publishedCount}
      publishedProgressPercent={publishedProgressPercent}
      gradedNotPublishedProgressPercent={gradedNotPublishedProgressPercent}
      completeCount={completeStudentIds.length}
      publishReviewOpen={publishReviewOpen}
      onOpenPublishReview={openPublishReview}
      onOpenCheatSheet={() => setCheatSheetOpen(true)}
    />
  );

  const footer = <GradingFooterHintBar />;

  const cheatSheet = (
    <GradingKeyboardCheatSheetModal
      open={cheatSheetOpen}
      onClose={() => setCheatSheetOpen(false)}
    />
  );

  const discardDraftPrompt =
    discardDraftConfirmation === undefined ? null : (
      <ConfirmationWithPreviewModal
        isOpen
        title={`Discard the unsaved ${discardDraftConfirmation.kind}?`}
        summary={
          <p>
            You have unsaved changes in the {discardDraftConfirmation.kind} you were editing.
            Continuing will discard them. This cannot be undone.
          </p>
        }
        confirmLabel={`Discard ${discardDraftConfirmation.kind}`}
        successMessage={`Discarded the unsaved ${discardDraftConfirmation.kind}.`}
        onConfirm={() => confirmDiscardDraft()}
        onSuccess={(successMessage) => {
          setDiscardDraftConfirmation(undefined);
          showToast(successMessage);
        }}
        onCancel={cancelDiscardDraft}
      />
    );

  const zeroScoreDialog = (
    <ConfirmDialog
      isOpen={markCompleteConfirmation?.setScoreToZero === true}
      title={`Set ${markCompleteConfirmation?.studentId ?? "student"} score to 0 and mark complete?`}
      summary="Existing comments and notes are preserved. This completes grading without publishing feedback. Editing feedback afterward restores the calculated score."
      diff={[]}
      confirmLabel="Confirm set score to 0 and complete"
      isConfirming={gradingMutationStudentId !== undefined}
      onConfirm={() => void confirmMarkComplete()}
      onCancel={() => {
        setMarkCompleteConfirmation(undefined);
        setGradingMutationError(undefined);
      }}
    />
  );

  const libraryDeleteDialog = (
    <ConfirmDialog
      confirmLabel="Delete reusable comment"
      diff={
        libraryDeleteConfirmation === undefined
          ? []
          : [
              {
                id: libraryDeleteConfirmation.id,
                type: "removed",
                label: libraryDeleteConfirmation.title
              }
            ]
      }
      isConfirming={libraryMutationPending}
      isOpen={libraryDeleteConfirmation !== undefined}
      onCancel={() => setLibraryDeleteConfirmation(undefined)}
      onConfirm={() => void deleteLibraryComment()}
      summary="This deletes the reusable course-library entry. Comments already applied to students are unchanged."
      title="Delete reusable comment?"
    />
  );

  if (publishReviewOpen)
    return (
      <main className="dashboard-shell grading-workspace">
        {header}
        <GradingPublishReviewPanel
          readyRows={publishReviewReadyRows}
          publishedRows={publishReviewPublishedRows}
          notGradedCount={toGradeCount}
          selectedIds={publishReviewSelectedIds}
          onToggle={togglePublishReviewSelection}
          onCancel={cancelPublishReview}
          onPublish={() => void runPublishReview()}
          onRetryDetail={retryPublishReviewDetail}
          finished={publishReviewFinished}
          running={publishReviewRunning}
          progress={publishReviewProgress}
          refreshFailedStudentIds={publishReviewRefreshFailedStudentIds}
        />
        {completionNotice === undefined ? null : <p role="status">{completionNotice}</p>}
        {gradingMutationError === undefined ? null : <p role="alert">{gradingMutationError}</p>}
        {footer}
        {cheatSheet}
        {discardDraftPrompt}
        <Toast message={toastMessage} />
      </main>
    );

  const commentWorkspace =
    commentWorkspaceMode !== undefined && student !== undefined ? (
      <GradingCommentWorkspace
        assignmentTitle={result.assignment.title}
        studentId={student.studentId}
        mode={commentWorkspaceMode}
        commentEditor={commentEditor}
        onEditorChange={setCommentEditor}
        rubric={result.rubric}
        canonicalSourceTarget={canonicalSourceTarget}
        gradingMutationStudentId={gradingMutationStudentId}
        isStudentMutationBlocked={(studentId) =>
          gradingMutationBlockedStudents.current.has(studentId)
        }
        onSaveStudentComment={() => void saveCommentEditor()}
        onDuplicate={
          commentEditor?.operation === "edit"
            ? () => withDraftGuard(() => void duplicateComment())
            : undefined
        }
        onAddToLibrary={canPromoteComment ? () => void saveCommentEditor(true) : undefined}
        onCancelStudentComment={closeCommentWorkspace}
        sourceTargetLabel={sourceTargetLabel}
        commentLibrary={commentLibrary}
        commentSearch={commentSearch}
        onSearchChange={setCommentSearch}
        availableCommentTags={availableCommentTags}
        selectedCommentTags={selectedCommentTags}
        onTagsChange={setSelectedCommentTags}
        matchingComments={matchingComments}
        onApply={openApplyEditor}
        libraryMutationPending={libraryMutationPending}
        libraryEditor={libraryEditor}
        onNewReusableComment={() => {
          setLibraryMutationMessage(undefined);
          setLibraryEditor({ operation: "create", value: emptyReusableCommentEditorValue() });
        }}
        onEditReusableComment={(comment) => {
          setLibraryMutationMessage(undefined);
          setLibraryEditor({
            operation: "edit",
            commentId: comment.id,
            value: {
              title: comment.title,
              text: comment.text,
              defaultDeduction: comment.defaultDeduction,
              defaultRubricCategoryId: comment.defaultRubricCategoryId,
              tags: comment.tags
            }
          });
        }}
        onDeleteReusableComment={(comment) => {
          setLibraryMutationMessage(undefined);
          setLibraryDeleteConfirmation(comment);
        }}
        onSaveReusableComment={(value) => void saveLibraryEditor(value)}
        onCancelReusableEditor={() => {
          setLibraryEditor(undefined);
        }}
        libraryMessage={libraryMutationMessage}
        gradingMessage={gradingMutationError}
        onShowAuthor={openGeneralCommentEditor}
        onShowLibrary={openCommentLibrary}
        onBack={closeCommentWorkspace}
      />
    ) : null;

  return (
    <main className="dashboard-shell grading-workspace">
      {header}
      {studentFilter === "graded" ? (
        <section
          className="grading-publish-review grading-completed-summary"
          aria-label="Completed grades"
        >
          <h2>Completed grades</h2>
          <GradingGradeSummaryTable
            rows={publishReviewReadyRows}
            caption="Completed grades"
            onRetryDetail={retryPublishReviewDetail}
          />
        </section>
      ) : null}
      <div className="grading-workspace__body">
        {commentWorkspace}
        <div className="grading-workspace__grid" hidden={commentWorkspace !== null}>
          <GradingStudentListPane
            sort={studentSort}
            onSortChange={(sort) => {
              rememberStudentSort(sort);
              setStudentSort(sort);
            }}
            totalStudentsCount={result.students.length}
            filteredStudents={orderedVisibleSubmissions}
            selectedIndex={selected}
            studentFilter={studentFilter}
            onFilterChange={setStudentFilter}
            filterPillsContainerRef={filterPillsContainerRef}
            selectedStudentRowRef={selectedStudentRowRef}
            toGradeCount={toGradeCount}
            gradedOnlyCount={gradedOnlyCount}
            publishedCount={publishedCount}
            allStudentsCount={allStudentsCount}
            emptyMessage={STUDENT_FILTER_EMPTY_MESSAGE[studentFilter]}
            statusLabel={label}
            onSelectStudent={(index) => {
              if (index === selected) return;
              beginSelectionTiming(result.students[index]?.studentId);
              requestStudentSwitch(() => {
                void flushPendingViewState(student?.studentId);
                setSelectedStudentId(result.students[index]?.studentId);
              });
            }}
            onPrevious={() => goToFilteredStudent("previous")}
            onNext={() => goToFilteredStudent("next")}
            hasPrevious={
              getStudentNavigationTarget(orderedVisibleSubmissions, "previous") !== undefined
            }
            hasNext={getStudentNavigationTarget(orderedVisibleSubmissions, "next") !== undefined}
          />
          <GradingSubmissionViewerPane
            request={request}
            hasSelectedStudent={student !== undefined}
            viewStateWarning={
              student === undefined ? undefined : viewStateWarnings[student.studentId]
            }
            source={source}
            navigation={
              sourceNavigation?.studentId === student?.studentId &&
              sourceNavigation?.source === source
                ? sourceNavigation
                : undefined
            }
            snapshotStudentId={
              snapshot.status === "success" ? snapshot.snapshot.studentId : undefined
            }
            sourceAnnotations={sourceAnnotations}
            canonicalSourceTarget={canonicalSourceTarget}
            gradingMutationStudentId={gradingMutationStudentId}
            isStudentMutationBlocked={(studentId) =>
              gradingMutationBlockedStudents.current.has(studentId)
            }
            onCanonicalSelectionChange={(studentId, target) => {
              if (currentStudentIdRef.current === studentId) setCanonicalSourceTarget(target);
            }}
            onScheduleViewStateSave={scheduleViewStateSave}
            onAddComment={openAddCommentEditor}
            sourceTargetLabel={sourceTargetLabel}
          />
          <aside className="grading-workspace__grading-pane">
            <h2>Grading</h2>
            {student === undefined ? null : (
              <div>
                <GradingSubmissionTiming
                  studentId={student.studentId}
                  dueAt={result.assignment.dueAt}
                  submittedAt={
                    snapshot.status === "success" &&
                    snapshot.snapshot.studentId === student.studentId
                      ? snapshot.snapshot.lastStudentWorkAt
                      : undefined
                  }
                />
                {student.repositoryUrl === undefined ? null : (
                  <a
                    href={student.repositoryUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open GitHub repository for ${student.studentId}`}
                  >
                    Open GitHub repository
                  </a>
                )}
              </div>
            )}
            {student === undefined ? null : (
              <div className="grading-repository-controls">
                <button
                  type="button"
                  className="secondary-action"
                  disabled={
                    snapshot.status === "loading" ||
                    source.status === "loading" ||
                    window.graiderUI.pullLatestGradingStudentChanges === undefined ||
                    gradingMutationStudentId !== undefined ||
                    reportPublicationStudentId !== undefined ||
                    publishReviewRunning ||
                    bulkWorkflowRepairState === "running" ||
                    workflowRepair.status === "running"
                  }
                  onClick={() => requestPanelOpen(() => void pullLatestChanges(student.studentId))}
                >
                  {repositoryUpdateStudentId === student.studentId
                    ? "Pulling latest changes…"
                    : "Pull latest changes"}
                </button>
                <p>
                  Updates only {student.studentId}. Existing grading is preserved; rerun automated
                  checks manually.
                </p>
                {repositoryUpdateNotice?.studentId === student.studentId ? (
                  <p role="status">{repositoryUpdateNotice.message}</p>
                ) : null}
              </div>
            )}
            {student === undefined || snapshot.status === "idle" ? (
              <p>Select a student to view grading details.</p>
            ) : (snapshot.status === "success"
                ? snapshot.snapshot.studentId
                : snapshot.studentId) !== student.studentId ? (
              <p aria-live="polite">Loading grading details for {student.studentId}…</p>
            ) : snapshot.status === "loading" ? (
              <p aria-live="polite">Loading grading details for {snapshot.studentId}…</p>
            ) : snapshot.status === "failure" ? (
              <div className="grading-panel-message" role="alert">
                <strong>Grading details unavailable for {snapshot.studentId}</strong>
                <p>{snapshot.message}</p>
              </div>
            ) : (
              <div className="grading-student-snapshot">
                <p>
                  Status: <strong>{label(currentEffectiveStatus ?? "")}</strong>
                  {snapshot.snapshot.updatedSinceGrading ? (
                    <span className="status-chip status-chip--attention">
                      Updated Since Grading
                    </span>
                  ) : null}
                </p>
                {currentEffectiveStatus === "not_started" ||
                currentEffectiveStatus === "in_progress" ? (
                  <div className="grading-complete-action">
                    <button
                      className="primary-action"
                      type="button"
                      disabled={
                        publishReviewRunning ||
                        gradingMutationStudentId !== undefined ||
                        gradingMutationBlockedStudents.current.has(snapshot.snapshot.studentId)
                      }
                      onClick={() => openMarkCompleteConfirmation(snapshot.snapshot.studentId)}
                    >
                      Mark Complete
                    </button>
                  </div>
                ) : null}
                <div className="grading-publication-action">
                  <button
                    type="button"
                    className="secondary-action"
                    disabled={
                      reportPreview.status === "loading" &&
                      reportPreview.studentId === snapshot.snapshot.studentId
                    }
                    onClick={() => void previewReport(snapshot.snapshot.studentId)}
                  >
                    {reportPreview.status === "loading" &&
                    reportPreview.studentId === snapshot.snapshot.studentId
                      ? "Preparing Preview…"
                      : "Preview Report"}
                  </button>
                  {currentEffectiveStatus === "complete" ||
                  currentEffectiveStatus === "published" ? (
                    <button
                      type="button"
                      className="secondary-action"
                      disabled={
                        gradingMutationStudentId !== undefined ||
                        gradingMutationBlockedStudents.current.has(snapshot.snapshot.studentId)
                      }
                      onClick={() =>
                        openReportPublicationConfirmation(
                          snapshot.snapshot.studentId,
                          currentEffectiveStatus === "published" ? "republish" : "publish"
                        )
                      }
                    >
                      {reportPublicationStudentId === snapshot.snapshot.studentId
                        ? "Publishing…"
                        : currentEffectiveStatus === "published"
                          ? "Republish this student's report"
                          : "Publish this student's report"}
                    </button>
                  ) : null}
                </div>
                {reportPreview.status === "failure" &&
                reportPreview.studentId === snapshot.snapshot.studentId ? (
                  <div
                    className="grading-publication-message grading-publication-message--error"
                    role="alert"
                  >
                    <p>{reportPreview.message}</p>
                  </div>
                ) : null}
                {reportPublicationNotice !== undefined &&
                reportPublicationNotice.studentId === snapshot.snapshot.studentId ? (
                  <div
                    className={`grading-publication-message grading-publication-message--${reportPublicationNotice.tone}`}
                    role={reportPublicationNotice.tone === "error" ? "alert" : "status"}
                  >
                    <p>{reportPublicationNotice.message}</p>
                    {reportPublicationNotice.warnings === undefined ? null : (
                      <ul>
                        {reportPublicationNotice.warnings.map((warning, index) => (
                          <li key={`${index}-${warning}`}>{warning}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
                <ConfirmationWithPreviewModal
                  isOpen={
                    reportPublicationConfirmation?.studentId === snapshot.snapshot.studentId &&
                    reportPublicationConfirmation.studentId === currentStudentId
                  }
                  title={
                    reportPublicationConfirmation?.operation === "republish"
                      ? "Republish this student's grading report?"
                      : "Publish this student's grading report?"
                  }
                  summary={
                    reportPublicationConfirmation?.operation === "republish" ? (
                      <p>
                        This will regenerate the completed grading report. The existing Graider
                        report may be updated in the student's repository.
                      </p>
                    ) : (
                      <p>
                        This will write the completed grading report to the student's repository.
                      </p>
                    )
                  }
                  confirmDisabled={publishReviewRunning || gradingMutationStudentId !== undefined}
                  confirmLabel={
                    reportPublicationConfirmation?.operation === "republish"
                      ? "Confirm republish this student's report"
                      : "Confirm publish this student's report"
                  }
                  onConfirm={confirmPublishReport}
                  // confirmPublishReport never rejects and already closes this
                  // modal itself in a finally block, reporting every outcome
                  // -- success, warning, and error alike -- through
                  // reportPublicationNotice above, independent of this
                  // component's success/error contract. A generic toast here
                  // would be redundant on success and misleading on failure.
                  onSuccess={() => undefined}
                  onCancel={() => setReportPublicationConfirmation(undefined)}
                />
                {reportPreview.status === "success" &&
                reportPreview.studentId === snapshot.snapshot.studentId ? (
                  <div className="confirmation-modal__backdrop">
                    <div
                      className="confirmation-modal grading-report-preview"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="grading-report-preview-heading"
                    >
                      <h2 id="grading-report-preview-heading">Report Preview</h2>
                      {reportPreview.warnings.length === 0 ? null : (
                        <div className="grading-report-preview__warnings" role="status">
                          <p>This report will be published with these warnings:</p>
                          <ul>
                            {reportPreview.warnings.map((warning) => (
                              <li key={warning}>{previewWarningMessage(warning)}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <ReportPreviewViewer
                        key={reportPreview.studentId}
                        html={reportPreview.html}
                      />
                      <div className="grading-apply-comment__actions">
                        <button
                          className="secondary-action"
                          type="button"
                          onClick={() => setReportPreview({ status: "idle" })}
                        >
                          Close report preview
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
                {markCompleteConfirmation !== undefined &&
                !markCompleteConfirmation.setScoreToZero &&
                markCompleteConfirmation.studentId === snapshot.snapshot.studentId ? (
                  <div
                    className="grading-delete-comment-confirmation"
                    role="alertdialog"
                    aria-labelledby="mark-complete-heading"
                  >
                    <h3 id="mark-complete-heading">
                      Mark {markCompleteConfirmation.studentId} grading complete?
                    </h3>
                    <p>
                      Grading feedback can still be edited afterward. This does not publish
                      feedback.
                    </p>
                    <div className="grading-apply-comment__actions">
                      <button
                        className="primary-action"
                        type="button"
                        disabled={gradingMutationStudentId === markCompleteConfirmation.studentId}
                        onClick={() => void confirmMarkComplete()}
                      >
                        {gradingMutationStudentId === markCompleteConfirmation.studentId
                          ? "Marking Complete…"
                          : "Confirm Mark Complete"}
                      </button>
                      <button
                        className="secondary-action"
                        type="button"
                        disabled={gradingMutationStudentId === markCompleteConfirmation.studentId}
                        onClick={() => {
                          setMarkCompleteConfirmation(undefined);
                          setGradingMutationError(undefined);
                        }}
                      >
                        Cancel marking complete
                      </button>
                    </div>
                  </div>
                ) : null}
                <GradingScorePanel grade={snapshot.snapshot.grade} />
                <div className="grading-comment-actions" aria-label="Comment actions">
                  <button
                    className="secondary-action"
                    type="button"
                    onClick={openGeneralCommentEditor}
                  >
                    Add comment
                  </button>
                  <RecentCommentsMenu
                    ids={recentCommentIds}
                    comments={commentLibrary.status === "success" ? commentLibrary.comments : []}
                    disabled={
                      gradingMutationStudentId !== undefined ||
                      gradingMutationBlockedStudents.current.has(snapshot.snapshot.studentId)
                    }
                    onApply={openApplyEditor}
                    onSearch={openCommentLibrary}
                  />
                  <button className="secondary-action" type="button" onClick={openCommentLibrary}>
                    Browse comment library
                  </button>
                </div>
                {completionNotice === undefined ? null : <p role="status">{completionNotice}</p>}
                {gradingMutationError === undefined ? null : (
                  <div className="grading-panel-message" role="alert">
                    {gradingMutationError}
                  </div>
                )}
                <GradingAppliedCommentsPanel
                  appliedComments={snapshot.snapshot.appliedComments}
                  categories={snapshot.snapshot.grade.categories}
                  studentId={snapshot.snapshot.studentId}
                  gradingMutationStudentId={gradingMutationStudentId}
                  isStudentMutationBlocked={(studentId) =>
                    gradingMutationBlockedStudents.current.has(studentId)
                  }
                  isLocationAvailable={(comment) =>
                    source.status === "success" &&
                    source.source.studentId === snapshot.snapshot.studentId &&
                    comment.sourceLocation !== undefined &&
                    mapCanonicalSourceRangeToCombinedLineRange(
                      source.source,
                      comment.sourceLocation
                    ) !== undefined
                  }
                  onNavigate={(comment) => {
                    if (
                      comment.sourceLocation !== undefined &&
                      comment.sourceAnchor?.status !== "stale"
                    ) {
                      setSourceNavigation({
                        studentId: snapshot.snapshot.studentId,
                        target: comment.sourceLocation,
                        source
                      });
                    }
                  }}
                  onEdit={(comment) => openEditEditor(comment)}
                  onRequestDelete={openDeleteCommentConfirmation}
                  deleteConfirmation={deleteConfirmation}
                  onConfirmDelete={() => void confirmDeleteComment()}
                  onCancelDelete={() => {
                    setDeleteConfirmation(undefined);
                    setGradingMutationError(undefined);
                  }}
                  sourceLocationLabel={sourceLocationLabel}
                />
                <GradingManualAdjustmentsPanel
                  manualAdjustments={snapshot.snapshot.manualAdjustments}
                  categories={snapshot.snapshot.grade.categories}
                  rubric={result.rubric}
                  studentId={snapshot.snapshot.studentId}
                  gradingMutationStudentId={gradingMutationStudentId}
                  isStudentMutationBlocked={(studentId) =>
                    gradingMutationBlockedStudents.current.has(studentId)
                  }
                  onAdd={openAddManualAdjustmentEditor}
                  onEdit={openEditManualAdjustmentEditor}
                  onRequestDelete={openDeleteManualAdjustmentConfirmation}
                  editor={manualAdjustmentEditor}
                  onEditorChange={setManualAdjustmentEditor}
                  onSubmitEditor={() => void saveManualAdjustmentEditor()}
                  onCancelEditor={() => {
                    setManualAdjustmentEditor(undefined);
                    setGradingMutationError(undefined);
                  }}
                  deleteConfirmation={deleteManualAdjustmentConfirmation}
                  onConfirmDelete={() => void confirmDeleteManualAdjustment()}
                  onCancelDelete={() => {
                    setDeleteManualAdjustmentConfirmation(undefined);
                    setGradingMutationError(undefined);
                  }}
                  signedAmount={signedAmount}
                />
              </div>
            )}
            <GradingEvidencePanel
              state={
                evidence.status === "success" &&
                evidence.result.studentId !== selectedStudent?.studentId
                  ? { status: "idle" }
                  : "studentId" in evidence && evidence.studentId !== selectedStudent?.studentId
                    ? { status: "idle" }
                    : evidence
              }
              commitHistory={commitHistory}
              onReload={(studentId) => void loadEvidence(studentId)}
              open={evidencePanelOpen}
              onOpenChange={setEvidencePanelOpen}
              focusRequest={evidenceFocusRequest}
            />
            <GradingWorkflowRepairPanel
              workflowRepair={workflowRepair}
              onOpenWorkflowRepairConfirmation={openWorkflowRepairConfirmation}
              workflowRepairNotice={workflowRepairNotice}
              studentId={student?.studentId}
              bulkWorkflowRepairState={bulkWorkflowRepairState}
              bulkRepairAvailable={window.graiderUI.repairGradingAssignmentWorkflows !== undefined}
              onOpenBulkWorkflowRepairConfirmation={openBulkWorkflowRepairConfirmation}
              bulkWorkflowRepairResult={bulkWorkflowRepairResult}
              bulkWorkflowRepairConfirmation={bulkWorkflowRepairConfirmation}
              onCancelBulkWorkflowRepairConfirmation={() =>
                setBulkWorkflowRepairConfirmation(false)
              }
              onConfirmBulkWorkflowRepair={confirmBulkWorkflowRepair}
              workflowRepairConfirmation={workflowRepairConfirmation}
              onCancelWorkflowRepairConfirmation={() => setWorkflowRepairConfirmation(undefined)}
              onConfirmWorkflowRepair={confirmWorkflowRepair}
              runAfterReplacement={workflowRepairRunAfterReplacement}
              onRunAfterReplacementChange={setWorkflowRepairRunAfterReplacement}
            />
            {snapshot.status === "success" ? (
              <div className="grading-zero-score-action">
                {snapshot.snapshot.grade.finalScoreOverride === 0 ? (
                  <>
                    <p>Instructor zero override is active. No comment was added by this action.</p>
                    <button
                      className="secondary-action grading-zero-score-undo"
                      type="button"
                      disabled={
                        publishReviewRunning ||
                        gradingMutationStudentId !== undefined ||
                        repositoryUpdateStudentId !== undefined ||
                        reportPublicationStudentId !== undefined ||
                        gradingMutationBlockedStudents.current.has(snapshot.snapshot.studentId)
                      }
                      onClick={() =>
                        requestPanelOpen(() => {
                          void undoZeroAndComplete(snapshot.snapshot.studentId);
                        })
                      }
                    >
                      Undo zero and complete
                    </button>
                    <p>
                      Removes the zero override and reopens grading. Existing feedback is preserved.
                      Review the score and mark complete again before publishing.
                    </p>
                  </>
                ) : null}
                <button
                  className="secondary-action"
                  type="button"
                  disabled={
                    gradingMutationStudentId !== undefined ||
                    gradingMutationBlockedStudents.current.has(snapshot.snapshot.studentId)
                  }
                  onClick={() =>
                    requestPanelOpen(() =>
                      setMarkCompleteConfirmation({
                        studentId: snapshot.snapshot.studentId,
                        setScoreToZero: true
                      })
                    )
                  }
                >
                  Set score to 0 and complete
                </button>
                <p>
                  Exceptional grading action. Existing comments are preserved. Editing feedback
                  afterward restores the calculated score.
                </p>
              </div>
            ) : null}
          </aside>
        </div>
      </div>
      {footer}
      {cheatSheet}
      {discardDraftPrompt}
      {libraryDeleteDialog}
      {zeroScoreDialog}
      <Toast message={toastMessage} />
    </main>
  );
};
