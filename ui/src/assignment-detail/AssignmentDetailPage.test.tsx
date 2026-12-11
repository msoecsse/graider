import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import type {
  AssignmentDetailJsonResponse,
  AssignmentDetailResult,
  AssignmentGradeStatusJsonResponse,
  AssignmentGradeStatusResult,
  AssignmentGradingLifecycleResult,
  AssignmentRepositoryDownloadResult,
  AssignmentTemplateSyncAvailability,
  GraiderUIApi,
  TemplateWorkflowResult,
  TemplateWorkflowSavePreview,
  TemplateWorkflowSaveResult
} from "../../electron/ipc";
import { createDefaultAssignmentGradingLifecycle } from "../test/pageFixtures";
import { AssignmentDetailPage } from "./AssignmentDetailPage";
import type { AssignmentDetailSelection } from "./assignmentDetailTypes";

const COURSE_FOLDER_PATH = "/Users/sean/dev/csc1120";
const ASSIGNMENT_FILE = "terms/27s1/assignments/lab02/assignment.yml";

const SELECTION: AssignmentDetailSelection = {
  courseFolderId: "course-folder-csc1120",
  courseFolderPath: COURSE_FOLDER_PATH,
  assignmentFile: ASSIGNMENT_FILE,
  assignmentTitle: "Lab 02",
  assignmentSlug: "lab02",
  assignmentStatus: "active",
  courseTitle: "CSC1120",
  courseSlug: "csc1120",
  termTitle: "Spring 2027",
  termSlug: "27s1"
};

const createAssignmentDetailJson = (
  overrides: Partial<AssignmentDetailJsonResponse> = {}
): AssignmentDetailJsonResponse => ({
  schemaVersion: 1,
  commandName: "assignment detail",
  status: "success",
  exitCode: 0,
  diagnostics: [],
  course: { slug: "csc1120", title: "CSC1120", file: "course.yml" },
  term: { slug: "27s1", title: "Spring 2027", file: "terms/27s1/term.yml" },
  assignment: {
    slug: "lab02",
    title: "Lab 02",
    type: "individual",
    status: "active",
    file: ASSIGNMENT_FILE
  },
  metadata: {
    facultyOwner: "professor",
    lmsAssignmentId: "lms-123",
    gradingCategory: "labs",
    points: 100
  },
  deadline: { dueAt: "2027-06-15T23:59:00+09:00", latePolicy: "standard" },
  sections: ["001", "002"],
  roster: { sectionCount: 2, activeStudentCount: 3, totalStudentCount: 3 },
  template: {
    repository: "graider-sandbox/csc1120L2Template",
    branch: "main",
    status: "available",
    repositoryStatus: "available",
    branchStatus: "available"
  },
  grading: {
    enabled: true,
    mode: "custom-workflow",
    workflow: ".github/workflows/grade.yml",
    artifact: "grading-results",
    resultFile: "grading-results.json",
    workflowStatus: "available",
    workflowDispatch: "available"
  },
  studentReports: { enabled: false, mode: "disabled" },
  applyState: { status: "not_applied" },
  actions: {
    validate: { available: true, implemented: true },
    apply: { available: true, implemented: false },
    grade: { available: true, implemented: false },
    report: { available: true, implemented: false },
    publishStudentReports: { available: false, implemented: false },
    generateWorkflow: { available: true, implemented: false }
  },
  ...overrides
});

const createAssignmentDetailResult = (
  detail: AssignmentDetailJsonResponse | null = createAssignmentDetailJson(),
  overrides: Partial<AssignmentDetailResult> = {}
): AssignmentDetailResult => ({
  courseFolderId: SELECTION.courseFolderId,
  courseFolderPath: SELECTION.courseFolderPath,
  assignmentFile: SELECTION.assignmentFile,
  status: detail === null ? "failure" : "success",
  detail,
  error: null,
  refreshedAt: "2026-06-10T13:00:00.000Z",
  ...overrides
});

const createAssignmentGradeStatusJson = (
  overrides: Partial<AssignmentGradeStatusJsonResponse> = {}
): AssignmentGradeStatusJsonResponse => ({
  schemaVersion: 1,
  commandName: "assignment grade-status",
  status: "success",
  exitCode: 0,
  diagnostics: [],
  assignment: {
    slug: "lab02",
    title: "Lab 02",
    file: ASSIGNMENT_FILE,
    status: "active"
  },
  course: { slug: "csc1120", title: "CSC1120" },
  term: { slug: "27s1", title: "Spring 2027" },
  target: { sections: ["001", "002"], sectionCount: 2, studentCount: 4, activeStudentCount: 4 },
  grading: {
    enabled: true,
    resolvedFrom: "course_default",
    mode: "custom-workflow",
    workflow: ".github/workflows/grade.yml",
    artifact: "grading-results",
    resultFile: "results.json",
    workflowRef: "main"
  },
  summary: {
    totalRepositories: 4,
    queued: 0,
    inProgress: 1,
    completed: 2,
    successful: 1,
    failed: 1,
    cancelled: 0,
    timedOut: 0,
    missing: 1,
    unknown: 0,
    blocked: 0,
    needsAttention: 2,
    readyForReport: false
  },
  repositories: [
    {
      studentUsername: "ada.course",
      studentId: "s001",
      githubUsername: "adalovelace",
      section: "001",
      repository: "graider-sandbox/csc1120-lab02-ada",
      workflow: ".github/workflows/grade.yml",
      ref: "main",
      runId: 123,
      runUrl: "https://github.com/graider-sandbox/csc1120-lab02-ada/actions/runs/123",
      status: "completed",
      conclusion: "success",
      gradingResult: "passed",
      startedAt: "2026-06-12T17:32:49Z",
      completedAt: "2026-06-12T17:33:39Z",
      selectionStrategy: "latest_configured_workflow_run",
      reason: "success",
      needsAttention: false,
      diagnostics: []
    },
    {
      studentId: null,
      githubUsername: "github-only",
      section: "002",
      repository: "graider-sandbox/csc1120-lab02-github-only",
      workflow: ".github/workflows/grade.yml",
      ref: "main",
      runId: null,
      runUrl: null,
      status: "completed",
      conclusion: "failure",
      gradingResult: "failed",
      startedAt: "2026-06-12T18:00:00Z",
      completedAt: "2026-06-12T18:05:00Z",
      selectionStrategy: "latest_configured_workflow_run",
      reason: "tests_failed",
      needsAttention: true,
      diagnostics: []
    },
    {
      studentId: "s003",
      githubUsername: "linchen",
      section: "001",
      repository: "graider-sandbox/csc1120-lab02-lin",
      workflow: ".github/workflows/grade.yml",
      ref: "main",
      runId: null,
      runUrl: null,
      status: "in_progress",
      conclusion: null,
      startedAt: "2026-06-12T19:10:00Z",
      completedAt: null,
      selectionStrategy: "latest_configured_workflow_run",
      reason: "workflow_running",
      needsAttention: false,
      diagnostics: []
    },
    {
      studentId: "s004",
      githubUsername: "missingrepo",
      section: "002",
      repository: "graider-sandbox/csc1120-lab02-missing",
      workflow: ".github/workflows/grade.yml",
      ref: "main",
      runId: null,
      runUrl: null,
      status: "missing",
      conclusion: null,
      startedAt: null,
      completedAt: null,
      selectionStrategy: "latest_configured_workflow_run",
      reason: "no_workflow_run_found",
      needsAttention: true,
      diagnostics: []
    }
  ],
  actions: {},
  ...overrides
});

const createAssignmentGradeStatusResult = (
  gradeStatus: AssignmentGradeStatusJsonResponse | null = createAssignmentGradeStatusJson(),
  overrides: Partial<AssignmentGradeStatusResult> = {}
): AssignmentGradeStatusResult => ({
  courseFolderId: SELECTION.courseFolderId,
  courseFolderPath: SELECTION.courseFolderPath,
  assignmentFile: SELECTION.assignmentFile,
  status: gradeStatus === null ? "failure" : "success",
  gradeStatus,
  error: null,
  refreshedAt: "2026-06-10T16:00:00.000Z",
  ...overrides
});

const createRepositoryDownloadResult = (
  overrides: Partial<AssignmentRepositoryDownloadResult> = {}
): AssignmentRepositoryDownloadResult => ({
  status: "success",
  destination: "/Users/sean/Downloads/lab02",
  repositoryMode: "individual",
  totalTargets: 2,
  clonedCount: 2,
  failedCount: 0,
  targets: [
    {
      targetId: "student-alpha",
      repositoryName: "27s1-csc1120-lab02-alpha",
      localPath: "/Users/sean/Downloads/lab02/27s1-csc1120-lab02-alpha",
      status: "cloned",
      studentIds: ["alpha"],
      githubUsernames: ["alpha-gh"],
      diagnostics: []
    },
    {
      targetId: "student-beta",
      repositoryName: "27s1-csc1120-lab02-beta",
      localPath: "/Users/sean/Downloads/lab02/27s1-csc1120-lab02-beta",
      status: "cloned",
      studentIds: ["beta"],
      githubUsernames: ["beta-gh"],
      diagnostics: []
    }
  ],
  diagnostics: [],
  ...overrides
});

const mockGraiderUI = (api: Partial<GraiderUIApi>): GraiderUIApi => {
  const graiderUI = {
    getAppInfo: vi.fn().mockResolvedValue({ name: "Graider", version: "0.1.0" }),
    checkGitHubAuth: vi.fn().mockResolvedValue({
      status: "connected",
      username: null,
      diagnostic: null,
      diagnosticCode: null
    }),
    selectCourseFolder: vi.fn().mockResolvedValue({ canceled: true, courseFolder: null }),
    listCourseFolders: vi.fn().mockResolvedValue([]),
    removeCourseFolder: vi.fn().mockResolvedValue(undefined),
    refreshCourseFolder: vi.fn(),
    refreshDashboard: vi.fn(),
    getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult()),
    prepareAssignmentTemplateSync: vi.fn().mockResolvedValue({
      available: false,
      repositoryCount: 0,
      templateRepository: null,
      recordedTemplateRevision: null
    }),
    executeAssignmentTemplateSync: vi.fn(),
    onAssignmentTemplateSyncProgress: vi.fn(() => () => undefined),
    getAssignmentGroupConfig: vi.fn().mockResolvedValue({
      status: "ready",
      repositoryMode: "individual",
      groupsFile: "groups.csv",
      groupsCsv: "group_id,student_id\n",
      groupCount: 0,
      groupedStudentCount: 0,
      ungroupedActiveStudentCount: 3,
      diagnostics: []
    }),
    getAssignmentApplyPreview: vi.fn(),
    getAssignmentGradePreview: vi.fn(),
    getAssignmentGradeStatus: vi.fn().mockResolvedValue(createAssignmentGradeStatusResult()),
    getAssignmentGradingLifecycle: vi
      .fn()
      .mockResolvedValue(createDefaultAssignmentGradingLifecycle()),
    getFacultyReport: vi.fn(),
    applyAssignment: vi.fn(),
    gradeAssignment: vi.fn(),
    ...api
  };

  Object.defineProperty(window, "graiderUI", {
    configurable: true,
    value: graiderUI
  });

  return graiderUI as unknown as GraiderUIApi;
};

const mockAppliedGraiderUI = (api: Partial<GraiderUIApi>): GraiderUIApi =>
  mockGraiderUI({
    getAssignmentDetail: vi
      .fn()
      .mockResolvedValue(
        createAssignmentDetailResult(
          createAssignmentDetailJson({ applyState: { status: "applied" } })
        )
      ),
    ...api
  });

const createLifecycleResult = (
  overrides: Partial<Extract<AssignmentGradingLifecycleResult, { status: "success" }>> = {}
): AssignmentGradingLifecycleResult => ({
  status: "success",
  students: [],
  totalStudentCount: 0,
  gradingDoneCount: 0,
  publishedCount: 0,
  unknownStatusCount: 0,
  pointsPossible: 0,
  ...overrides
});

const mockClipboard = (writeText: ReturnType<typeof vi.fn>): void => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText
    }
  });
};

const createAccessPageResult = (overrides = {}) => ({
  schemaVersion: 1 as const,
  assignmentFile: ASSIGNMENT_FILE,
  termCode: "27s1",
  assignmentSlug: "lab02",
  outputPath: "terms/27s1/notifications/lab02/student-repositories.html",
  pagesRepository: "csc1120/csc1120pages",
  pagesRepositoryFolderSelected: true,
  pagesUrl:
    "https://graider-sandbox.github.io/csc1120/terms/27s1/notifications/lab02/student-repositories.html",
  generatedAt: null,
  exists: false,
  status: "partial" as const,
  summary: { activeStudents: 3, includedStudents: 2, skippedInactive: 1, missingRepository: 1 },
  rows: [],
  diagnostics: [{ message: "1 active student is missing a repository link." }],
  ...overrides
});

const createAccessPagePublishResult = (overrides = {}) => ({
  schemaVersion: 1 as const,
  assignmentFile: ASSIGNMENT_FILE,
  termCode: "27s1",
  assignmentSlug: "lab02",
  outputPath: "terms/27s1/notifications/lab02/student-repositories.html",
  pagesUrl:
    "https://graider-sandbox.github.io/csc1120/terms/27s1/notifications/lab02/student-repositories.html",
  status: "uncommitted" as const,
  checks: {
    pagesRepositoryFolderSelected: true,
    fileExists: true,
    isGitRepository: true,
    currentBranch: "main",
    hasUncommittedAccessPage: true,
    hasUncommittedOtherChanges: false,
    upstreamBranch: "origin/main",
    aheadCount: 0,
    behindCount: 0,
    pagesUrlAvailable: true,
    remoteMatchesConfiguredRepository: true
  },
  suggestedCommands: [
    "git add 'terms/27s1/notifications/lab02/student-repositories.html'",
    "git commit -m 'Add Lab 02 student repository access page'",
    "git push"
  ],
  diagnostics: [{ message: "The access page exists locally but has not been committed yet." }],
  ...overrides
});

const renderAssignmentDetailPage = (
  props: Partial<ComponentProps<typeof AssignmentDetailPage>> = {}
) =>
  render(
    <AssignmentDetailPage
      selection={SELECTION}
      onPreviewApply={vi.fn()}
      onPreviewGrade={vi.fn()}
      onViewFacultyReport={vi.fn()}
      onViewGradeStatus={vi.fn()}
      {...props}
    />
  );

const refreshGradeStatus = async (): Promise<void> => {
  const refresh = await screen.findByRole("button", { name: "Refresh grade status" });
  fireEvent.click(refresh);
  await waitFor(() => expect(refresh).toBeEnabled());
};

const openOverflowMenu = async (): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name: "More assignment actions" }));
};

const clickOverflowItem = async (label: string): Promise<void> => {
  await openOverflowMenu();
  // The menu item's accessible name is its label immediately followed by its
  // caption (no separator), so match on the label as a prefix.
  fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(`^${label}`, "u") }));
};

describe("AssignmentDetailPage", () => {
  it("does not request remote grade status on mount, selection changes, or detail refresh", async () => {
    const api = mockGraiderUI({});
    const props = {
      onPreviewApply: vi.fn(),
      onPreviewGrade: vi.fn(),
      onViewFacultyReport: vi.fn(),
      onViewGradeStatus: vi.fn()
    };
    const view = renderAssignmentDetailPage(props);
    await screen.findByRole("heading", { level: 2, name: "Students" });
    expect(screen.getByRole("button", { name: "Needs grading 2" })).toBeEnabled();
    expect(api.getAssignmentGradeStatus).not.toHaveBeenCalled();

    const selections = [
      { ...SELECTION, assignmentFile: "terms/27s1/assignments/lab03/assignment.yml" },
      { ...SELECTION, courseFolderId: "another-course" },
      { ...SELECTION, courseFolderPath: "/courses/another-course" }
    ];
    for (const selection of selections) {
      view.rerender(<AssignmentDetailPage {...props} selection={selection} />);
      await waitFor(() =>
        expect(api.getAssignmentDetail).toHaveBeenLastCalledWith({
          courseFolderId: selection.courseFolderId,
          courseFolderPath: selection.courseFolderPath,
          assignmentFile: selection.assignmentFile
        })
      );
      expect(api.getAssignmentGradeStatus).not.toHaveBeenCalled();
    }
    fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));
    await waitFor(() => expect(api.getAssignmentDetail).toHaveBeenCalledTimes(5));
    expect(api.getAssignmentGradeStatus).not.toHaveBeenCalled();
    await refreshGradeStatus();
    expect(api.getAssignmentGradeStatus).toHaveBeenCalledExactlyOnceWith({
      courseFolderId: SELECTION.courseFolderId,
      courseFolderPath: "/courses/another-course",
      assignmentFile: SELECTION.assignmentFile
    });
  });

  it("fetches grade status only on explicit refresh and keeps pending status independent of detail", async () => {
    let finishStatus: (result: AssignmentGradeStatusResult) => void = () => undefined;
    const pendingStatus = new Promise<AssignmentGradeStatusResult>((resolve) => {
      finishStatus = resolve;
    });
    const api = mockGraiderUI({ getAssignmentGradeStatus: vi.fn().mockReturnValue(pendingStatus) });
    renderAssignmentDetailPage();
    const refresh = await screen.findByRole("button", { name: "Refresh grade status" });
    fireEvent.click(refresh);
    expect(api.getAssignmentGradeStatus).toHaveBeenCalledExactlyOnceWith({
      courseFolderId: SELECTION.courseFolderId,
      courseFolderPath: SELECTION.courseFolderPath,
      assignmentFile: SELECTION.assignmentFile
    });
    expect(refresh).toBeDisabled();
    expect(screen.getByText("Loading grade status summary...")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Lab 02" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Needs grading 2" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));
    await waitFor(() => expect(api.getAssignmentDetail).toHaveBeenCalledTimes(2));
    expect(api.getAssignmentGradeStatus).toHaveBeenCalledTimes(1);
    await act(async () => finishStatus(createAssignmentGradeStatusResult()));
    expect(refresh).toBeEnabled();
    expect(
      within(screen.getByLabelText("Grade status summary")).getByText("s001")
    ).toBeInTheDocument();
  });

  it.each(["rejection", "failure"] as const)(
    "keeps detail and retry available after grade status %s",
    async (outcome) => {
      const readStatus = vi.fn().mockResolvedValue(createAssignmentGradeStatusResult());
      if (outcome === "rejection")
        readStatus.mockRejectedValueOnce(new Error("Remote unavailable"));
      else
        readStatus.mockResolvedValueOnce(
          createAssignmentGradeStatusResult(null, {
            error: {
              code: "assignment_grade_status_failed",
              message: "Remote unavailable",
              exitCode: null,
              stdoutSnippet: null,
              stderrSnippet: null
            }
          })
        );
      mockGraiderUI({ getAssignmentGradeStatus: readStatus });
      renderAssignmentDetailPage();
      fireEvent.click(await screen.findByRole("button", { name: "Refresh grade status" }));
      const summary = screen.getByLabelText("Grade status summary");
      expect(await within(summary).findByRole("alert")).toHaveTextContent(
        "Unable to load grade status summary."
      );
      expect(screen.getByRole("heading", { level: 1, name: "Lab 02" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Needs grading 2" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Refresh grade status" }));
      expect(await within(summary).findByText("s001")).toBeInTheDocument();
      expect(within(summary).queryByRole("alert")).toBeNull();
      expect(readStatus).toHaveBeenCalledTimes(2);
    }
  );

  it.each(["rejection", "failure"] as const)(
    "preserves the last fetched status when an explicit refresh ends in %s",
    async (outcome) => {
      const readStatus = vi.fn().mockResolvedValueOnce(createAssignmentGradeStatusResult());
      if (outcome === "rejection")
        readStatus.mockRejectedValueOnce(new Error("Remote unavailable"));
      else
        readStatus.mockResolvedValueOnce(
          createAssignmentGradeStatusResult(null, {
            error: {
              code: "assignment_grade_status_failed",
              message: "Remote unavailable",
              exitCode: null,
              stdoutSnippet: null,
              stderrSnippet: null
            }
          })
        );
      mockGraiderUI({ getAssignmentGradeStatus: readStatus });
      renderAssignmentDetailPage();
      await refreshGradeStatus();
      await refreshGradeStatus();
      const summary = screen.getByLabelText("Grade status summary");
      expect(within(summary).getByText("s001")).toBeInTheDocument();
      expect(within(summary).getByRole("alert")).toHaveTextContent(
        "Unable to load grade status summary."
      );
      expect(screen.getByRole("button", { name: "Needs grading 2" })).toBeEnabled();
    }
  );

  it.each(["success", "rejection"] as const)(
    "ignores pending grade status %s after selection changes and restores cached status on return",
    async (outcome) => {
      let finishOld: () => void = () => undefined;
      const pending = new Promise<void>((resolve) => {
        finishOld = resolve;
      });
      const readStatus = vi
        .fn()
        .mockResolvedValueOnce(createAssignmentGradeStatusResult())
        .mockImplementationOnce(async () => {
          await pending;
          if (outcome === "rejection") throw new Error("Old request failed");
          return createAssignmentGradeStatusResult(
            createAssignmentGradeStatusJson({ repositories: [] })
          );
        });
      mockGraiderUI({ getAssignmentGradeStatus: readStatus });
      const props = {
        onPreviewApply: vi.fn(),
        onPreviewGrade: vi.fn(),
        onViewFacultyReport: vi.fn(),
        onViewGradeStatus: vi.fn()
      };
      const view = renderAssignmentDetailPage(props);
      fireEvent.click(await screen.findByRole("button", { name: "Refresh grade status" }));
      expect(
        await within(screen.getByLabelText("Grade status summary")).findByText("s001")
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Refresh grade status" }));
      expect(
        within(screen.getByLabelText("Grade status summary")).getByText("s001")
      ).toBeInTheDocument();
      const otherSelection = {
        ...SELECTION,
        assignmentFile: "terms/27s1/assignments/lab03/assignment.yml"
      };
      view.rerender(<AssignmentDetailPage {...props} selection={otherSelection} />);
      const refresh = await screen.findByRole("button", { name: "Refresh grade status" });
      expect(refresh).toBeEnabled();
      expect(within(screen.getByLabelText("Grade status summary")).queryByText("s001")).toBeNull();
      await act(async () => {
        finishOld();
        await pending;
      });
      expect(within(screen.getByLabelText("Grade status summary")).queryByRole("alert")).toBeNull();
      expect(
        within(screen.getByLabelText("Grade status summary")).queryByText(
          "No student grading rows were returned."
        )
      ).toBeNull();
      view.rerender(<AssignmentDetailPage {...props} selection={SELECTION} />);
      expect(
        await within(await screen.findByLabelText("Grade status summary")).findByText("s001")
      ).toBeInTheDocument();
      expect(readStatus).toHaveBeenCalledTimes(2);
    }
  );

  it("treats not-applied template sync as a normal lifecycle state", async () => {
    const prepareAssignmentTemplateSync = vi.fn().mockResolvedValue({
      available: false,
      repositoryCount: 0,
      templateRepository: "graider-sandbox/csc1120L2Template",
      recordedTemplateRevision: null,
      blocker: {
        code: "manifest_required",
        message: "Assignment manifest is missing or unreadable. Apply the assignment first."
      }
    });
    mockGraiderUI({ prepareAssignmentTemplateSync });
    renderAssignmentDetailPage();

    expect(await screen.findByRole("button", { name: "Apply to 3 students" })).toBeInTheDocument();
    expect(prepareAssignmentTemplateSync).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Update Student Repositories/u })).toBeNull();
    expect(screen.queryByText("Student repository updates unavailable")).toBeNull();
    expect(screen.queryByText(/Assignment manifest is missing or unreadable/u)).toBeNull();
  });

  it("does not show a repository-update failure banner or button for a template-less assignment", async () => {
    // PR10-1c bug 2: a blank template repository is a valid configuration
    // (PR10-1a/PR10-1b), and repository template-sync genuinely cannot work
    // without one -- so this is a feature that does not apply here, not a
    // misconfiguration to explain (README sections 2.1/2.5).
    const prepareAssignmentTemplateSync = vi.fn().mockResolvedValue({
      available: false,
      repositoryCount: 0,
      templateRepository: null,
      recordedTemplateRevision: null,
      blocker: {
        code: "template_required",
        message: "Configure an assignment template before updating repositories."
      }
    });
    mockAppliedGraiderUI({ prepareAssignmentTemplateSync });
    renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await waitFor(() => expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1));

    expect(screen.queryByText("Student repository updates unavailable")).toBeNull();
    expect(
      screen.queryByText("Configure an assignment template before updating repositories.")
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Update Student Repositories/u })).toBeNull();
  });

  it("offers a trusted single-repository update action for individual student rows", async () => {
    const prepareAssignmentTemplateSync = vi
      .fn()
      .mockResolvedValueOnce({
        available: true,
        repositoryCount: 3,
        templateRepository: "graider-sandbox/csc1120L2Template",
        recordedTemplateRevision: "0123456789abcdef"
      })
      .mockResolvedValueOnce({
        available: true,
        repositoryCount: 1,
        templateRepository: "graider-sandbox/csc1120L2Template",
        recordedTemplateRevision: "0123456789abcdef",
        selectedRepository: {
          studentId: "s001",
          repository: "graider-sandbox/csc1120-lab02-ada"
        }
      });
    const executeAssignmentTemplateSync = vi.fn();
    mockAppliedGraiderUI({ prepareAssignmentTemplateSync, executeAssignmentTemplateSync });
    renderAssignmentDetailPage();
    await refreshGradeStatus();

    await waitFor(() => expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Update repository for s001" }));
    const dialog = await screen.findByRole("dialog", { name: "Update repository for s001" });
    // Scoped to the preview's detail grid: "s001" also appears in the typed
    // confirmation word prompt below the preview.
    expect(within(dialog).getByText("s001", { selector: "dd span" })).toBeInTheDocument();
    expect(within(dialog).getByText("graider-sandbox/csc1120-lab02-ada")).toBeInTheDocument();
    expect(within(dialog).getByText("graider-sandbox/csc1120L2Template")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(executeAssignmentTemplateSync).not.toHaveBeenCalled();
  });

  it("executes a confirmed single-repository update without renderer repository coordinates", async () => {
    const prepareAssignmentTemplateSync = vi
      .fn()
      .mockResolvedValueOnce({
        available: true,
        repositoryCount: 3,
        templateRepository: "graider-sandbox/csc1120L2Template",
        recordedTemplateRevision: "0123456789abcdef"
      })
      .mockResolvedValueOnce({
        available: true,
        repositoryCount: 1,
        templateRepository: "graider-sandbox/csc1120L2Template",
        recordedTemplateRevision: "0123456789abcdef",
        selectedRepository: {
          studentId: "s001",
          repository: "graider-sandbox/csc1120-lab02-ada"
        }
      });
    const executeAssignmentTemplateSync = vi.fn().mockResolvedValue({
      status: "success",
      outcomes: [{ studentId: "s001", status: "updated" }]
    });
    mockAppliedGraiderUI({ prepareAssignmentTemplateSync, executeAssignmentTemplateSync });
    renderAssignmentDetailPage();
    await refreshGradeStatus();

    await waitFor(() => expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Update repository for s001" }));
    const dialog = await screen.findByRole("dialog", { name: "Update repository for s001" });
    fireEvent.click(
      within(dialog).getByLabelText(
        "I understand this will update this student repository or create a pull request."
      )
    );
    const confirmButton = within(dialog).getByRole("button", { name: "Update Repository" });
    expect(confirmButton).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Type s001 to confirm/u }), {
      target: { value: "s001" }
    });
    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(executeAssignmentTemplateSync).toHaveBeenCalledWith({
        courseFolderId: SELECTION.courseFolderId,
        courseFolderPath: SELECTION.courseFolderPath,
        assignmentFile: SELECTION.assignmentFile,
        studentId: "s001",
        confirmed: true
      })
    );
    expect(await screen.findByText("Updated")).toBeInTheDocument();
  });

  it("disables single and bulk template-sync actions while a single update is pending", async () => {
    let resolveExecution: (value: { status: "success"; outcomes: [] }) => void = () => undefined;
    let progressListener:
      | ((progress: {
          current: number;
          total: number;
          studentId: string;
          repository: string;
        }) => void)
      | undefined;
    const prepareAssignmentTemplateSync = vi
      .fn()
      .mockResolvedValueOnce({
        available: true,
        repositoryCount: 3,
        templateRepository: "graider-sandbox/csc1120L2Template",
        recordedTemplateRevision: "0123456789abcdef"
      })
      .mockResolvedValueOnce({
        available: true,
        repositoryCount: 1,
        templateRepository: "graider-sandbox/csc1120L2Template",
        recordedTemplateRevision: "0123456789abcdef",
        selectedRepository: {
          studentId: "s001",
          repository: "graider-sandbox/csc1120-lab02-ada"
        }
      });
    mockAppliedGraiderUI({
      prepareAssignmentTemplateSync,
      executeAssignmentTemplateSync: vi.fn(
        async () =>
          await new Promise<{ status: "success"; outcomes: [] }>((resolve) => {
            resolveExecution = resolve;
          })
      ),
      onAssignmentTemplateSyncProgress: vi.fn((listener) => {
        progressListener = listener;
        return () => undefined;
      })
    });
    renderAssignmentDetailPage();
    await refreshGradeStatus();

    await waitFor(() => expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Update repository for s001" }));
    const dialog = await screen.findByRole("dialog", { name: "Update repository for s001" });
    fireEvent.click(
      within(dialog).getByLabelText(
        "I understand this will update this student repository or create a pull request."
      )
    );
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Type s001 to confirm/u }), {
      target: { value: "s001" }
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Update Repository" }));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Updating Student Repositories..." })
      ).toBeDisabled()
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("Updating repository")).toBeInTheDocument();
    expect(
      screen.getByText("Updating s001 · graider-sandbox/csc1120-lab02-ada...")
    ).toBeInTheDocument();
    progressListener?.({
      current: 1,
      total: 1,
      studentId: "s001",
      repository: "graider-sandbox/csc1120-lab02-ada"
    });
    expect(
      await screen.findByText("Repository 1 of 1 · s001 · graider-sandbox/csc1120-lab02-ada")
    ).toBeInTheDocument();
    for (const action of screen.getAllByRole("button", { name: /Update repository for /u })) {
      expect(action).toBeDisabled();
    }
    resolveExecution({ status: "success", outcomes: [] });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Update Student Repositories" })).not.toBeDisabled()
    );
    // The in-flight OperationStatusBar is gone; the success toast that
    // replaces it is a different role="status" element.
    expect(screen.queryByText("Updating repository")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Student repositories updated.");
  });

  it("does not expose per-student updates for group repositories", async () => {
    mockGraiderUI({
      getAssignmentGroupConfig: vi.fn().mockResolvedValue({
        status: "ready",
        repositoryMode: "group",
        groupsFile: "groups.csv",
        groupsCsv: "group_id,student_id\ng1,s001\n",
        groupCount: 1,
        groupedStudentCount: 1,
        ungroupedActiveStudentCount: 2,
        diagnostics: []
      })
    });
    renderAssignmentDetailPage();

    await screen.findByText("Grade status summary");
    expect(screen.queryByRole("button", { name: "Update repository for s001" })).toBeNull();
  });

  it("uses template-sync preparation to control action availability and show a blocker", async () => {
    const prepareAssignmentTemplateSync = vi.fn().mockResolvedValue({
      available: false,
      repositoryCount: 0,
      templateRepository: "graider-sandbox/csc1120L2Template",
      recordedTemplateRevision: null,
      blocker: {
        code: "manifest_missing",
        message: "Apply this assignment before updating student repositories."
      }
    });
    mockAppliedGraiderUI({ prepareAssignmentTemplateSync });
    renderAssignmentDetailPage();

    const action = await screen.findByRole("button", {
      name: "Update Student Repositories"
    });
    // The button is already present while asynchronous preparation is pending.
    expect(
      await screen.findByText("Apply this assignment before updating student repositories.")
    ).toBeInTheDocument();
    expect(action).toBeDisabled();
    expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1);
    expect(prepareAssignmentTemplateSync).toHaveBeenCalledWith({
      courseFolderId: SELECTION.courseFolderId,
      courseFolderPath: SELECTION.courseFolderPath,
      assignmentFile: SELECTION.assignmentFile
    });
  });

  it("keeps partial Apply incomplete and offers recovery after reopening the assignment", async () => {
    const onPreviewApply = vi.fn();
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(
        createAssignmentDetailResult(
          createAssignmentDetailJson({
            applyState: {
              status: "partially_applied",
              savedDiagnostics: [
                {
                  code: "github_permission_denied",
                  severity: "error",
                  message: "Last recorded failed operation: verify_repository_baseline.",
                  context: {
                    operationType: "verify_repository_baseline",
                    repositoryName: "course-lab-student1",
                    statusCode: 403,
                    remediation: "Review Faculty settings before Preview Apply."
                  }
                }
              ]
            }
          })
        )
      )
    });
    renderAssignmentDetailPage({ onPreviewApply });
    fireEvent.click(await screen.findByRole("button", { name: "Finish Apply" }));
    expect(screen.getByText("Applied").closest("li")).toHaveClass("lifecycle-strip__step--blocked");
    expect(screen.getByText("Applied").closest("li")).not.toHaveClass(
      "lifecycle-strip__step--complete"
    );
    expect(screen.getByText("Setup requires attention")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue grading" })).toBeNull();
    expect(onPreviewApply).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Review saved Apply failures" }));
    expect(
      screen.getByRole("heading", { name: "Saved Apply failures — awaiting re-verification" })
    ).toBeVisible();
    expect(screen.getByText("Saved Apply failures — awaiting re-verification")).toBeInTheDocument();
    expect(screen.getByText("course-lab-student1")).toBeInTheDocument();
    expect(screen.getByText("403")).toBeInTheDocument();
    expect(screen.getByText("Review Faculty settings before Preview Apply.")).toBeInTheDocument();
  });

  it.each([undefined, null, { message: "unsafe saved evidence" }])(
    "explains unavailable saved failure details for absent or malformed evidence %s",
    async (savedDiagnostics) => {
      mockGraiderUI({
        getAssignmentDetail: vi.fn().mockResolvedValue(
          createAssignmentDetailResult(
            createAssignmentDetailJson({
              applyState: { status: "partially_applied", savedDiagnostics }
            })
          )
        )
      });
      renderAssignmentDetailPage();
      fireEvent.click(await screen.findByRole("button", { name: "Review saved Apply failures" }));
      expect(screen.getByText(/Saved Apply failure details are unavailable/u)).toBeVisible();
      expect(screen.queryByText("unsafe saved evidence")).toBeNull();
      expect(
        screen.queryByRole("heading", { name: "Saved Apply failures — awaiting re-verification" })
      ).toBeNull();
    }
  );

  it("treats partially applied assignments as eligible for template-sync preparation", async () => {
    const prepareAssignmentTemplateSync = vi.fn().mockResolvedValue({
      available: true,
      repositoryCount: 3,
      templateRepository: "graider-sandbox/csc1120L2Template",
      recordedTemplateRevision: "0123456789abcdef"
    });
    mockGraiderUI({
      getAssignmentDetail: vi
        .fn()
        .mockResolvedValue(
          createAssignmentDetailResult(
            createAssignmentDetailJson({ applyState: { status: "partially_applied" } })
          )
        ),
      prepareAssignmentTemplateSync
    });
    renderAssignmentDetailPage();

    const action = await screen.findByRole("button", { name: "Update Student Repositories" });
    await waitFor(() => expect(action).toBeEnabled());
    expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1);
  });

  it("refreshes from not applied to applied and then prepares current template-sync state", async () => {
    const getAssignmentDetail = vi
      .fn()
      .mockResolvedValueOnce(createAssignmentDetailResult())
      .mockResolvedValueOnce(
        createAssignmentDetailResult(
          createAssignmentDetailJson({ applyState: { status: "applied" } }),
          { refreshedAt: "2026-06-10T14:00:00.000Z" }
        )
      );
    const prepareAssignmentTemplateSync = vi.fn().mockResolvedValue({
      available: true,
      repositoryCount: 3,
      templateRepository: "graider-sandbox/csc1120L2Template",
      recordedTemplateRevision: "new-revision"
    });
    mockGraiderUI({ getAssignmentDetail, prepareAssignmentTemplateSync });
    renderAssignmentDetailPage();

    await screen.findByRole("button", { name: "Apply to 3 students" });
    expect(prepareAssignmentTemplateSync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));

    await waitFor(() => expect(getAssignmentDetail).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByRole("button", { name: "Update Student Repositories" })
    ).toBeEnabled();
  });

  it("refreshes from applied to not applied and clears stale template-sync guidance", async () => {
    const getAssignmentDetail = vi
      .fn()
      .mockResolvedValueOnce(
        createAssignmentDetailResult(
          createAssignmentDetailJson({ applyState: { status: "applied" } })
        )
      )
      .mockResolvedValueOnce(createAssignmentDetailResult());
    const prepareAssignmentTemplateSync = vi.fn().mockResolvedValue({
      available: false,
      repositoryCount: 0,
      templateRepository: "graider-sandbox/csc1120L2Template",
      recordedTemplateRevision: null,
      blocker: {
        code: "manifest_required",
        message: "Assignment manifest is missing or unreadable."
      }
    });
    mockGraiderUI({ getAssignmentDetail, prepareAssignmentTemplateSync });
    renderAssignmentDetailPage();

    expect(await screen.findByText("Assignment manifest is missing or unreadable.")).toBeVisible();
    expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));

    await screen.findByRole("button", { name: "Apply to 3 students" });
    await waitFor(() => {
      expect(screen.queryByText("Student repository updates unavailable")).toBeNull();
      expect(screen.queryByText("Assignment manifest is missing or unreadable.")).toBeNull();
      expect(screen.queryByRole("button", { name: /Update Student Repositories/u })).toBeNull();
    });
    expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1);
  });

  it("ignores an older template-sync preparation response after refresh", async () => {
    const resolvers: Array<(value: AssignmentTemplateSyncAvailability) => void> = [];
    const prepareAssignmentTemplateSync = vi.fn(
      async () =>
        await new Promise<AssignmentTemplateSyncAvailability>((resolve) => {
          resolvers.push(resolve);
        })
    );
    const getAssignmentDetail = vi
      .fn()
      .mockResolvedValueOnce(
        createAssignmentDetailResult(
          createAssignmentDetailJson({ applyState: { status: "applied" } })
        )
      )
      .mockResolvedValueOnce(
        createAssignmentDetailResult(
          createAssignmentDetailJson({ applyState: { status: "applied" } }),
          { refreshedAt: "2026-06-10T14:00:00.000Z" }
        )
      );
    mockGraiderUI({ getAssignmentDetail, prepareAssignmentTemplateSync });
    renderAssignmentDetailPage();

    await waitFor(() => expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));
    await waitFor(() => expect(prepareAssignmentTemplateSync).toHaveBeenCalledTimes(2));

    resolvers[1]?.({
      available: true,
      repositoryCount: 3,
      templateRepository: "graider-sandbox/csc1120L2Template",
      recordedTemplateRevision: "current-revision"
    });
    const action = await screen.findByRole("button", { name: "Update Student Repositories" });
    await waitFor(() => expect(action).toBeEnabled());

    resolvers[0]?.({
      available: false,
      repositoryCount: 0,
      templateRepository: "graider-sandbox/csc1120L2Template",
      recordedTemplateRevision: null,
      blocker: { code: "manifest_required", message: "Stale manifest warning." }
    });
    await waitFor(() => {
      expect(action).toBeEnabled();
      expect(screen.queryByText("Stale manifest warning.")).toBeNull();
    });
  });

  it("opens template-sync confirmation with preview details and cancel never executes", async () => {
    const executeAssignmentTemplateSync = vi.fn();
    mockAppliedGraiderUI({
      prepareAssignmentTemplateSync: vi.fn().mockResolvedValue({
        available: true,
        repositoryCount: 3,
        templateRepository: "graider-sandbox/csc1120L2Template",
        recordedTemplateRevision: "0123456789abcdef"
      }),
      executeAssignmentTemplateSync
    });
    renderAssignmentDetailPage();

    const action = await screen.findByRole("button", { name: "Update Student Repositories" });
    await waitFor(() => expect(action).toBeEnabled());
    fireEvent.click(action);

    const dialog = screen.getByRole("dialog", { name: "Update Student Repositories" });
    expect(within(dialog).getByText(/3 student repositories/u)).toBeInTheDocument();
    expect(within(dialog).getByText("graider-sandbox/csc1120L2Template")).toBeInTheDocument();
    expect(within(dialog).getByText("0123456789abcdef")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/clean template changes are applied automatically/iu)
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/conflicts create a pull request/iu)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(executeAssignmentTemplateSync).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Update Student Repositories" })).toBeNull();
  });

  it("executes template sync once, prevents duplicate confirmation, and renders mixed student results", async () => {
    let resolveExecution: (
      value: Awaited<ReturnType<GraiderUIApi["executeAssignmentTemplateSync"]>>
    ) => void = () => undefined;
    const executeAssignmentTemplateSync = vi.fn(
      async () =>
        await new Promise<Awaited<ReturnType<GraiderUIApi["executeAssignmentTemplateSync"]>>>(
          (resolve) => {
            resolveExecution = resolve;
          }
        )
    );
    let progressListener:
      | ((progress: {
          current: number;
          total: number;
          studentId: string;
          repository: string;
        }) => void)
      | undefined;
    mockAppliedGraiderUI({
      prepareAssignmentTemplateSync: vi.fn().mockResolvedValue({
        available: true,
        repositoryCount: 6,
        templateRepository: "graider-sandbox/csc1120L2Template",
        recordedTemplateRevision: "0123456789abcdef"
      }),
      executeAssignmentTemplateSync,
      onAssignmentTemplateSyncProgress: vi.fn((listener) => {
        progressListener = listener;
        return () => undefined;
      })
    });
    renderAssignmentDetailPage();
    await refreshGradeStatus();

    const action = await screen.findByRole("button", { name: "Update Student Repositories" });
    await waitFor(() => expect(action).toBeEnabled());
    fireEvent.click(action);
    const dialog = screen.getByRole("dialog", { name: "Update Student Repositories" });
    fireEvent.click(
      within(dialog).getByLabelText(
        "I understand this will update student repositories or create pull requests."
      )
    );
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Type Lab 02 to confirm/u }), {
      target: { value: "Lab 02" }
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Update repositories" }));

    const confirming = within(dialog).getByRole("button", { name: "Confirming…" });
    expect(confirming).toBeDisabled();
    fireEvent.click(confirming);
    expect(executeAssignmentTemplateSync).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("Updating student repositories")).toBeInTheDocument();
    expect(
      screen.getByText("Synchronizing template changes across student repositories...")
    ).toBeInTheDocument();
    expect(executeAssignmentTemplateSync).toHaveBeenCalledWith({
      courseFolderId: SELECTION.courseFolderId,
      courseFolderPath: SELECTION.courseFolderPath,
      assignmentFile: SELECTION.assignmentFile,
      confirmed: true
    });

    progressListener?.({
      current: 1,
      total: 6,
      studentId: "s001",
      repository: "graider-sandbox/csc1120-lab02-ada"
    });
    expect(
      await screen.findByText("Repository 1 of 6 · s001 · graider-sandbox/csc1120-lab02-ada")
    ).toBeInTheDocument();
    progressListener?.({
      current: 2,
      total: 6,
      studentId: "s002",
      repository: "graider-sandbox/csc1120-lab02-grace"
    });
    expect(
      await screen.findByText("Repository 2 of 6 · s002 · graider-sandbox/csc1120-lab02-grace")
    ).toBeInTheDocument();

    resolveExecution({
      status: "partial_success",
      outcomes: [
        { studentId: "s001", status: "updated" },
        { studentId: "s002", status: "already_current" },
        {
          studentId: "s003",
          status: "pull_request_created",
          pullRequest: { number: 31, url: "https://github.com/org/repo/pull/31" }
        },
        {
          studentId: "s004",
          status: "pull_request_pending",
          pullRequest: { number: 32, url: "https://github.com/org/repo/pull/32" }
        },
        {
          studentId: "s005",
          status: "baseline_required",
          message: "No exact historical match was found. Initialize the baseline manually."
        },
        {
          studentId: "s006",
          status: "failed",
          failureStage: "push_failed",
          message: "Push to student repository was rejected."
        }
      ]
    });

    const results = await screen.findByLabelText("Template update results");
    // The in-flight OperationStatusBar is gone; the success toast that
    // replaces it is a different role="status" element.
    expect(screen.queryByText("Updating student repositories")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Student repositories updated.");
    progressListener?.({
      current: 6,
      total: 6,
      studentId: "stale",
      repository: "graider-sandbox/stale"
    });
    expect(screen.queryByText("Updating student repositories")).toBeNull();
    expect(within(results).getByText("s001")).toBeInTheDocument();
    expect(within(results).getByText("Updated")).toBeInTheDocument();
    expect(within(results).getByText("Already current")).toBeInTheDocument();
    expect(
      within(results).getByText("Pull request created — student action required")
    ).toBeInTheDocument();
    expect(
      within(results).getByText("Pull request pending — student action required")
    ).toBeInTheDocument();
    expect(within(results).getByText("Baseline required")).toBeInTheDocument();
    expect(
      within(results).getByText(
        "No exact historical match was found. Initialize the baseline manually."
      )
    ).toBeInTheDocument();
    expect(within(results).getByText("Failed")).toBeInTheDocument();
    expect(
      within(results).getByText("Push to student repository was rejected.")
    ).toBeInTheDocument();
    expect(within(results).getByRole("link", { name: "Open pull request #31" })).toHaveAttribute(
      "href",
      "https://github.com/org/repo/pull/31"
    );
    expect(within(results).queryByText(/graider\/template-update/u)).toBeNull();
    expect(screen.getByLabelText("Grade status summary")).toBeInTheDocument();
    expect(screen.getByText("s003", { selector: "td" })).toBeInTheDocument();
  });

  it.each(["success", "rejection"] as const)(
    "ignores template-sync execution %s after switching assignments",
    async (outcome) => {
      let finish: () => void = () => undefined;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const executeAssignmentTemplateSync = vi.fn(async () => {
        await pending;
        if (outcome === "rejection") throw new Error("Old assignment failed");
        return {
          status: "success" as const,
          outcomes: [{ studentId: "old-assignment-student", status: "updated" as const }]
        };
      });
      const api = mockAppliedGraiderUI({
        prepareAssignmentTemplateSync: vi.fn().mockResolvedValue({
          available: true,
          repositoryCount: 1,
          templateRepository: "graider-sandbox/csc1120L2Template",
          recordedTemplateRevision: "recorded-revision"
        }),
        executeAssignmentTemplateSync
      });
      const props = {
        onPreviewApply: vi.fn(),
        onPreviewGrade: vi.fn(),
        onViewFacultyReport: vi.fn(),
        onViewGradeStatus: vi.fn()
      };
      const view = renderAssignmentDetailPage(props);
      const action = await screen.findByRole("button", { name: "Update Student Repositories" });
      await waitFor(() => expect(action).toBeEnabled());
      fireEvent.click(action);
      const dialog = screen.getByRole("dialog", { name: "Update Student Repositories" });
      fireEvent.click(
        within(dialog).getByLabelText(
          "I understand this will update student repositories or create pull requests."
        )
      );
      fireEvent.change(within(dialog).getByRole("textbox", { name: /Type Lab 02 to confirm/u }), {
        target: { value: "Lab 02" }
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Update repositories" }));
      expect(executeAssignmentTemplateSync).toHaveBeenCalledExactlyOnceWith({
        courseFolderId: SELECTION.courseFolderId,
        courseFolderPath: SELECTION.courseFolderPath,
        assignmentFile: SELECTION.assignmentFile,
        confirmed: true
      });
      const selection = {
        ...SELECTION,
        assignmentFile: "terms/27s1/assignments/lab03/assignment.yml",
        assignmentSlug: "lab03",
        assignmentTitle: "Lab 03"
      };
      vi.mocked(api.getAssignmentDetail).mockResolvedValue(
        createAssignmentDetailResult(
          createAssignmentDetailJson({
            assignment: {
              slug: "lab03",
              title: "Lab 03",
              type: "individual",
              status: "active",
              file: selection.assignmentFile
            },
            applyState: { status: "applied" }
          }),
          { assignmentFile: selection.assignmentFile }
        )
      );
      view.rerender(<AssignmentDetailPage {...props} selection={selection} />);
      await screen.findByRole("heading", { name: "Lab 03", level: 1 });
      await waitFor(() => expect(api.prepareAssignmentTemplateSync).toHaveBeenCalledTimes(2));
      const progress = vi.mocked(api.onAssignmentTemplateSyncProgress).mock.calls[0]?.[0];
      act(() =>
        progress?.({
          current: 1,
          total: 1,
          studentId: "old-assignment-student",
          repository: "old/repository"
        })
      );
      expect(screen.queryByText("Updating student repositories")).toBeNull();
      expect(screen.queryByText(/old-assignment-student/u)).toBeNull();
      expect(screen.getByRole("button", { name: "Update Student Repositories" })).toBeDisabled();
      await act(async () => {
        finish();
        await pending;
      });
      expect(screen.queryByLabelText("Template update results")).toBeNull();
      expect(screen.queryByText("Student repositories updated.")).toBeNull();
      expect(
        screen.queryByText(
          "Unable to update student repositories. Check GitHub access and try again."
        )
      ).toBeNull();
      expect(screen.getByRole("button", { name: "Update Student Repositories" })).toBeEnabled();
    }
  );

  it("requires confirmation before deleting the local assignment and returns to the dashboard", async () => {
    const deleteAssignment = vi.fn().mockResolvedValue({
      status: "success",
      path: ASSIGNMENT_FILE,
      diagnostics: []
    });
    const onDeleted = vi.fn();
    mockGraiderUI({ deleteAssignment });
    renderAssignmentDetailPage({ onDeleted });

    await clickOverflowItem("Delete assignment");
    expect(deleteAssignment).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Delete assignment?" });
    expect(dialog).toBeInTheDocument();
    const confirmButton = within(dialog).getByRole("button", { name: "Delete assignment" });
    expect(confirmButton).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Lab 02" } });
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(deleteAssignment).toHaveBeenCalledWith({
        courseFolderId: SELECTION.courseFolderId,
        courseFolderPath: SELECTION.courseFolderPath,
        assignmentFile: ASSIGNMENT_FILE,
        confirmed: true
      })
    );
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("fetches and displays the grade workflow through the narrow API", async () => {
    const getTemplateWorkflow = vi.fn().mockResolvedValue({
      status: "success",
      repository: "graider-sandbox/csc1120L2Template",
      branch: "main",
      path: ".github/workflows/grade.yml",
      content: "name: Grade\n",
      diagnostics: []
    });
    mockGraiderUI({ getTemplateWorkflow });
    renderAssignmentDetailPage();

    fireEvent.click(await screen.findByRole("button", { name: "View workflow" }));
    await waitFor(() => expect(getTemplateWorkflow).toHaveBeenCalledTimes(1));
    expect(await screen.findByLabelText("Grade workflow draft")).toHaveValue("name: Grade\n");
    expect(screen.getByText(/Preview and confirm changes/u)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save workflow|push workflow/u })).toBeNull();
  });

  it("reloads link and grading readiness when detail recovers after provisioning", async () => {
    const api = mockGraiderUI({
      getAssignmentDetail: vi
        .fn()
        .mockResolvedValueOnce(createAssignmentDetailResult())
        .mockResolvedValue(
          createAssignmentDetailResult(
            createAssignmentDetailJson({
              applyState: { status: "applied" }
            })
          )
        ),
      getStudentRepositoryAccessPageStatus: vi
        .fn()
        .mockResolvedValueOnce(createAccessPageResult({ status: "not_ready", pagesUrl: null }))
        .mockResolvedValue(createAccessPageResult({ status: "generated", exists: true })),
      getStudentRepositoryAccessPagePublishStatus: vi
        .fn()
        .mockResolvedValue(createAccessPagePublishResult())
    });
    renderAssignmentDetailPage();
    await waitFor(() => expect(api.getStudentRepositoryAccessPageStatus).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Copy Canvas link" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));
    expect(await screen.findByRole("button", { name: "Copy Canvas link" })).toBeEnabled();
    expect(api.getStudentRepositoryAccessPageStatus).toHaveBeenCalledTimes(2);
    expect(api.getStudentRepositoryAccessPagePublishStatus).toHaveBeenCalledTimes(2);
    expect(api.getAssignmentGradingLifecycle).toHaveBeenCalledTimes(2);
    expect(api.getAssignmentGradeStatus).not.toHaveBeenCalled();
  });

  it("ignores older link status after a newer detail refresh has recovered", async () => {
    let finishOld: ((value: ReturnType<typeof createAccessPageResult>) => void) | undefined;
    const old = new Promise<ReturnType<typeof createAccessPageResult>>((resolve) => {
      finishOld = resolve;
    });
    const read = vi
      .fn()
      .mockReturnValueOnce(old)
      .mockResolvedValue(
        createAccessPageResult({
          status: "generated",
          exists: true,
          diagnostics: []
        })
      );
    mockAppliedGraiderUI({ getStudentRepositoryAccessPageStatus: read });
    renderAssignmentDetailPage();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "Copy Canvas link" })).toBeEnabled();
    if (!finishOld) throw new Error("Missing old status response");
    finishOld(createAccessPageResult({ status: "not_ready", pagesUrl: null }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Copy Canvas link" })).toBeEnabled()
    );
    expect(screen.queryByText("1 active student is missing a repository link.")).toBeNull();
  });

  it.each(["success", "failure"] as const)(
    "keeps refreshed summaries when older reads finish with %s",
    async (outcome) => {
      let finishOldReads: () => void = () => undefined;
      const oldReads = new Promise<void>((resolve) => {
        finishOldReads = resolve;
      });
      const api = mockAppliedGraiderUI({
        getAssignmentGradeStatus: vi.fn().mockResolvedValue(createAssignmentGradeStatusResult()),
        getAssignmentGradingLifecycle: vi
          .fn()
          .mockImplementationOnce(async () => {
            await oldReads;
            if (outcome === "failure") throw new Error("Old grading lifecycle failed");
            return createLifecycleResult();
          })
          .mockResolvedValue(createDefaultAssignmentGradingLifecycle()),
        getStudentRepositoryAccessPageStatus: vi
          .fn()
          .mockImplementationOnce(async () => {
            await oldReads;
            return createAccessPageResult({ status: "not_ready", pagesUrl: null });
          })
          .mockResolvedValue(
            createAccessPageResult({ status: "generated", exists: true, diagnostics: [] })
          ),
        getStudentRepositoryAccessPagePublishStatus: vi
          .fn()
          .mockImplementationOnce(async () => {
            await oldReads;
            return createAccessPagePublishResult({
              diagnostics: [{ message: "Older publish readiness" }]
            });
          })
          .mockResolvedValue(
            createAccessPagePublishResult({
              diagnostics: [{ message: "Current publish readiness" }]
            })
          )
      });
      renderAssignmentDetailPage();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Refresh assignment detail" })).toBeEnabled()
      );

      fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));
      await refreshGradeStatus();
      expect(api.getAssignmentGradeStatus).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole("button", { name: "Copy Canvas link" })).toBeEnabled();
      expect(await screen.findByText("Current publish readiness")).toBeInTheDocument();

      await act(async () => {
        finishOldReads();
        await oldReads;
      });

      const gradeSummary = screen.getByLabelText("Grade status summary");
      expect(within(gradeSummary).getByText("s001")).toBeInTheDocument();
      expect(within(gradeSummary).queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: "Needs grading 2" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Copy Canvas link" })).toBeEnabled();
      expect(screen.getByText("Current publish readiness")).toBeInTheDocument();
      expect(screen.queryByText("Older publish readiness")).toBeNull();
      expect(api.getStudentRepositoryAccessPageStatus).toHaveBeenCalledTimes(2);
      expect(api.getStudentRepositoryAccessPagePublishStatus).toHaveBeenCalledTimes(2);
      expect(api.getAssignmentGradingLifecycle).toHaveBeenCalledTimes(2);
    }
  );

  it("shows and generates the student repository access page with a copyable Canvas link", async () => {
    const getStudentRepositoryAccessPageStatus = vi
      .fn()
      .mockResolvedValue(createAccessPageResult());
    const generateStudentRepositoryAccessPage = vi.fn().mockResolvedValue(
      createAccessPageResult({
        exists: true,
        status: "generated",
        generatedAt: "2027-01-15T12:00:00.000Z"
      })
    );
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    mockGraiderUI({ getStudentRepositoryAccessPageStatus, generateStudentRepositoryAccessPage });
    renderAssignmentDetailPage();

    expect(
      await screen.findByRole("heading", { name: "Student repository access page" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("terms/27s1/notifications/lab02/student-repositories.html")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy Canvas link" })).toBeInTheDocument();
    expect(screen.getByText(/GitHub Pages to be enabled/u)).toBeInTheDocument();
    expect(screen.getByText(/missing repository links/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy Canvas link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Generate student access page" }));
    await waitFor(() => expect(generateStudentRepositoryAccessPage).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByRole("button", { name: "Regenerate student access page" })
    ).toBeInTheDocument();
  });

  it("configures Student Access Pages from the access-page panel", async () => {
    const getStudentRepositoryAccessPageStatus = vi
      .fn()
      .mockResolvedValueOnce(
        createAccessPageResult({
          githubOrganization: "csc1120",
          pagesRepository: null,
          pagesBaseUrl: null,
          pagesBranch: null,
          pagesRepositoryFolderSelected: false,
          pagesUrl: null,
          status: "not_ready"
        })
      )
      .mockResolvedValue(createAccessPageResult());
    const getStudentRepositoryAccessPagePublishStatus = vi
      .fn()
      .mockResolvedValue(createAccessPagePublishResult());
    const selectStudentAccessPagesRepositoryFolder = vi.fn().mockResolvedValue({
      canceled: false,
      folderPath: "/tmp/csc1120pages"
    });
    const saveStudentAccessPagesConfig = vi.fn().mockResolvedValue({
      status: "success",
      changed: true,
      diagnostics: [
        {
          message:
            "Student Access Pages settings were saved locally. Commit and push course.yml manually when ready."
        }
      ]
    });
    mockGraiderUI({
      getStudentRepositoryAccessPageStatus,
      getStudentRepositoryAccessPagePublishStatus,
      selectStudentAccessPagesRepositoryFolder,
      saveStudentAccessPagesConfig
    });
    renderAssignmentDetailPage();

    fireEvent.click(await screen.findByRole("button", { name: "Configure Student Access Pages" }));
    expect(screen.getByLabelText("Pages repository")).toHaveValue("csc1120/csc1120pages");
    expect(screen.getByLabelText("Base URL")).toHaveValue("https://csc1120.github.io/csc1120pages");
    expect(screen.getByLabelText("Branch")).toHaveValue("main");
    expect(screen.getByText("Not selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Select Pages repository folder" }));
    await waitFor(() => expect(screen.getByText("/tmp/csc1120pages")).toBeInTheDocument());
    expect(selectStudentAccessPagesRepositoryFolder).toHaveBeenCalledWith(SELECTION.courseFolderId);
    fireEvent.click(screen.getByRole("button", { name: "Save Student Access Pages Settings" }));

    await waitFor(() =>
      expect(saveStudentAccessPagesConfig).toHaveBeenCalledWith({
        courseFolderId: SELECTION.courseFolderId,
        courseFolderPath: COURSE_FOLDER_PATH,
        repository: "csc1120/csc1120pages",
        baseUrl: "https://csc1120.github.io/csc1120pages",
        branch: "main"
      })
    );
    expect(getStudentRepositoryAccessPageStatus).toHaveBeenCalledTimes(3);
    expect(getStudentRepositoryAccessPagePublishStatus).toHaveBeenCalledTimes(3);
    expect(
      await screen.findByText(/Student Access Pages settings were saved locally/u)
    ).toBeInTheDocument();
  });

  it("reads saved Student Access Pages values into their matching fields", async () => {
    mockGraiderUI({
      getStudentRepositoryAccessPageStatus: vi.fn().mockResolvedValue(
        createAccessPageResult({
          githubOrganization: "csc1120",
          pagesRepository: "csc1120/csc1120pages",
          pagesBaseUrl: "https://pages.example.edu/course",
          pagesBranch: "published"
        })
      ),
      getStudentRepositoryAccessPagePublishStatus: vi
        .fn()
        .mockResolvedValue(createAccessPagePublishResult())
    });
    renderAssignmentDetailPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Student Access Pages Settings" })
    );

    expect(screen.getByLabelText("Pages repository")).toHaveValue("csc1120/csc1120pages");
    expect(screen.getByLabelText("Base URL")).toHaveValue("https://pages.example.edu/course");
    expect(screen.getByLabelText("Branch")).toHaveValue("published");
  });

  it("configures group membership through the narrow assignment group settings API", async () => {
    const getAssignmentGroupConfig = vi.fn().mockResolvedValue({
      status: "ready",
      repositoryMode: "individual",
      groupsFile: "groups.csv",
      groupsCsv: "group_id,student_id\n",
      groupCount: 0,
      groupedStudentCount: 0,
      ungroupedActiveStudentCount: 2,
      diagnostics: []
    });
    const saveAssignmentGroupConfig = vi.fn().mockResolvedValue({
      status: "success",
      repositoryMode: "group",
      groupsFile: "groups.csv",
      groupsCsv: "group_id,student_id\nteam-1,s001\n",
      groupCount: 1,
      groupedStudentCount: 1,
      ungroupedActiveStudentCount: 1,
      diagnostics: [
        {
          message:
            "Group assignment settings were saved locally. Use Publish Course Changes to share them to the admin repo."
        }
      ]
    });
    mockGraiderUI({ getAssignmentGroupConfig, saveAssignmentGroupConfig });
    renderAssignmentDetailPage();

    expect(await screen.findByRole("heading", { name: "Repository mode" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Repository mode" }), {
      target: { value: "group" }
    });
    expect(screen.getByLabelText("Group membership CSV")).toBeInTheDocument();
    expect(screen.getByText(/Apply creates one shared repository per group/u)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Group membership CSV"), {
      target: { value: "group_id,student_id\nteam-1,s001\n" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save repository mode" }));
    await waitFor(() =>
      expect(saveAssignmentGroupConfig).toHaveBeenCalledWith({
        courseFolderId: SELECTION.courseFolderId,
        courseFolderPath: COURSE_FOLDER_PATH,
        assignmentFile: ASSIGNMENT_FILE,
        repositoryMode: "group",
        groupsCsv: "group_id,student_id\nteam-1,s001\n"
      })
    );
    expect(
      await screen.findByText(/Group assignment settings were saved locally/u)
    ).toBeInTheDocument();
  });

  it("shows local publish readiness and copy-only suggested git commands", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    mockGraiderUI({
      getStudentRepositoryAccessPageStatus: vi.fn().mockResolvedValue(createAccessPageResult()),
      getStudentRepositoryAccessPagePublishStatus: vi
        .fn()
        .mockResolvedValue(createAccessPagePublishResult())
    });
    renderAssignmentDetailPage();
    expect(await screen.findByRole("heading", { name: "Publish readiness" })).toBeInTheDocument();
    expect(screen.getByText(/has not been committed yet/u)).toBeInTheDocument();
    expect(
      screen.getByText(/git add 'terms\/27s1\/notifications\/lab02\/student-repositories.html'/u)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy commands" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /commit|push/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy commands" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  });

  it("confirms and publishes a generated student access page through the narrow API", async () => {
    const getStudentRepositoryAccessPageStatus = vi
      .fn()
      .mockResolvedValue(createAccessPageResult());
    const getStudentRepositoryAccessPagePublishStatus = vi
      .fn()
      .mockResolvedValue(createAccessPagePublishResult());
    const publishStudentRepositoryAccessPage = vi.fn().mockResolvedValue({
      status: "success",
      commitMessage: "Publish student access page for lab02",
      diagnostics: [{ message: "Student access page was committed and pushed." }]
    });
    mockGraiderUI({
      getStudentRepositoryAccessPageStatus,
      getStudentRepositoryAccessPagePublishStatus,
      publishStudentRepositoryAccessPage
    });
    renderAssignmentDetailPage();

    fireEvent.click(await screen.findByRole("button", { name: "Publish Student Access Page" }));
    expect(await screen.findByText("Publish student access page for lab02")).toBeInTheDocument();
    expect(screen.getByText(/Graider does not check live GitHub Pages/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Publish Student Access Page" }));

    await waitFor(() =>
      expect(publishStudentRepositoryAccessPage).toHaveBeenCalledWith({
        courseFolderId: SELECTION.courseFolderId,
        courseFolderPath: COURSE_FOLDER_PATH,
        assignmentFile: ASSIGNMENT_FILE
      })
    );
    expect(await screen.findByText(/committed and pushed/u)).toBeInTheDocument();
    expect(getStudentRepositoryAccessPageStatus).toHaveBeenCalledTimes(2);
    expect(getStudentRepositoryAccessPagePublishStatus).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "not generated",
      createAccessPagePublishResult({
        status: "not_generated",
        checks: { ...createAccessPagePublishResult().checks, fileExists: false },
        diagnostics: [
          { message: "Generate the student access page before publishing the Canvas link." }
        ]
      }),
      "Generate the student access page before publishing"
    ],
    [
      "unpushed",
      createAccessPagePublishResult({
        status: "unpushed",
        diagnostics: [
          {
            message:
              "The access page appears committed locally but has not been pushed to GitHub yet."
          }
        ]
      }),
      "has not been pushed to GitHub yet"
    ],
    [
      "no upstream",
      createAccessPagePublishResult({
        status: "no_upstream",
        diagnostics: [{ message: "This branch does not have an upstream branch configured." }]
      }),
      "does not have an upstream branch configured"
    ],
    [
      "ready",
      createAccessPagePublishResult({
        status: "ready_to_publish",
        diagnostics: [
          {
            message:
              "Local publishing checks look ready. Confirm GitHub Pages is enabled before posting the link in Canvas."
          }
        ]
      }),
      "Local publishing checks look ready"
    ]
  ])("shows the %s publish-readiness message", async (_name, publishResult, expectedText) => {
    mockGraiderUI({
      getStudentRepositoryAccessPagePublishStatus: vi.fn().mockResolvedValue(publishResult)
    });
    renderAssignmentDetailPage();
    expect(await screen.findByText(expectedText, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/GitHub Pages must be enabled and published/u)).toBeInTheDocument();
  });

  it("shows the missing GitHub Pages URL diagnostic without a Canvas copy action", async () => {
    mockGraiderUI({
      getStudentRepositoryAccessPageStatus: vi.fn().mockResolvedValue(
        createAccessPageResult({
          pagesUrl: null,
          status: "ready",
          summary: {
            activeStudents: 2,
            includedStudents: 2,
            skippedInactive: 0,
            missingRepository: 0
          }
        })
      )
    });
    renderAssignmentDetailPage();
    expect(await screen.findByText(/cannot determine the GitHub Pages URL/u)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy Canvas link" })).toBeNull();
  });

  it("shows a blank draft when the workflow is missing", async () => {
    mockGraiderUI({
      getTemplateWorkflow: vi.fn().mockResolvedValue({
        status: "missing",
        repository: "graider-sandbox/csc1120L2Template",
        branch: "main",
        path: ".github/workflows/grade.yml",
        content: null,
        diagnostics: [
          {
            message:
              "No .github/workflows/grade.yml was found in the template repository on this branch."
          }
        ]
      })
    });
    renderAssignmentDetailPage();

    fireEvent.click(await screen.findByRole("button", { name: "View workflow" }));
    expect(await screen.findByText(/Start a workflow draft here/u)).toBeInTheDocument();
    expect(screen.getByLabelText("Grade workflow draft")).toHaveValue("");
  });

  it("requires preview before a direct workflow push and invalidates it after editing", async () => {
    const previewTemplateWorkflowSave = vi.fn().mockResolvedValue({
      status: "ready",
      operation: "update",
      repository: "graider-sandbox/csc1120L2Template",
      branch: "main",
      path: ".github/workflows/grade.yml",
      commitMessage: "Update grading workflow for lab02",
      diagnostics: []
    });
    const saveTemplateWorkflow = vi.fn().mockResolvedValue({
      status: "success",
      operation: "update",
      repository: "graider-sandbox/csc1120L2Template",
      branch: "main",
      path: ".github/workflows/grade.yml",
      commitMessage: "Update grading workflow for lab02",
      diagnostics: [],
      commitSha: "commit-sha",
      commitUrl: null
    });
    mockGraiderUI({
      getTemplateWorkflow: vi.fn().mockResolvedValue({
        status: "success",
        repository: "graider-sandbox/csc1120L2Template",
        branch: "main",
        path: ".github/workflows/grade.yml",
        content: "name: Grade\n",
        sha: "workflow-sha",
        diagnostics: []
      }),
      previewTemplateWorkflowSave,
      saveTemplateWorkflow
    });
    renderAssignmentDetailPage();
    fireEvent.click(await screen.findByRole("button", { name: "View workflow" }));
    const draft = await screen.findByLabelText("Grade workflow draft");
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    fireEvent.change(draft, { target: { value: "name: Updated\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
    await waitFor(() => expect(previewTemplateWorkflowSave).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Update grading workflow for lab02")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
    await waitFor(() => expect(saveTemplateWorkflow).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("status")).toHaveTextContent("commit-sha");
  });

  const mockWorkflowEditor = (initialStatus: "missing" | "success" = "success") => {
    let remote: TemplateWorkflowResult = {
      status: initialStatus,
      repository: "graider-sandbox/csc1120L2Template",
      branch: "main",
      path: ".github/workflows/grade.yml",
      content: initialStatus === "missing" ? null : "name: Grade\n",
      sha: initialStatus === "missing" ? null : "initial-blob-sha",
      diagnostics: []
    };
    const previewTemplateWorkflowSave = vi
      .fn<NonNullable<GraiderUIApi["previewTemplateWorkflowSave"]>>()
      .mockImplementation(async (request) => ({
        status: request.loadedSha === remote.sha ? "ready" : "conflict",
        operation: remote.status === "missing" ? "create" : "update",
        repository: remote.repository,
        branch: remote.branch,
        path: remote.path,
        commitMessage: "Update grading workflow for lab02",
        diagnostics: []
      }));
    const saveTemplateWorkflow = vi
      .fn<NonNullable<GraiderUIApi["saveTemplateWorkflow"]>>()
      .mockImplementation(async (request) => {
        const preview = await previewTemplateWorkflowSave(request);
        if (preview.status === "ready" && request.confirmed) {
          remote = {
            ...remote,
            status: "success",
            content: request.content,
            sha: `blob-for-${request.content}`
          };
        }
        return {
          ...preview,
          status: preview.status === "ready" ? "success" : preview.status,
          commitSha: "commit-sha",
          commitUrl: null
        };
      });
    const getTemplateWorkflow = vi.fn().mockImplementation(async () => remote);
    mockGraiderUI({ getTemplateWorkflow, previewTemplateWorkflowSave, saveTemplateWorkflow });
    const view = renderAssignmentDetailPage();
    return { getTemplateWorkflow, previewTemplateWorkflowSave, saveTemplateWorkflow, view };
  };

  const deferredWorkflowPreview = () => {
    let resolve!: (value: TemplateWorkflowSavePreview) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<TemplateWorkflowSavePreview>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    return { promise, resolve, reject };
  };

  const readyWorkflowPreview: TemplateWorkflowSavePreview = {
    status: "ready",
    operation: "update",
    repository: "graider-sandbox/csc1120L2Template",
    branch: "main",
    path: ".github/workflows/grade.yml",
    commitMessage: "Update grading workflow for lab02",
    diagnostics: []
  };

  const beginWorkflowPreview = async (initialStatus: "missing" | "success" = "success") => {
    const api = mockWorkflowEditor(initialStatus);
    fireEvent.click(await screen.findByRole("button", { name: "View workflow" }));
    const draft = await screen.findByLabelText("Grade workflow draft");
    fireEvent.change(draft, { target: { value: "name: Previewed\n" } });
    const pending = deferredWorkflowPreview();
    api.previewTemplateWorkflowSave.mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
    return { ...api, pending, draft };
  };

  it.each(["missing", "success"] as const)(
    "does not authorize a draft edited during a pending workflow preview starting from %s",
    async (initialStatus) => {
      const api = await beginWorkflowPreview(initialStatus);
      fireEvent.change(api.draft, { target: { value: "name: Never previewed\n" } });
      await act(async () => api.pending.resolve(readyWorkflowPreview));
      expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
      expect(api.saveTemplateWorkflow).not.toHaveBeenCalled();
      expect(screen.queryByText("update ready")).toBeNull();
    }
  );

  it("requires a new workflow preview after editing and restoring a pending draft", async () => {
    const api = await beginWorkflowPreview();
    fireEvent.change(api.draft, { target: { value: "name: Other\n" } });
    fireEvent.change(api.draft, { target: { value: "name: Previewed\n" } });
    await act(async () => api.pending.resolve(readyWorkflowPreview));
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
  });

  it("confirms the exact unchanged workflow preview request", async () => {
    const api = await beginWorkflowPreview();
    const request = api.previewTemplateWorkflowSave.mock.calls[0]?.[0];
    await act(async () => api.pending.resolve(readyWorkflowPreview));
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
    await waitFor(() =>
      expect(api.saveTemplateWorkflow).toHaveBeenCalledExactlyOnceWith({
        ...request,
        confirmed: true
      })
    );
  });

  it.each(["ready", "conflict", "rejected"] as const)(
    "ignores an older %s workflow response after a newer preview succeeds",
    async (olderStatus) => {
      const api = await beginWorkflowPreview();
      fireEvent.change(api.draft, { target: { value: "name: Latest\n" } });
      fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Confirm push" })).toBeEnabled()
      );
      await act(async () => {
        if (olderStatus === "rejected") api.pending.reject(new Error("old preview failure"));
        else
          api.pending.resolve({
            ...readyWorkflowPreview,
            status: olderStatus,
            commitMessage: "Old preview"
          });
      });
      expect(screen.queryByText("Old preview")).toBeNull();
      expect(screen.queryByText("Unable to preview the grade workflow save.")).toBeNull();
      expect(screen.getByRole("button", { name: "Confirm push" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
      await waitFor(() =>
        expect(api.saveTemplateWorkflow).toHaveBeenCalledWith(
          expect.objectContaining({ content: "name: Latest\n", confirmed: true })
        )
      );
    }
  );

  it("invalidates a ready workflow preview while a replacement preview is pending", async () => {
    const api = await beginWorkflowPreview();
    await act(async () => api.pending.resolve(readyWorkflowPreview));
    const replacement = deferredWorkflowPreview();
    api.previewTemplateWorkflowSave.mockReturnValueOnce(replacement.promise);
    fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    await act(async () => replacement.resolve({ ...readyWorkflowPreview, status: "conflict" }));
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
  });

  it("does not accept an old ready workflow preview while the newer request is pending", async () => {
    const api = await beginWorkflowPreview();
    const latest = deferredWorkflowPreview();
    api.previewTemplateWorkflowSave.mockReturnValueOnce(latest.promise);
    fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
    await act(async () => api.pending.resolve(readyWorkflowPreview));
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    await act(async () => latest.resolve({ ...readyWorkflowPreview, status: "conflict" }));
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
  });

  it.each(["pending", "ready"] as const)(
    "invalidates a %s workflow preview across selection changes and returning to the original selection",
    async (stage) => {
      const api = await beginWorkflowPreview();
      if (stage === "ready") await act(async () => api.pending.resolve(readyWorkflowPreview));
      const props = {
        onPreviewApply: vi.fn(),
        onPreviewGrade: vi.fn(),
        onViewFacultyReport: vi.fn(),
        onViewGradeStatus: vi.fn()
      };
      for (const selection of [
        { ...SELECTION, assignmentFile: "terms/27s1/assignments/lab03/assignment.yml" },
        { ...SELECTION, courseFolderId: "other-course" },
        { ...SELECTION, courseFolderPath: "/courses/other-course" },
        SELECTION
      ]) {
        api.view.rerender(<AssignmentDetailPage {...props} selection={selection} />);
        await screen.findByRole("button", { name: "View workflow" });
        const confirm = screen.queryByRole("button", { name: "Confirm push" });
        if (confirm !== null) expect(confirm).toBeDisabled();
      }
      if (stage === "pending") await act(async () => api.pending.resolve(readyWorkflowPreview));
      const confirm = screen.queryByRole("button", { name: "Confirm push" });
      if (confirm !== null) expect(confirm).toBeDisabled();
      expect(api.saveTemplateWorkflow).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "View workflow" }));
      await screen.findByLabelText("Grade workflow draft");
      expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    }
  );

  it.each(
    (["repository", "branch", "path", "enabled", "slug"] as const).flatMap((field) =>
      (["pending", "ready"] as const).map((stage) => [field, stage] as const)
    )
  )(
    "invalidates workflow preview when refreshed %s configuration changes while %s",
    async (field, stage) => {
      const api = await beginWorkflowPreview();
      if (stage === "ready") await act(async () => api.pending.resolve(readyWorkflowPreview));
      const changed = createAssignmentDetailJson();
      const detail = createAssignmentDetailJson({
        template: Object.assign({}, changed.template, {
          ...(field === "repository" ? { repository: "org/other" } : {}),
          ...(field === "branch" ? { branch: "other" } : {})
        }),
        grading: Object.assign({}, changed.grading, {
          ...(field === "path" ? { workflow: ".github/workflows/other.yml" } : {}),
          ...(field === "enabled" ? { enabled: false } : {})
        }),
        assignment: Object.assign({}, changed.assignment, field === "slug" ? { slug: "other" } : {})
      });
      vi.mocked(window.graiderUI.getAssignmentDetail).mockResolvedValueOnce(
        createAssignmentDetailResult(detail)
      );
      fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Refresh assignment detail" })).toBeEnabled()
      );
      if (stage === "pending") await act(async () => api.pending.resolve(readyWorkflowPreview));
      const confirm = screen.queryByRole("button", { name: "Confirm push" });
      if (confirm !== null) expect(confirm).toBeDisabled();
      expect(api.saveTemplateWorkflow).not.toHaveBeenCalled();
    }
  );

  it("invalidates a pending preview as soon as workflow baseline reload starts", async () => {
    const api = await beginWorkflowPreview();
    let resolveReload!: (value: TemplateWorkflowResult) => void;
    api.getTemplateWorkflow.mockReturnValueOnce(
      new Promise<TemplateWorkflowResult>((resolve) => {
        resolveReload = resolve;
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "View workflow" }));
    await act(async () => api.pending.resolve(readyWorkflowPreview));
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    await act(async () =>
      resolveReload({
        status: "success",
        repository: readyWorkflowPreview.repository,
        branch: "main",
        path: readyWorkflowPreview.path,
        content: "name: Previewed\n",
        sha: "reloaded-blob",
        diagnostics: []
      })
    );
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Grade workflow draft"), {
      target: { value: "name: After reload\n" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
    await waitFor(() =>
      expect(api.previewTemplateWorkflowSave).toHaveBeenLastCalledWith(
        expect.objectContaining({ loadedSha: "reloaded-blob" })
      )
    );
    expect(api.saveTemplateWorkflow).not.toHaveBeenCalled();
  });

  it("does not refresh the current workflow from a push completed for a previous selection", async () => {
    const api = await beginWorkflowPreview();
    await act(async () => api.pending.resolve(readyWorkflowPreview));
    let resolveSave!: (value: TemplateWorkflowSaveResult) => void;
    api.saveTemplateWorkflow.mockReturnValueOnce(
      new Promise<TemplateWorkflowSaveResult>((resolve) => {
        resolveSave = resolve;
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
    api.view.rerender(
      <AssignmentDetailPage
        selection={{ ...SELECTION, courseFolderId: "other-course" }}
        onPreviewApply={vi.fn()}
        onPreviewGrade={vi.fn()}
        onViewFacultyReport={vi.fn()}
        onViewGradeStatus={vi.fn()}
      />
    );
    await screen.findByRole("button", { name: "View workflow" });
    await act(async () =>
      resolveSave({
        ...readyWorkflowPreview,
        status: "success",
        commitSha: "old-course-commit",
        commitUrl: null
      })
    );
    expect(api.getTemplateWorkflow).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Grade workflow draft")).toBeNull();
    expect(screen.queryByText(/old-course-commit/u)).toBeNull();
  });

  it.each(["missing", "success"] as const)(
    "pushes two consecutive drafts using file blob SHAs starting from %s",
    async (initialStatus) => {
      const api = mockWorkflowEditor(initialStatus);
      fireEvent.click(await screen.findByRole("button", { name: "View workflow" }));
      const draft = await screen.findByLabelText("Grade workflow draft");
      for (const content of ["name: First\n", "name: Second\n"]) {
        fireEvent.change(draft, { target: { value: content } });
        fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Confirm push" })).toBeEnabled()
        );
        fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
        expect(await screen.findByRole("status")).toHaveTextContent("Workflow pushed");
      }
      expect(api.saveTemplateWorkflow).toHaveBeenCalledTimes(2);
      expect(api.saveTemplateWorkflow.mock.calls[0]?.[0]).toMatchObject({
        loadedSha: initialStatus === "missing" ? null : "initial-blob-sha",
        confirmed: true
      });
      expect(api.saveTemplateWorkflow.mock.calls[1]?.[0].loadedSha).toBe("blob-for-name: First\n");
      expect(screen.getByLabelText("Grade workflow draft")).toHaveValue("name: Second\n");
    }
  );

  it.each(["error", "auth_required", "conflict"] as const)(
    "renders a failed workflow push (%s) and requires a new preview",
    async (status) => {
      const api = mockWorkflowEditor("missing");
      const message = "Safe workflow write diagnostic.";
      api.saveTemplateWorkflow.mockResolvedValue({
        status,
        operation: "create",
        repository: "graider-sandbox/csc1120L2Template",
        branch: "main",
        path: ".github/workflows/grade.yml",
        commitMessage: "Update grading workflow for lab02",
        diagnostics: [{ message }],
        commitSha: null,
        commitUrl: null
      });
      fireEvent.click(await screen.findByRole("button", { name: "View workflow" }));
      fireEvent.change(await screen.findByLabelText("Grade workflow draft"), {
        target: { value: "name: New\n" }
      });
      fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Confirm push" })).toBeEnabled()
      );
      fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(screen.queryByText(/Workflow pushed/u)).toBeNull();
      expect(screen.getByLabelText("Grade workflow draft")).toHaveValue("name: New\n");
      expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    }
  );

  it.each(["preview", "push"] as const)(
    "safely renders a rejected workflow %s request and preserves the draft",
    async (stage) => {
      const api = mockWorkflowEditor();
      const failure = new Error("secret-token raw IPC error");
      if (stage === "preview") api.previewTemplateWorkflowSave.mockRejectedValue(failure);
      else api.saveTemplateWorkflow.mockRejectedValue(failure);
      fireEvent.click(await screen.findByRole("button", { name: "View workflow" }));
      fireEvent.change(await screen.findByLabelText("Grade workflow draft"), {
        target: { value: "name: New\n" }
      });
      fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
      if (stage === "push") {
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Confirm push" })).toBeEnabled()
        );
        fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
      }
      expect(await screen.findByRole("alert")).toHaveTextContent(
        stage === "preview"
          ? "Unable to preview the grade workflow save."
          : "Unable to push the grade workflow."
      );
      expect(document.body).not.toHaveTextContent("secret-token");
      expect(document.body).not.toHaveTextContent("raw IPC error");
      expect(screen.getByLabelText("Grade workflow draft")).toHaveValue("name: New\n");
      expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    }
  );

  it("keeps push success distinct from a failed baseline refresh and blocks another push", async () => {
    const api = mockWorkflowEditor();
    fireEvent.click(await screen.findByRole("button", { name: "View workflow" }));
    fireEvent.change(await screen.findByLabelText("Grade workflow draft"), {
      target: { value: "name: Saved\n" }
    });
    api.getTemplateWorkflow.mockRejectedValueOnce(new Error("secret-token raw refresh error"));
    fireEvent.click(screen.getByRole("button", { name: "Preview save" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm push" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Confirm push" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Workflow pushed");
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to fetch the grade workflow.");
    expect(screen.getByRole("button", { name: "Confirm push" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Preview save" })).toBeNull();
    expect(document.body).not.toHaveTextContent("secret-token");
  });

  it.each(["created", "already_current"])(
    "reports successful managed replacement %s and closes confirmation",
    async (status) => {
      const replaceTemplateManagedWorkflow = vi
        .fn()
        .mockResolvedValueOnce({
          status: "ready",
          preview: {
            repository: { fullName: "graider-sandbox/csc1120L2Template", defaultBranch: "main" },
            classification: "missing",
            action: "create",
            contentFingerprint: "preview-fingerprint"
          }
        })
        .mockResolvedValueOnce({ status: "success", result: { workflow: { status } } });
      mockGraiderUI({ replaceTemplateManagedWorkflow });
      renderAssignmentDetailPage();
      fireEvent.click(await screen.findByRole("button", { name: "Replace with Graider workflow" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("checkbox"));
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Confirm replace with Graider workflow" })
      );
      expect(await screen.findByRole("status")).toHaveTextContent(
        status === "already_current"
          ? "Graider workflow is already current."
          : "Graider workflow installed in the template repository."
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  );

  it.each(["write_failed", "read_failed", "stale", "not_attempted"])(
    "reports nested managed workflow replacement failure %s without claiming installation",
    async (status) => {
      const replaceTemplateManagedWorkflow = vi
        .fn()
        .mockResolvedValueOnce({
          status: "ready",
          preview: {
            repository: { fullName: "graider-sandbox/csc1120L2Template", defaultBranch: "main" },
            classification: "missing",
            action: "create",
            contentFingerprint: "preview-fingerprint"
          }
        })
        .mockResolvedValueOnce({ status: "success", result: { workflow: { status } } });
      mockGraiderUI({ replaceTemplateManagedWorkflow });
      renderAssignmentDetailPage();
      fireEvent.click(await screen.findByRole("button", { name: "Replace with Graider workflow" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("checkbox"));
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Confirm replace with Graider workflow" })
      );
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        status === "stale"
          ? "The template workflow changed after preview. Review it again before replacing it."
          : "Unable to replace the template workflow safely."
      );
      expect(
        screen.queryByText("Graider workflow installed in the template repository.")
      ).toBeNull();
      expect(replaceTemplateManagedWorkflow.mock.calls[1]?.[0]).toMatchObject({
        confirmed: true,
        previewFingerprint: "preview-fingerprint"
      });
    }
  );

  it("does not fetch a workflow when grading is disabled", async () => {
    const getTemplateWorkflow = vi.fn();
    mockGraiderUI({ getTemplateWorkflow });
    renderAssignmentDetailPage({
      initialLoadResult: createAssignmentDetailResult(
        createAssignmentDetailJson({
          grading: {
            enabled: false,
            mode: "no-grading",
            workflow: null,
            artifact: null,
            resultFile: null,
            workflowStatus: null,
            workflowDispatch: null
          }
        })
      )
    });

    expect(
      await screen.findByText("Grading or the template repository is not configured.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View workflow" })).toBeDisabled();
    expect(getTemplateWorkflow).not.toHaveBeenCalled();
  });

  it("wires the lifecycle rows and grade status into the student table in the main column", async () => {
    mockGraiderUI({
      getAssignmentGradingLifecycle: vi.fn().mockResolvedValue(
        createLifecycleResult({
          students: [
            {
              studentId: "ada",
              githubUsername: "adalovelace",
              section: "001",
              gradingStatus: "published",
              score: 90
            }
          ],
          totalStudentCount: 1,
          gradingDoneCount: 1,
          publishedCount: 1,
          pointsPossible: 100
        })
      )
    });

    renderAssignmentDetailPage();

    const table = await screen.findByRole("heading", { level: 2, name: "Students" });
    const section = table.closest("section") as HTMLElement;
    fireEvent.click(within(section).getByRole("button", { name: "Done 1" }));
    expect(within(section).getByText("ada")).toBeInTheDocument();
    expect(within(section).getByText("90 / 100")).toBeInTheDocument();
    expect(within(section).getByText("Published")).toBeInTheDocument();

    const main = section.closest(".assignment-detail__main");
    const sidebar = document.querySelector(".assignment-detail__sidebar");
    expect(main).not.toBeNull();
    expect(sidebar).not.toBeNull();
    expect(main).not.toBe(sidebar);
  });

  it("uses the default page fixture lifecycle roster in the student table", async () => {
    mockGraiderUI({});
    renderAssignmentDetailPage();

    const section = (await screen.findByRole("heading", { level: 2, name: "Students" })).closest(
      "section"
    ) as HTMLElement;
    expect(within(section).getByRole("button", { name: "Needs grading 2" })).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Done 1" }));
    expect(within(section).getByText("s003")).toBeInTheDocument();
  });

  it("explains skipped local-read checks without diagnosing a missing session", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(
        createAssignmentDetailResult(
          createAssignmentDetailJson({
            status: "partial_success",
            diagnostics: [
              {
                code: "remote_readiness_not_checked",
                severity: "info",
                message: "Optional remote checks skipped."
              }
            ],
            applyState: { status: "applied" },
            template: {
              repository: "owner/template",
              branch: "master",
              status: "not_checked",
              repositoryStatus: "not_checked",
              branchStatus: "not_checked"
            },
            grading: {
              enabled: true,
              workflowStatus: "not_checked",
              workflowDispatch: "not_checked"
            }
          })
        )
      )
    });
    renderAssignmentDetailPage();
    expect(
      await screen.findByRole("heading", { name: "Remote readiness checks not run." })
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Readiness" })).toHaveClass(
      "readiness-summary--partial"
    );
    expect(screen.queryByText("Token required")).toBeNull();
    expect(screen.getByRole("button", { name: "Continue grading" })).toBeEnabled();
    expect(
      within(screen.getByLabelText("Local readiness guidance")).getByText(
        /Preview Apply checks current GitHub readiness/u
      )
    ).toBeInTheDocument();
  });

  it("renders the existing assignment panels with the repository list outside Configuration and tools", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(
        createAssignmentDetailResult(
          createAssignmentDetailJson({
            diagnostics: [
              {
                code: "assignment_detail_template_repository_missing",
                severity: "error",
                message: "Template repository missing.",
                context: { repository: "owner/missing-template" }
              },
              {
                code: "github_token_required",
                severity: "warning",
                message: "GitHub token required."
              }
            ],
            template: {
              repository: "owner/missing-template",
              branch: "main",
              status: "missing",
              repositoryStatus: "missing",
              branchStatus: "available"
            }
          })
        )
      )
    });

    renderAssignmentDetailPage();

    expect(await screen.findByRole("heading", { level: 2, name: "Readiness" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Lab 02" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fix template repository" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh assignment detail" })).toBeEnabled();
    await openOverflowMenu();
    expect(screen.getByRole("menuitem", { name: /^Apply to new students/u })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^View grading status/u })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getAllByText("Needs attention").length).toBeGreaterThan(0);
    expect(screen.getByText("Template repository is missing.")).toBeInTheDocument();
    expect(screen.getByText("Remote readiness checks were not completed.")).toBeInTheDocument();
    expect(
      within(screen.getByLabelText("GitHub token guidance")).getByRole("link", {
        name: "Open Faculty settings"
      })
    ).toHaveAttribute("href", "#/?facultySettings=1");
    expect(screen.getByRole("heading", { level: 2, name: "Assignment facts" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Template" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Grading" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Roster" })).toBeInTheDocument();
    expect(screen.getAllByText("001, 002")).toHaveLength(1);
    const summaryHeading = await screen.findByRole("heading", {
      level: 2,
      name: "Grade status summary"
    });
    expect(summaryHeading.closest("details")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Diagnostics" })).toBeInTheDocument();
    expect(screen.getByText("assignment_detail_template_repository_missing")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Available actions" })).not.toBeInTheDocument();
  });

  it("moves the assignment file path, course folder, workflow path, slug, and LMS id into a collapsed Technical details disclosure", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });

    renderAssignmentDetailPage();

    await screen.findByRole("heading", { level: 2, name: "Assignment facts" });

    const details = screen.getByText("Technical details").closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");

    const insideDetails = within(details as HTMLDetailsElement);
    expect(insideDetails.getByText("Assignment file path")).toBeInTheDocument();
    expect(insideDetails.getByText(ASSIGNMENT_FILE)).toBeInTheDocument();
    expect(insideDetails.getByText("Course folder path")).toBeInTheDocument();
    expect(insideDetails.getByText(COURSE_FOLDER_PATH)).toBeInTheDocument();
    expect(insideDetails.getByText("Workflow path")).toBeInTheDocument();
    expect(insideDetails.getByText(".github/workflows/grade.yml")).toBeInTheDocument();
    expect(insideDetails.getByText("Slug")).toBeInTheDocument();
    expect(insideDetails.getByText("lab02")).toBeInTheDocument();
    expect(insideDetails.getByText("LMS assignment ID")).toBeInTheDocument();
    expect(insideDetails.getByText("lms-123")).toBeInTheDocument();

    const configurationAndTools = screen.getByText("Configuration and tools").closest("details");
    expect(configurationAndTools).not.toBeNull();
    expect(screen.queryByText("Advanced details")).toBeNull();
    expect(
      within(configurationAndTools as HTMLDetailsElement).queryByText(
        `Assignment file: ${ASSIGNMENT_FILE}`
      )
    ).toBeNull();

    const factsSection = screen
      .getByRole("heading", { level: 2, name: "Assignment facts" })
      .closest("section");
    expect(factsSection).not.toBeNull();
    const insideFacts = within(factsSection as HTMLElement);
    expect(insideFacts.queryByText("Slug")).toBeNull();
    expect(insideFacts.queryByText("LMS assignment ID")).toBeNull();
    expect(insideFacts.queryByText(ASSIGNMENT_FILE)).toBeNull();
    expect(insideFacts.queryByText(COURSE_FOLDER_PATH)).toBeNull();
  });

  // The Template-row-as-link, no-template-placeholder, and Grading-fact
  // tests that used to live here moved to AssignmentFactsPanel.test.tsx
  // (PR10-2) -- same assertions, rendering the panel directly instead of
  // the full page.

  it("renders neutral placeholders and missing grade-status data without crashing", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(
        createAssignmentDetailResult(
          createAssignmentDetailJson({
            metadata: {
              facultyOwner: null,
              lmsAssignmentId: null,
              gradingCategory: null,
              points: null
            },
            deadline: { dueAt: null, latePolicy: null },
            roster: null,
            grading: {
              enabled: false,
              mode: "no-grading",
              workflow: null,
              artifact: null,
              resultFile: null,
              workflowStatus: "not_required",
              workflowDispatch: "not_required"
            },
            studentReports: { enabled: false, mode: "disabled" }
          })
        )
      ),
      getAssignmentGradeStatus: vi.fn().mockResolvedValue(createAssignmentGradeStatusResult(null))
    });

    renderAssignmentDetailPage();

    expect(
      await screen.findByRole("heading", { level: 2, name: "Grade status summary" })
    ).toBeInTheDocument();
    expect(screen.getByText("Grade status data is not available yet.")).toBeInTheDocument();
    expect(screen.getByText("Roster counts could not be loaded.")).toBeInTheDocument();
    // "No grading" now appears twice by design: the status badge, and the
    // Assignment facts card's Grading row, which reuses the same wording.
    expect(screen.getAllByText("No grading")).toHaveLength(2);
    expect(screen.getAllByText("Not configured").length).toBeGreaterThanOrEqual(4);
    expect(screen.getByRole("heading", { level: 2, name: "Diagnostics" })).toBeInTheDocument();
  });

  it("renders compact grade status rows using MSOE usernames, readable times, and no workflow column", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });

    renderAssignmentDetailPage();
    await refreshGradeStatus();

    const summary = await screen.findByLabelText("Grade status summary");
    const configurationAndTools = screen.getByText("Configuration and tools").closest("details");
    expect(configurationAndTools).not.toContainElement(summary);
    expect(within(summary).getByText("s001")).toBeInTheDocument();
    expect(within(summary).getByText("Unknown student")).toBeInTheDocument();
    expect(within(summary).queryByText("ada.course")).toBeNull();
    expect(within(summary).queryByText("adalovelace")).toBeNull();
    expect(within(summary).queryByText("github-only")).toBeNull();
    expect(within(summary).queryByRole("columnheader", { name: "Workflow" })).toBeNull();
    expect(screen.queryByText("2026-06-12T17:33:39Z")).toBeNull();
    expect(
      within(summary).getAllByText(/Last completed .*[A-Za-z]{3} Jun 12,/u).length
    ).toBeGreaterThan(0);
    expect(within(summary).getByText(/Started .*[A-Za-z]{3} Jun 12,/u)).toBeInTheDocument();
    expect(within(summary).getByText("No run time available")).toBeInTheDocument();
    expect(within(summary).getByText("Grading passed")).toHaveClass("status-chip--success");
    expect(within(summary).getByText("Grading failed")).toHaveClass("status-chip--error");
    expect(within(summary).getByText("In progress")).toBeInTheDocument();
    expect(within(summary).getByText("Missing")).toBeInTheDocument();
    expect(within(summary).getByRole("link", { name: "Open run" })).toHaveAttribute(
      "href",
      "https://github.com/graider-sandbox/csc1120-lab02-ada/actions/runs/123"
    );
    expect(within(summary).getByRole("link", { name: "csc1120-lab02-ada" })).toHaveAttribute(
      "href",
      "https://github.com/graider-sandbox/csc1120-lab02-ada"
    );
    expect(within(summary).getAllByText("No run link")).toHaveLength(3);
  });

  it("renders disabled grading status neutrally instead of as blocked", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(
        createAssignmentDetailResult(
          createAssignmentDetailJson({
            grading: {
              enabled: false,
              mode: "no-grading",
              workflow: null,
              artifact: null,
              resultFile: null,
              workflowStatus: "not_required",
              workflowDispatch: "not_required"
            }
          })
        )
      ),
      getAssignmentGradeStatus: vi.fn().mockResolvedValue(
        createAssignmentGradeStatusResult(
          createAssignmentGradeStatusJson({
            grading: {
              enabled: false,
              resolvedFrom: "assignment_override",
              mode: "no-grading",
              workflow: null,
              artifact: null,
              resultFile: null,
              workflowRef: null
            },
            summary: {
              totalRepositories: 1,
              queued: 0,
              inProgress: 0,
              completed: 0,
              successful: 0,
              failed: 0,
              cancelled: 0,
              timedOut: 0,
              missing: 0,
              unknown: 0,
              blocked: 0,
              needsAttention: 0,
              readyForReport: false
            },
            repositories: [
              {
                studentId: "s001",
                githubUsername: "adalovelace",
                section: "001",
                repository: "graider-sandbox/csc1120-lab02-ada",
                workflow: null,
                ref: null,
                runId: null,
                runUrl: null,
                status: "not_configured",
                conclusion: "unknown",
                startedAt: null,
                completedAt: null,
                selectionStrategy: "no_configured_workflow_run",
                reason: "grading_not_configured",
                needsAttention: false,
                diagnostics: []
              }
            ]
          })
        )
      )
    });

    renderAssignmentDetailPage();
    await refreshGradeStatus();

    const summary = await screen.findByLabelText("Grade status summary");
    expect(within(summary).getByText("Grading disabled")).toBeInTheDocument();
    expect(
      within(summary).getByText("Grading is disabled for this assignment.")
    ).toBeInTheDocument();
    expect(within(summary).queryByText("Blocked")).toBeNull();
    expect(within(summary).getByText("Grading disabled")).not.toHaveClass("status-chip--attention");
  });

  it("keeps an MSOE username distinct from its GitHub repository URL", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult()),
      getAssignmentGradeStatus: vi.fn().mockResolvedValue(
        createAssignmentGradeStatusResult(
          createAssignmentGradeStatusJson({
            repositories: [
              {
                studentUsername: "legacy-username",
                studentId: "jonesse",
                githubUsername: "seanjones123",
                section: "001",
                repository: "graider-sandbox/csc1120-lab02-seanjones123",
                workflow: ".github/workflows/grade.yml",
                ref: "main",
                runId: null,
                runUrl: null,
                status: "completed",
                conclusion: "success",
                gradingResult: "passed",
                startedAt: "2026-06-12T17:32:49Z",
                completedAt: "2026-06-12T17:33:39Z",
                selectionStrategy: "latest_configured_workflow_run",
                reason: "success",
                needsAttention: false,
                diagnostics: []
              }
            ]
          })
        )
      )
    });

    renderAssignmentDetailPage();
    await refreshGradeStatus();

    const summary = await screen.findByLabelText("Grade status summary");
    expect(within(summary).getByText("jonesse")).toBeInTheDocument();
    expect(within(summary).queryByText("legacy-username")).toBeNull();
    expect(within(summary).queryByText("seanjones123")).toBeNull();
    expect(
      within(summary).getByRole("link", { name: "csc1120-lab02-seanjones123" })
    ).toHaveAttribute("href", "https://github.com/graider-sandbox/csc1120-lab02-seanjones123");
  });

  it("builds Open run links from full student repository and run id when backend runUrl is missing", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult()),
      getAssignmentGradeStatus: vi.fn().mockResolvedValue(
        createAssignmentGradeStatusResult(
          createAssignmentGradeStatusJson({
            repositories: [
              {
                studentId: "s001",
                githubUsername: "adalovelace",
                section: "001",
                repository: "graider-sandbox/csc1120-lab02-ada",
                workflow: ".github/workflows/grade.yml",
                ref: "main",
                runId: 789,
                runUrl: null,
                status: "completed",
                conclusion: "success",
                gradingResult: "passed",
                startedAt: "2026-06-12T17:32:49Z",
                completedAt: "2026-06-12T17:33:39Z",
                selectionStrategy: "latest_configured_workflow_run",
                reason: "success",
                needsAttention: false,
                diagnostics: []
              }
            ]
          })
        )
      )
    });

    renderAssignmentDetailPage();
    await refreshGradeStatus();

    const summary = await screen.findByLabelText("Grade status summary");
    expect(within(summary).getByRole("link", { name: "Open run" })).toHaveAttribute(
      "href",
      "https://github.com/graider-sandbox/csc1120-lab02-ada/actions/runs/789"
    );
  });

  it("does not render Open run for unsafe, repo-name-only, or course-admin run URLs", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult()),
      getAssignmentGradeStatus: vi.fn().mockResolvedValue(
        createAssignmentGradeStatusResult(
          createAssignmentGradeStatusJson({
            repositories: [
              {
                studentId: "repo-name-only",
                githubUsername: null,
                section: "001",
                repository: "csc1120-lab02-ada",
                workflow: ".github/workflows/grade.yml",
                ref: "main",
                runId: 123,
                runUrl: null,
                status: "completed",
                conclusion: "success",
                gradingResult: "passed",
                startedAt: "2026-06-12T17:32:49Z",
                completedAt: "2026-06-12T17:33:39Z",
                selectionStrategy: "latest_configured_workflow_run",
                reason: "success",
                needsAttention: false,
                diagnostics: []
              },
              {
                studentId: "javascript-url",
                githubUsername: null,
                section: "001",
                repository: "graider-sandbox/csc1120-lab02-js",
                workflow: ".github/workflows/grade.yml",
                ref: "main",
                runId: 456,
                runUrl: "javascript:alert(1)",
                status: "completed",
                conclusion: "success",
                gradingResult: "passed",
                startedAt: "2026-06-12T17:32:49Z",
                completedAt: "2026-06-12T17:33:39Z",
                selectionStrategy: "latest_configured_workflow_run",
                reason: "success",
                needsAttention: false,
                diagnostics: []
              },
              {
                studentId: "admin-url",
                githubUsername: null,
                section: "001",
                repository: "graider-sandbox/csc1120-lab02-admin",
                workflow: ".github/workflows/grade.yml",
                ref: "main",
                runId: 789,
                runUrl: "https://github.com/graider-sandbox/course-admin/actions/runs/789",
                status: "completed",
                conclusion: "success",
                gradingResult: "passed",
                startedAt: "2026-06-12T17:32:49Z",
                completedAt: "2026-06-12T17:33:39Z",
                selectionStrategy: "latest_configured_workflow_run",
                reason: "success",
                needsAttention: false,
                diagnostics: []
              }
            ]
          })
        )
      )
    });

    renderAssignmentDetailPage();
    await refreshGradeStatus();

    const summary = await screen.findByLabelText("Grade status summary");
    expect(within(summary).queryByRole("link", { name: "Open run" })).toBeNull();
    expect(within(summary).getAllByText("No run link")).toHaveLength(3);
  });

  it("copies assignment path, course folder path, template repository, and the canonical workflow path", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);

    mockClipboard(writeText);
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });

    renderAssignmentDetailPage();

    await screen.findByRole("button", { name: "Copy Assignment file path" });

    fireEvent.click(screen.getByRole("button", { name: "Copy Assignment file path" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(ASSIGNMENT_FILE);
    });
    expect(await screen.findByText("Copied")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Copy Course folder path" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(COURSE_FOLDER_PATH);
    });

    fireEvent.click(screen.getByRole("button", { name: "Copy template repository" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("graider-sandbox/csc1120L2Template");
    });

    fireEvent.click(screen.getByRole("button", { name: "Copy Workflow path" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(".github/workflows/grade.yml");
    });
  });

  it("reveals and focuses configuration panels from the overflow menu", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });
    renderAssignmentDetailPage();

    await screen.findByRole("heading", { level: 1, name: "Lab 02" });
    const configurationAndTools = screen.getByText("Configuration and tools").closest("details");
    expect(configurationAndTools).not.toBeNull();
    expect(screen.getAllByText("Technical details")).toHaveLength(1);

    await openOverflowMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Group settings/u }));
    expect(configurationAndTools).toHaveAttribute("open");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Repository mode" }));

    await openOverflowMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Regenerate grading workflow/u }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Grade workflow" }));
  });

  it("calls the grade preview entry point with current assignment detail", async () => {
    const onPreviewGrade = vi.fn();

    mockGraiderUI({
      getAssignmentDetail: vi
        .fn()
        .mockResolvedValue(
          createAssignmentDetailResult(
            createAssignmentDetailJson({ applyState: { status: "applied" } })
          )
        )
    });
    renderAssignmentDetailPage({ onPreviewGrade });

    fireEvent.click(await screen.findByRole("button", { name: "Continue grading" }));

    expect(screen.getByText("Applied").closest("li")).toHaveClass(
      "lifecycle-strip__step--complete"
    );
    expect(screen.queryByRole("button", { name: "Apply to 3 students" })).not.toBeInTheDocument();

    expect(onPreviewGrade).toHaveBeenCalledTimes(1);
    expect(onPreviewGrade).toHaveBeenCalledWith(
      SELECTION,
      expect.objectContaining({
        assignment: expect.objectContaining({ slug: "lab02" })
      }),
      expect.objectContaining({
        assignmentFile: ASSIGNMENT_FILE
      })
    );
  });

  it("calls the grade status entry point with current assignment detail", async () => {
    const onViewGradeStatus = vi.fn();

    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });
    renderAssignmentDetailPage({ onViewGradeStatus });
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await clickOverflowItem("View grading status");

    expect(onViewGradeStatus).toHaveBeenCalledTimes(1);
    expect(onViewGradeStatus).toHaveBeenCalledWith(
      SELECTION,
      expect.objectContaining({
        assignment: expect.objectContaining({ slug: "lab02" })
      }),
      expect.objectContaining({
        assignmentFile: ASSIGNMENT_FILE
      })
    );
  });

  it("enables Generate report and opens the faculty report entry point with assignment context", async () => {
    const onViewFacultyReport = vi.fn();

    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });
    renderAssignmentDetailPage({ onViewFacultyReport });
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await openOverflowMenu();
    const reportItem = screen.getByRole("menuitem", { name: /^Faculty report/u });
    expect(reportItem).toBeEnabled();
    expect(screen.getByText("Generate and view the faculty report.")).toBeInTheDocument();

    fireEvent.click(reportItem);

    expect(onViewFacultyReport).toHaveBeenCalledWith(
      SELECTION,
      expect.objectContaining({
        assignment: expect.objectContaining({ slug: "lab02" })
      }),
      expect.objectContaining({
        courseFolderId: SELECTION.courseFolderId,
        courseFolderPath: SELECTION.courseFolderPath,
        assignmentFile: ASSIGNMENT_FILE
      })
    );
  });

  it("disables Generate report only when the faculty report context is incomplete", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });
    renderAssignmentDetailPage({
      selection: { ...SELECTION, courseFolderPath: "" }
    });
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await openOverflowMenu();
    expect(screen.getByRole("menuitem", { name: /^Faculty report/u })).toBeDisabled();
    expect(
      screen.getByText(
        "A course folder and assignment file are required to generate a faculty report."
      )
    ).toBeInTheDocument();
  });

  it("keeps the full grade status action available from the compact summary", async () => {
    const onViewGradeStatus = vi.fn();

    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });
    renderAssignmentDetailPage({ onViewGradeStatus });

    const summary = await screen.findByLabelText("Grade status summary");
    fireEvent.click(within(summary).getByRole("button", { name: "View full grade status" }));

    expect(onViewGradeStatus).toHaveBeenCalledTimes(1);
    expect(onViewGradeStatus).toHaveBeenCalledWith(
      SELECTION,
      expect.objectContaining({
        assignment: expect.objectContaining({ slug: "lab02" })
      }),
      expect.objectContaining({
        assignmentFile: ASSIGNMENT_FILE
      })
    );
  });

  it("renders remaining concise grade status labels", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult()),
      getAssignmentGradeStatus: vi.fn().mockResolvedValue(
        createAssignmentGradeStatusResult(
          createAssignmentGradeStatusJson({
            repositories: [
              {
                studentId: "queued",
                githubUsername: null,
                section: "001",
                repository: "owner/queued",
                status: "queued",
                conclusion: null,
                startedAt: null,
                completedAt: null,
                diagnostics: []
              },
              {
                studentId: "unknown",
                githubUsername: null,
                section: "001",
                repository: "owner/unknown",
                status: "unknown",
                conclusion: null,
                startedAt: null,
                completedAt: null,
                diagnostics: []
              },
              {
                studentId: "blocked",
                githubUsername: null,
                section: "001",
                repository: "owner/blocked",
                status: "blocked",
                conclusion: null,
                startedAt: null,
                completedAt: null,
                diagnostics: []
              },
              {
                studentId: "token",
                githubUsername: null,
                section: "001",
                repository: "owner/token",
                status: "token_required",
                conclusion: null,
                startedAt: null,
                completedAt: null,
                diagnostics: []
              }
            ]
          })
        )
      )
    });

    renderAssignmentDetailPage();
    await refreshGradeStatus();

    const summary = await screen.findByLabelText("Grade status summary");
    expect(within(summary).getByText("Queued")).toBeInTheDocument();
    expect(within(summary).getByText("Unknown")).toBeInTheDocument();
    expect(within(summary).getByText("Blocked")).toBeInTheDocument();
    expect(within(summary).getByText("Token required")).toBeInTheDocument();
  });

  it("keeps grade status diagnostics collapsed and sanitizes command failures", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult()),
      getAssignmentGradeStatus: vi.fn().mockResolvedValue(
        createAssignmentGradeStatusResult(
          createAssignmentGradeStatusJson({
            diagnostics: [
              {
                code: "grade_status_warning",
                severity: "warning",
                message: "Authorization: Bearer secret-token-value"
              }
            ]
          }),
          {
            error: {
              code: "grade_status_failed",
              message: "Authorization: Bearer secret-token-value",
              exitCode: 1,
              stdoutSnippet: "ghp_secretTokenShouldNotRender",
              stderrSnippet: "secret-token-value"
            }
          }
        )
      )
    });

    renderAssignmentDetailPage();
    await refreshGradeStatus();

    const summary = await screen.findByLabelText("Grade status summary");
    expect(within(summary).getByText("Grade status diagnostics (1)")).toBeInTheDocument();
    expect(within(summary).getByText("Unable to load grade status summary.")).toBeInTheDocument();
    expect(screen.queryByText(/secret-token-value/u)).toBeNull();
    expect(screen.queryByText(/Authorization/u)).toBeNull();
    expect(screen.queryByText(/ghp_secretTokenShouldNotRender/u)).toBeNull();
    expect(screen.getByText("Sensitive diagnostic details were redacted.")).toBeInTheDocument();
  });

  it("does not call mutating commands while loading the grade status summary", async () => {
    const api = mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });

    renderAssignmentDetailPage();
    await refreshGradeStatus();

    await screen.findByLabelText("Grade status summary");

    expect(api.getAssignmentGradeStatus).toHaveBeenCalledWith({
      courseFolderId: SELECTION.courseFolderId,
      courseFolderPath: SELECTION.courseFolderPath,
      assignmentFile: SELECTION.assignmentFile
    });
    expect(api.applyAssignment).not.toHaveBeenCalled();
    expect(api.gradeAssignment).not.toHaveBeenCalled();
    expect(api.getFacultyReport).not.toHaveBeenCalled();
  });

  it("shows copy failure feedback without storing copied values", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("clipboard unavailable"));

    mockClipboard(writeText);
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(createAssignmentDetailResult())
    });

    renderAssignmentDetailPage();

    fireEvent.click(await screen.findByRole("button", { name: "Copy Assignment file path" }));

    // Technical details owns its own copy affordance (built in PR1) with its
    // own feedback text, distinct from the page-level CopyButton's.
    expect(await screen.findByText("Unable to copy")).toBeInTheDocument();
  });

  it("keeps prior detail visible and disables refresh while loading", async () => {
    let resolveRefresh: (value: AssignmentDetailResult) => void = () => undefined;
    const getAssignmentDetail = vi
      .fn()
      .mockResolvedValueOnce(createAssignmentDetailResult())
      .mockImplementationOnce(
        async () =>
          await new Promise<AssignmentDetailResult>((resolve) => {
            resolveRefresh = resolve;
          })
      );

    mockGraiderUI({ getAssignmentDetail });
    renderAssignmentDetailPage();

    expect(await screen.findByText("100")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh assignment detail" }));

    expect(await screen.findByText("Loading assignment detail...")).toBeInTheDocument();
    expect(screen.getByText("100")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh assignment detail" })).toBeDisabled();
    expect(screen.getByText("Refreshing…")).toBeInTheDocument();

    resolveRefresh(
      createAssignmentDetailResult(
        createAssignmentDetailJson({
          metadata: {
            facultyOwner: "professor",
            lmsAssignmentId: "lms-123",
            gradingCategory: "labs",
            points: 90
          }
        })
      )
    );

    expect(await screen.findByText("90")).toBeInTheDocument();
    expect(getAssignmentDetail).toHaveBeenCalledTimes(2);
  });

  it("renders safe command errors without raw snippets", async () => {
    mockGraiderUI({
      getAssignmentDetail: vi.fn().mockResolvedValue(
        createAssignmentDetailResult(null, {
          status: "failure",
          error: {
            code: "invalid_assignment_detail_json",
            message: "Unexpected token secret-token-value",
            exitCode: 0,
            stdoutSnippet: "Authorization: Bearer secret-token-value",
            stderrSnippet: null
          }
        })
      )
    });

    renderAssignmentDetailPage();

    expect(
      await screen.findByText("Graider returned invalid assignment detail JSON.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/secret-token-value/u)).toBeNull();
    expect(screen.queryByText(/Authorization/u)).toBeNull();
  });

  it("explicitly pulls existing assignment repositories, shows progress and refreshes only local lifecycle counts", async () => {
    let finish!: (
      value: import("../../electron/assignmentRepositoryUpdateService").AssignmentRepositoryUpdateResult
    ) => void;
    let reportProgress!: (
      value: import("../../electron/assignmentRepositoryUpdateService").AssignmentRepositoryUpdateProgress
    ) => void;
    const pullLatestAssignmentStudentChanges = vi.fn(
      () =>
        new Promise<
          import("../../electron/assignmentRepositoryUpdateService").AssignmentRepositoryUpdateResult
        >((resolve) => {
          finish = resolve;
        })
    );
    const api = mockAppliedGraiderUI({
      pullLatestAssignmentStudentChanges,
      onAssignmentRepositoryUpdateProgress: (listener) => {
        reportProgress = listener;
        return () => undefined;
      },
      downloadAssignmentRepositories: vi.fn()
    });
    renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });
    await waitFor(() => expect(api.getAssignmentGradingLifecycle).toHaveBeenCalledTimes(1));
    expect(pullLatestAssignmentStudentChanges).not.toHaveBeenCalled();
    const gradeStatusCalls = vi.mocked(api.getAssignmentGradeStatus).mock.calls.length;
    const detailCalls = vi.mocked(api.getAssignmentDetail).mock.calls.length;
    await clickOverflowItem("Pull latest student changes");
    expect(pullLatestAssignmentStudentChanges).toHaveBeenCalledExactlyOnceWith({
      courseFolderId: SELECTION.courseFolderId,
      courseFolderPath: SELECTION.courseFolderPath,
      termCode: "27s1",
      assignmentSlug: "lab02"
    });
    const identity = {
      courseFolderId: SELECTION.courseFolderId,
      termCode: "27s1",
      assignmentSlug: "lab02"
    };
    act(() => reportProgress({ ...identity, completed: 1, total: 2, studentId: "grace" }));
    expect(screen.getByText(/1 of 2 students processed/u)).toBeInTheDocument();
    await clickOverflowItem("Pull latest student changes");
    expect(pullLatestAssignmentStudentChanges).toHaveBeenCalledTimes(1);
    await act(async () =>
      finish({
        status: "partial_success",
        counts: { total: 2, updated: 1, unchanged: 0, failure: 1, notDownloaded: 0 },
        results: [
          { studentId: "ada", outcome: "updated", status: "success", message: "Updated." },
          {
            studentId: "grace",
            outcome: "failure",
            status: "merge_conflict",
            message: "Resolve conflicts manually, then retry."
          }
        ]
      })
    );
    const results = await screen.findByRole("region", { name: "Student pull results" });
    expect(within(results).getByText(/1 updated/u)).toBeInTheDocument();
    expect(within(results).getByText(/Resolve conflicts manually/u)).toBeInTheDocument();
    await waitFor(() => expect(api.getAssignmentGradingLifecycle).toHaveBeenCalledTimes(2));
    expect(api.getAssignmentGradeStatus).toHaveBeenCalledTimes(gradeStatusCalls);
    expect(api.getAssignmentDetail).toHaveBeenCalledTimes(detailCalls);
    expect(api.downloadAssignmentRepositories).not.toHaveBeenCalled();
  });

  it("ignores unrelated progress and cleans up a pull subscription when the assignment view closes", async () => {
    let finish!: (value: import("../../electron/ipc").AssignmentRepositoryUpdateResult) => void;
    let reportProgress!: (
      value: import("../../electron/ipc").AssignmentRepositoryUpdateProgress
    ) => void;
    const unsubscribe = vi.fn();
    const api = mockAppliedGraiderUI({
      pullLatestAssignmentStudentChanges: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      onAssignmentRepositoryUpdateProgress: (listener) => {
        reportProgress = listener;
        return unsubscribe;
      }
    });
    const view = renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });
    await clickOverflowItem("Pull latest student changes");
    act(() =>
      reportProgress({
        courseFolderId: "another-course",
        termCode: "27s1",
        assignmentSlug: "lab02",
        completed: 2,
        total: 3
      })
    );
    expect(screen.getByText("Preparing student updates…")).toBeInTheDocument();
    view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    await act(async () =>
      finish({
        status: "success",
        counts: { total: 0, updated: 0, unchanged: 0, failure: 0, notDownloaded: 0 },
        results: []
      })
    );
    expect(api.getAssignmentGradingLifecycle).toHaveBeenCalledTimes(1);
  });

  it("recovers assignment pull loading after rejection and permits an explicit retry", async () => {
    const pullLatestAssignmentStudentChanges = vi
      .fn()
      .mockRejectedValueOnce(new Error("secret raw transport failure"))
      .mockResolvedValueOnce({
        status: "partial_success",
        counts: { total: 1, updated: 0, unchanged: 0, failure: 0, notDownloaded: 1 },
        results: [
          {
            studentId: "ada",
            outcome: "not_downloaded",
            status: "repository_not_recorded",
            message: "Use Download student repositories to clone missing repositories."
          }
        ]
      });
    const api = mockAppliedGraiderUI({ pullLatestAssignmentStudentChanges });
    renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });
    await clickOverflowItem("Pull latest student changes");
    expect(
      await screen.findByText(/Unable to finish pulling student changes/u)
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Pulling latest student changes")).toBeNull());
    expect(screen.queryByText(/secret raw/u)).toBeNull();
    await clickOverflowItem("Pull latest student changes");
    expect(await screen.findByText(/1 not downloaded/u)).toBeInTheDocument();
    expect(pullLatestAssignmentStudentChanges).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(api.getAssignmentGradingLifecycle).toHaveBeenCalledTimes(3));
  });

  it("opens the repository download folder picker and runs the fixed download command API", async () => {
    const selectRepositoryDownloadFolder = vi
      .fn()
      .mockResolvedValue({ canceled: false, folderPath: "/Users/sean/Downloads/lab02" });
    const downloadAssignmentRepositories = vi
      .fn()
      .mockResolvedValue(createRepositoryDownloadResult());
    mockGraiderUI({ selectRepositoryDownloadFolder, downloadAssignmentRepositories });
    renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await clickOverflowItem("Download student repositories");

    await waitFor(() => expect(downloadAssignmentRepositories).toHaveBeenCalledTimes(1));
    expect(selectRepositoryDownloadFolder).toHaveBeenCalledTimes(1);
    expect(downloadAssignmentRepositories).toHaveBeenCalledWith({
      ...SELECTION,
      destination: "/Users/sean/Downloads/lab02"
    });
  });

  it("does nothing when the repository download folder picker is cancelled", async () => {
    const selectRepositoryDownloadFolder = vi
      .fn()
      .mockResolvedValue({ canceled: true, folderPath: null });
    const downloadAssignmentRepositories = vi.fn();
    mockGraiderUI({ selectRepositoryDownloadFolder, downloadAssignmentRepositories });
    renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await clickOverflowItem("Download student repositories");

    await waitFor(() => expect(selectRepositoryDownloadFolder).toHaveBeenCalledTimes(1));
    expect(downloadAssignmentRepositories).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Repository download results")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows repository download busy state and individual target results", async () => {
    let resolveDownload: (value: AssignmentRepositoryDownloadResult) => void = () => undefined;
    const downloadAssignmentRepositories = vi.fn(
      async () =>
        await new Promise<AssignmentRepositoryDownloadResult>((resolve) => {
          resolveDownload = resolve;
        })
    );
    mockGraiderUI({
      selectRepositoryDownloadFolder: vi
        .fn()
        .mockResolvedValue({ canceled: false, folderPath: "/Users/sean/Downloads/lab02" }),
      downloadAssignmentRepositories
    });
    renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await clickOverflowItem("Download student repositories");

    expect(await screen.findByText("Downloading student repositories")).toBeInTheDocument();
    resolveDownload(createRepositoryDownloadResult());

    const results = await screen.findByLabelText("Repository download results");
    expect(within(results).getByText(/2 cloned, 0 failed of 2/u)).toBeInTheDocument();
    expect(
      within(results).queryByText(/Destination:.*\/Users\/sean\/Downloads\/lab02/u)
    ).toBeNull();
    expect(within(results).getByText("27s1-csc1120-lab02-alpha")).toBeInTheDocument();
    expect(within(results).getByText("27s1-csc1120-lab02-beta")).toBeInTheDocument();
    expect(
      within(results).queryByText(/\/Users\/sean\/Downloads\/lab02\/27s1-csc1120-lab02-alpha/u)
    ).toBeNull();
    expect(within(results).getByText("alpha")).toBeInTheDocument();
    expect(within(results).queryByText(/alpha-gh/u)).toBeNull();
  });

  it("renders one shared group repository result with all group members", async () => {
    const groupResult = createRepositoryDownloadResult({
      repositoryMode: "group",
      totalTargets: 1,
      clonedCount: 1,
      targets: [
        {
          targetId: "team-1",
          groupId: "team-1",
          repositoryName: "27s1-csc1120-lab02-team-1",
          localPath: "/Users/sean/Downloads/lab02/27s1-csc1120-lab02-team-1",
          status: "cloned",
          studentIds: ["alpha", "beta"],
          githubUsernames: ["alpha-gh", "beta-gh"],
          diagnostics: []
        }
      ]
    });
    mockGraiderUI({
      selectRepositoryDownloadFolder: vi
        .fn()
        .mockResolvedValue({ canceled: false, folderPath: groupResult.destination }),
      downloadAssignmentRepositories: vi.fn().mockResolvedValue(groupResult)
    });
    renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await clickOverflowItem("Download student repositories");

    const results = await screen.findByLabelText("Repository download results");
    expect(within(results).getByText(/1 cloned, 0 failed of 1/u)).toBeInTheDocument();
    expect(within(results).getByText("27s1-csc1120-lab02-team-1")).toBeInTheDocument();
    expect(within(results).getByText(/\(team-1\)/u)).toBeInTheDocument();
    expect(within(results).getByText(/alpha, beta/u)).toBeInTheDocument();
    expect(within(results).queryByText(/alpha-gh, beta-gh/u)).toBeNull();
    expect(within(results).getAllByRole("listitem")).toHaveLength(1);
  });

  it("keeps successful download rows visible and reports target and command failures safely", async () => {
    const partialFailure = createRepositoryDownloadResult({
      status: "partial_success",
      clonedCount: 1,
      failedCount: 1,
      targets: [
        createRepositoryDownloadResult().targets[0]!,
        {
          targetId: "student-beta",
          repositoryName: "27s1-csc1120-lab02-beta",
          localPath: "/Users/sean/Downloads/lab02/27s1-csc1120-lab02-beta",
          status: "failed",
          studentIds: ["beta"],
          githubUsernames: ["beta-gh"],
          diagnostics: [
            { message: "Destination folder already exists; Graider left it unchanged." }
          ]
        }
      ],
      diagnostics: [{ message: "One repository could not be downloaded." }]
    });
    const downloadAssignmentRepositories = vi
      .fn()
      .mockResolvedValueOnce(partialFailure)
      .mockRejectedValueOnce(new Error("command failure"));
    mockGraiderUI({
      selectRepositoryDownloadFolder: vi
        .fn()
        .mockResolvedValue({ canceled: false, folderPath: partialFailure.destination }),
      downloadAssignmentRepositories
    });
    renderAssignmentDetailPage();
    await screen.findByRole("heading", { level: 1, name: "Lab 02" });

    await clickOverflowItem("Download student repositories");
    const results = await screen.findByLabelText("Repository download results");
    expect(within(results).getByText("27s1-csc1120-lab02-alpha")).toBeInTheDocument();
    expect(within(results).getByText("27s1-csc1120-lab02-beta")).toBeInTheDocument();
    expect(within(results).getByText(/Destination folder already exists/u)).toBeInTheDocument();
    expect(
      within(results).getByText(/One repository could not be downloaded/u)
    ).toBeInTheDocument();

    await clickOverflowItem("Download student repositories");
    expect(await screen.findByText("Unable to download student repositories.")).toHaveAttribute(
      "role",
      "alert"
    );
    await openOverflowMenu();
    expect(screen.getByRole("menuitem", { name: /^Download student repositories/u })).toBeEnabled();
    expect(screen.queryByText("command failure")).toBeNull();
  });
});
