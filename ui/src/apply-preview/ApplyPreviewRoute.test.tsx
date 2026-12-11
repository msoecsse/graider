import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "../AppRoutes";
import { DashboardDataProvider, useDashboardData } from "../dashboard/DashboardDataContext";
import { describe, expect, it, vi } from "vitest";
import type {
  CombinedDashboardResult,
  CourseFolderDashboardResult,
  CourseFolderRecord
} from "../../electron/ipc";
import { renderAtRoute } from "../test/routeTestUtils";

const COURSE_FOLDER: CourseFolderRecord = {
  id: "course-folder-csc1120",
  path: "/Users/sean/dev/csc1120",
  displayAlias: null,
  lastOpenedAt: "2026-06-09T19:30:00.000Z",
  lastRefreshedAt: null,
  lastDashboardStatus: null
};

const ASSIGNMENT_FILE = "terms/27s1/assignments/lab02/assignment.yml";

const COURSE_TERM_CARD = {
  kind: "course-term",
  displayName: "27s1-csc1120",
  courseSlug: "csc1120",
  courseTitle: "CSC1120",
  coursePath: ".",
  termSlug: "27s1",
  termTitle: "Spring 2027",
  status: "active",
  needsAttention: false,
  attentionCount: 0,
  roster: { sectionCount: 1, activeStudentCount: 3, totalStudentCount: 3 },
  assignmentCount: 1,
  recentAssignments: [
    {
      slug: "lab02",
      title: "Lab 02",
      status: "active",
      assignmentFile: ASSIGNMENT_FILE,
      needsAttention: false,
      diagnostics: []
    }
  ],
  diagnostics: []
};

const createDashboardResult = (): CourseFolderDashboardResult => ({
  courseFolderId: COURSE_FOLDER.id,
  courseFolderPath: COURSE_FOLDER.path,
  status: "success",
  dashboard: {
    schemaVersion: 1,
    commandName: "dashboard",
    status: "success",
    exitCode: 0,
    diagnostics: [],
    summary: { cardCount: 1 },
    cards: [COURSE_TERM_CARD]
  },
  error: null,
  refreshedAt: "2026-06-10T12:00:00.000Z"
});

const createCombinedDashboardResult = (
  results: readonly CourseFolderDashboardResult[]
): CombinedDashboardResult => ({ status: "success", results });

const mockGraiderUI = (overrides: Record<string, unknown> = {}): void => {
  Object.defineProperty(window, "graiderUI", {
    configurable: true,
    value: {
      getAppInfo: vi.fn().mockResolvedValue({ name: "Graider", version: "0.1.0" }),
      checkGitHubAuth: vi.fn().mockResolvedValue({
        status: "connected",
        username: null,
        diagnostic: null,
        diagnosticCode: null
      }),
      listCourseFolders: vi.fn().mockResolvedValue([COURSE_FOLDER]),
      refreshDashboard: vi
        .fn()
        .mockResolvedValue(createCombinedDashboardResult([createDashboardResult()])),
      onAssignmentApplyProgress: vi.fn(() => () => undefined),
      prepareAssignmentTemplateSync: vi.fn().mockResolvedValue({
        available: false,
        repositoryCount: 0,
        templateRepository: null,
        recordedTemplateRevision: null
      }),
      onAssignmentTemplateSyncProgress: vi.fn(() => () => undefined),
      getAssignmentDetail: vi.fn().mockResolvedValue({
        courseFolderId: COURSE_FOLDER.id,
        courseFolderPath: COURSE_FOLDER.path,
        assignmentFile: ASSIGNMENT_FILE,
        status: "success",
        detail: {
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
            lmsAssignmentId: null,
            gradingCategory: "labs",
            points: 100
          },
          deadline: { dueAt: "2027-06-15T23:59:00+09:00", latePolicy: "standard" },
          sections: ["001"],
          roster: { sectionCount: 1, activeStudentCount: 3, totalStudentCount: 3 },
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
          }
        },
        error: null,
        refreshedAt: "2026-06-10T13:00:00.000Z"
      }),
      getAssignmentApplyPreview: vi.fn().mockResolvedValue({
        courseFolderId: COURSE_FOLDER.id,
        courseFolderPath: COURSE_FOLDER.path,
        assignmentFile: ASSIGNMENT_FILE,
        status: "success",
        preview: {
          schemaVersion: 1,
          commandName: "assignment apply-preview",
          status: "success",
          exitCode: 0,
          diagnostics: [],
          assignment: { slug: "lab02", title: "Lab 02", file: ASSIGNMENT_FILE, status: "active" },
          course: { slug: "csc1120", title: "CSC1120" },
          term: { slug: "27s1", title: "Spring 2027" },
          target: { sections: ["001"], sectionCount: 1, studentCount: 1 },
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
            resultFile: "results.json",
            workflowStatus: "available",
            workflowDispatch: "available"
          },
          plan: {
            summary: {
              wouldCreateRepositories: 1,
              wouldUpdateRepositories: 0,
              wouldSkipRepositories: 0,
              blockedRepositories: 0,
              unknownRepositories: 0
            },
            repositories: [
              {
                studentId: "s001",
                githubUsername: "ada",
                section: "001",
                repository: "graider-sandbox/csc1120-lab02-ada",
                status: "would_create",
                reason: "student_repository_missing",
                diagnostics: []
              }
            ]
          },
          files: {
            assignmentFile: ASSIGNMENT_FILE,
            workflowFile: ".github/workflows/grade.yml",
            templateSource: "graider-sandbox/csc1120L2Template@main"
          },
          actions: { apply: { available: true, implemented: false, previewOnly: true } }
        },
        error: null,
        refreshedAt: "2026-06-10T14:00:00.000Z"
      }),
      ...overrides
    }
  });
};

describe("ApplyPreviewRoute", () => {
  it.each(["success", "offline", "recovered"] as const)(
    "updates the shared assignment lifecycle after Apply and rejects an older full refresh (local read=%s)",
    async (read) => {
      mockGraiderUI();
      const request = {
        courseFolderId: COURSE_FOLDER.id,
        courseFolderPath: COURSE_FOLDER.path,
        assignmentFile: ASSIGNMENT_FILE
      };
      const detail = await window.graiderUI.getAssignmentDetail(request);
      const getAssignmentDetail = vi.fn().mockResolvedValue({
        ...detail,
        detail: { ...detail.detail, applyState: { status: "applied" } }
      });
      if (read === "offline")
        getAssignmentDetail.mockRejectedValue(new Error("Local runtime unavailable"));
      const initial = createDashboardResult();
      const initialLifecycle = read === "recovered" ? "partially_applied" : "not_applied";
      const combined = {
        status: "success",
        results: [
          {
            ...initial,
            dashboard: {
              ...initial.dashboard,
              cards: [
                {
                  ...COURSE_TERM_CARD,
                  needsAttention: read === "recovered",
                  recentAssignments: [
                    {
                      ...COURSE_TERM_CARD.recentAssignments[0],
                      applyState: initialLifecycle,
                      needsAttention: read === "recovered"
                    }
                  ]
                }
              ]
            }
          }
        ]
      };
      let finishOlderRefresh!: (value: typeof combined) => void;
      const pendingRefresh = new Promise<typeof combined>((resolve) => {
        finishOlderRefresh = resolve;
      });
      const refreshDashboard = vi
        .fn()
        .mockResolvedValueOnce(combined)
        .mockReturnValue(pendingRefresh);
      Object.assign(window.graiderUI, {
        getAssignmentDetail,
        refreshDashboard,
        applyAssignment: vi.fn().mockResolvedValue({
          ...request,
          status: "success",
          error: null,
          appliedAt: "2026-12-08T20:00:00Z",
          apply: {
            schemaVersion: 1,
            commandName: "assignment apply",
            assignmentFile: ASSIGNMENT_FILE,
            status: "success",
            exitCode: 0,
            diagnostics: [],
            warnings: [],
            errors: [],
            generatedFiles: [],
            summary: { manifestWritten: true }
          }
        })
      });
      const Observer = () => {
        const data = useDashboardData();
        return (
          <>
            <span>
              Cached lifecycle{" "}
              {data.aggregatedDashboard.cards[0]?.card.recentAssignments[0]?.applyState}
            </span>
            <span>
              Cached attention {String(data.aggregatedDashboard.cards[0]?.card.needsAttention)}
            </span>
            <button onClick={() => void data.handleRefreshDashboard()}>Start older refresh</button>
          </>
        );
      };
      render(
        <MemoryRouter initialEntries={["/course/csc1120/27s1/lab02/apply"]}>
          <DashboardDataProvider>
            <Observer />
            <AppRoutes />
          </DashboardDataProvider>
        </MemoryRouter>
      );
      await screen.findByText(`Cached lifecycle ${initialLifecycle}`);
      fireEvent.click(screen.getByRole("button", { name: "Start older refresh" }));
      fireEvent.click(await screen.findByRole("button", { name: "Review apply changes" }));
      fireEvent.click(
        screen.getByLabelText("I understand this will apply changes to student repositories")
      );
      fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
      const expectedLifecycle = read === "offline" ? "unknown" : "applied";
      await screen.findByText(`Cached lifecycle ${expectedLifecycle}`);
      expect(screen.getByText("Cached attention false")).toBeInTheDocument();
      await act(async () => finishOlderRefresh(combined));
      expect(screen.getByText(`Cached lifecycle ${expectedLifecycle}`)).toBeInTheDocument();
      expect(getAssignmentDetail).toHaveBeenCalledOnce();
      expect(getAssignmentDetail).toHaveBeenCalledWith(request);
      expect(refreshDashboard).toHaveBeenCalledTimes(2);
    }
  );

  it("renders a breadcrumb trail with Apply as the current page and the assignment title linking back", async () => {
    mockGraiderUI();
    renderAtRoute(`/course/csc1120/27s1/lab02/apply`);

    await screen.findByRole("heading", { level: 1, name: "Apply Preview" });
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb).toHaveTextContent(
      "Dashboard" + "CSC1120 · Spring 2027" + "Lab 02" + "Apply"
    );
    expect(within(breadcrumb).getByRole("link", { name: "Lab 02" })).toBeInTheDocument();
    expect(within(breadcrumb).getByText("Apply")).toHaveAttribute("aria-current", "page");
  });

  it("navigates back to assignment detail via the assignment breadcrumb", async () => {
    mockGraiderUI();
    renderAtRoute(`/course/csc1120/27s1/lab02/apply`);

    await screen.findByRole("heading", { level: 1, name: "Apply Preview" });
    fireEvent.click(screen.getByRole("link", { name: "Lab 02" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Lab 02" })).toBeInTheDocument();
  });

  it("shows RouteNotFound when the assignment slug is unresolvable", async () => {
    mockGraiderUI();
    renderAtRoute("/course/csc1120/27s1/does-not-exist/apply");

    expect(
      await screen.findByRole("heading", { name: "This page could not be found." })
    ).toBeInTheDocument();
  });
});
