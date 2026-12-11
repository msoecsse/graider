import { rememberStudentSort } from "./studentSort";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GradingEditorViewState, GradingWorkspacePrepareRequest } from "../../electron/ipc";

let updateCanonicalSourceSelection:
  | ((target: { file: string; startLine: number; endLine: number } | undefined) => void)
  | undefined;

vi.mock("./MonacoSourceViewer", () => ({
  MonacoSourceViewer: ({
    annotations,
    navigation,
    initialViewState,
    model,
    onCanonicalViewStateChange,
    onCanonicalSelectionChange,
    studentId
  }: {
    annotations?: readonly unknown[];
    navigation?:
      | { readonly target: { file: string; startLine: number; endLine: number } }
      | undefined;
    initialViewState?: GradingEditorViewState | null;
    model: { combinedText: string; sections: readonly { file: string; status: string }[] };
    onCanonicalViewStateChange?: (viewState: GradingEditorViewState) => void;
    onCanonicalSelectionChange?: (
      target: { file: string; startLine: number; endLine: number } | undefined
    ) => void;
    studentId: string;
  }) => (
    <div
      ref={() => {
        updateCanonicalSourceSelection = onCanonicalSelectionChange;
      }}
    >
      <div data-testid="mock-monaco">
        {studentId}:{model.combinedText}:
        {model.sections.map((section) => `${section.file}-${section.status}`).join(",")}:
        {JSON.stringify(initialViewState ?? null)}
      </div>
      <div data-testid="mock-navigation">{JSON.stringify(navigation?.target ?? null)}</div>
      <div data-testid="mock-annotations">{JSON.stringify(annotations ?? [])}</div>
      <button
        onClick={() =>
          onCanonicalViewStateChange?.({
            scrollTop: 10,
            cursor: { file: "src/Main.java", line: 1, column: 2 }
          })
        }
      >
        Move {studentId} once
      </button>
      <button
        onClick={() =>
          onCanonicalViewStateChange?.({
            scrollTop: 20,
            cursor: { file: "src/Main.java", line: 1, column: 4 }
          })
        }
      >
        Move {studentId} latest
      </button>
      <button
        onClick={() =>
          onCanonicalSelectionChange?.({ file: "src/Main.java", startLine: 1, endLine: 1 })
        }
      >
        Select {studentId} line
      </button>
      <button
        onClick={() =>
          onCanonicalSelectionChange?.({ file: "src/Main.java", startLine: 2, endLine: 5 })
        }
      >
        Select {studentId} range
      </button>
      <button onClick={() => onCanonicalSelectionChange?.(undefined)}>
        Select {studentId} invalid
      </button>
    </div>
  )
}));

vi.mock("./RepositoryDocumentViewer", () => ({
  RepositoryDocumentViewer: ({ request }: { request: { file: string } }) => (
    <div data-testid="document-view">{request.file}</div>
  )
}));

import { GradingWorkspacePage } from "./GradingWorkspacePage";

const REQUEST: GradingWorkspacePrepareRequest = {
  courseFolderId: "course-1",
  courseFolderPath: "/trusted/course",
  termCode: "27s1",
  assignmentSlug: "lab1"
};

const workspace = (
  students = [
    { studentId: "ada", section: "001", gradingStatus: "not_started" },
    { studentId: "grace", section: "002", gradingStatus: "complete" }
  ]
) => ({
  status: "success",
  assignment: { title: "Lab 1", termCode: "27s1", slug: "lab1" },
  requiredFiles: ["src/Main.java"],
  rubric: [],
  students
});

const source = (studentId: string, text = `class ${studentId} {}`) => ({
  status: "success",
  studentId,
  combinedText: text,
  syntheticCombinedLines: [],
  sections: [
    {
      status: "found",
      file: "src/Main.java",
      sourceText: text,
      sourceLineCount: 1,
      combinedStartLine: 1,
      combinedEndLine: 1,
      insertionLine: 1
    }
  ]
});

const snapshot = (
  studentId: string,
  gradingStatus: "not_started" | "in_progress" | "complete" | "published" = "not_started"
) => ({
  status: "success" as const,
  studentId,
  gradingStatus,
  appliedComments: [],
  manualAdjustments: [],
  grade: {
    pointsPossible: 100,
    totalScore: 100,
    categories: [],
    uncategorizedCommentAdjustmentTotal: 0
  }
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
};

const setApis = (
  prepareGradingWorkspace: ReturnType<typeof vi.fn>,
  loadGradingStudentSource: ReturnType<typeof vi.fn>,
  loadGradingStudentViewState: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        status: "success",
        studentId,
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "not_started",
        viewState: null
      })
    ),
  saveGradingStudentViewState: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(
      ({ studentId, viewState }: { studentId: string; viewState: GradingEditorViewState }) =>
        Promise.resolve({
          status: "success",
          studentId,
          submissionCommitSha: "a".repeat(40),
          gradingStatus: "not_started",
          viewState
        })
    ),
  loadGradingStudentSnapshot: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve(snapshot(studentId))
    ),
  loadGradingCommentLibrary: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockResolvedValue({ status: "success", comments: [] }),
  addGradingStudentComment: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        status: "success",
        studentId,
        gradingStatus: "in_progress",
        appliedComments: []
      })
    ),
  editGradingStudentComment: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        status: "success",
        studentId,
        gradingStatus: "in_progress",
        appliedComments: []
      })
    ),
  deleteGradingStudentComment: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        status: "success",
        studentId,
        gradingStatus: "in_progress",
        appliedComments: []
      })
    ),
  addGradingStudentManualAdjustment: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        status: "success",
        studentId,
        gradingStatus: "in_progress",
        manualAdjustments: []
      })
    ),
  editGradingStudentManualAdjustment: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        status: "success",
        studentId,
        gradingStatus: "in_progress",
        manualAdjustments: []
      })
    ),
  deleteGradingStudentManualAdjustment: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        status: "success",
        studentId,
        gradingStatus: "in_progress",
        manualAdjustments: []
      })
    ),
  markGradingStudentComplete: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockImplementation(({ studentId }: { studentId: string }) =>
      Promise.resolve({ status: "success", studentId, gradingStatus: "complete" })
    )
) => {
  Object.assign(window.graiderUI, {
    prepareGradingWorkspace,
    loadGradingStudentSource,
    loadGradingStudentViewState,
    saveGradingStudentViewState,
    loadGradingStudentSnapshot,
    loadGradingCommentLibrary,
    addGradingStudentComment,
    editGradingStudentComment,
    deleteGradingStudentComment,
    addGradingStudentManualAdjustment,
    editGradingStudentManualAdjustment,
    deleteGradingStudentManualAdjustment,
    markGradingStudentComplete
  });
};

afterEach(() => {
  rememberStudentSort({ key: "default", direction: "ascending" });
  vi.useRealTimers();
});

const showAllStudents = async (): Promise<void> => {
  const pill =
    screen.queryByRole("button", { name: /^All\b/u }) ??
    (await screen.findByRole("button", { name: /^All\b/u }));
  fireEvent.click(pill);
};

describe("GradingWorkspacePage source viewer", () => {
  it("treats a re-anchored new source comment as dirty but leaves an unchanged target clean", async () => {
    setApis(vi.fn().mockResolvedValue(workspace()), vi.fn().mockResolvedValue(source("ada")));
    render(<GradingWorkspacePage request={REQUEST} />);

    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Comment" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    expect(
      screen.queryByRole("dialog", { name: "Discard the unsaved comment?" })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add Comment" }));
    act(() =>
      updateCanonicalSourceSelection?.({ file: "src/Main.java", startLine: 2, endLine: 5 })
    );
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    expect(
      screen.getByRole("dialog", { name: "Discard the unsaved comment?" })
    ).toBeInTheDocument();
  });

  it("loads the first selected student using only canonical Slice 15 identity fields", async () => {
    const loadGradingStudentSource = vi.fn().mockResolvedValue(source("ada"));
    setApis(vi.fn().mockResolvedValue(workspace()), loadGradingStudentSource);

    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("ada:class ada {}");
    expect(loadGradingStudentSource).toHaveBeenCalledWith({ ...REQUEST, studentId: "ada" });
    expect(Object.keys(loadGradingStudentSource.mock.calls[0]?.[0] as object).sort()).toEqual([
      "assignmentSlug",
      "courseFolderId",
      "courseFolderPath",
      "studentId",
      "termCode"
    ]);
  });

  it("loads and supplies persisted canonical view state for the same selected identity", async () => {
    const persisted = {
      scrollTop: 88,
      cursor: { file: "src/Main.java", line: 1, column: 4 }
    };
    const loadGradingStudentViewState = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      submissionCommitSha: "a".repeat(40),
      gradingStatus: "complete",
      viewState: persisted
    });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      loadGradingStudentViewState
    );

    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent(JSON.stringify(persisted));
    expect(loadGradingStudentViewState).toHaveBeenCalledWith({ ...REQUEST, studentId: "ada" });
    expect(Object.keys(loadGradingStudentViewState.mock.calls[0]?.[0] as object).sort()).toEqual([
      "assignmentSlug",
      "courseFolderId",
      "courseFolderPath",
      "studentId",
      "termCode"
    ]);
  });

  it("loads switched students and ignores a stale prior response", async () => {
    const ada = deferred<ReturnType<typeof source>>();
    const grace = deferred<ReturnType<typeof source>>();
    const loadGradingStudentSource = vi.fn(({ studentId }: { studentId: string }) =>
      studentId === "ada" ? ada.promise : grace.promise
    );
    setApis(vi.fn().mockResolvedValue(workspace()), loadGradingStudentSource);

    render(<GradingWorkspacePage request={REQUEST} />);
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await waitFor(() => expect(loadGradingStudentSource).toHaveBeenCalledTimes(2));

    await act(async () => grace.resolve(source("grace")));
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("grace:class grace {}");
    await act(async () => ada.resolve(source("ada")));
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:class grace {}");
    expect(screen.getByTestId("mock-monaco")).not.toHaveTextContent("ada:class ada {}");
  });

  it.each([true, false])(
    "scopes restored editor state to the source submission revision (matching=%s)",
    async (matching) => {
      const commitLength = 40;
      const sourceRevision = "a".repeat(commitLength);
      const viewRevision = matching ? sourceRevision : "b".repeat(commitLength);
      const scrollTop = 123;
      const viewState = {
        scrollTop,
        cursor: { file: "src/Main.java", line: 1, column: 2 }
      };
      const pendingSnapshot = deferred<ReturnType<typeof snapshot>>();
      const saveView = vi.fn().mockResolvedValue({ status: "success", studentId: "ada" });
      setApis(
        vi.fn().mockResolvedValue(workspace()),
        vi.fn().mockResolvedValue({ ...source("ada"), documentRevision: sourceRevision }),
        vi.fn().mockResolvedValue({
          status: "success",
          studentId: "ada",
          submissionCommitSha: viewRevision,
          gradingStatus: "not_started",
          viewState
        }),
        saveView,
        vi.fn().mockReturnValue(pendingSnapshot.promise)
      );
      const rendered = render(<GradingWorkspacePage request={REQUEST} />);
      const viewer = await screen.findByTestId("mock-monaco");
      await act(async () => pendingSnapshot.resolve(snapshot("ada")));
      if (matching) {
        expect(viewer).toHaveTextContent(JSON.stringify(viewState));
      } else {
        expect(viewer).not.toHaveTextContent(JSON.stringify(viewState));
        expect(screen.getByText(/submission changed/iu)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Mark Complete" })).toBeDisabled();
        fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
        rendered.unmount();
        await act(async () => {});
        expect(saveView).not.toHaveBeenCalled();
      }
    }
  );

  it("does not restore a stale prior-student view-state response into the current student", async () => {
    const adaView = deferred<{
      status: "success";
      studentId: string;
      submissionCommitSha: string;
      gradingStatus: "not_started";
      viewState: GradingEditorViewState;
    }>();
    const graceView = deferred<{
      status: "success";
      studentId: string;
      submissionCommitSha: string;
      gradingStatus: "not_started";
      viewState: GradingEditorViewState;
    }>();
    const loadView = vi.fn(({ studentId }: { studentId: string }) =>
      studentId === "ada" ? adaView.promise : graceView.promise
    );
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      loadView
    );

    render(<GradingWorkspacePage request={REQUEST} />);
    await waitFor(() => expect(loadView).toHaveBeenCalledWith({ ...REQUEST, studentId: "ada" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await waitFor(() => expect(loadView).toHaveBeenCalledWith({ ...REQUEST, studentId: "grace" }));
    await act(async () =>
      graceView.resolve({
        status: "success",
        studentId: "grace",
        submissionCommitSha: "b".repeat(40),
        gradingStatus: "not_started",
        viewState: {
          scrollTop: 40,
          cursor: { file: "src/Main.java", line: 1, column: 3 }
        }
      })
    );
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent('"scrollTop":40');
    await act(async () =>
      adaView.resolve({
        status: "success",
        studentId: "ada",
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "not_started",
        viewState: {
          scrollTop: 99,
          cursor: { file: "src/Main.java", line: 1, column: 5 }
        }
      })
    );
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:");
    expect(screen.getByTestId("mock-monaco")).not.toHaveTextContent('"scrollTop":99');
  });

  it("debounces rapid changes to one latest canonical save with no extra trust fields", async () => {
    const saveView = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      submissionCommitSha: "a".repeat(40),
      gradingStatus: "not_started",
      viewState: null
    });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      saveView
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    vi.useFakeTimers();

    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    fireEvent.click(screen.getByRole("button", { name: "Move ada latest" }));
    expect(saveView).not.toHaveBeenCalled();
    await act(async () => vi.runAllTimersAsync());

    expect(saveView).toHaveBeenCalledTimes(1);
    expect(saveView).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      viewState: {
        scrollTop: 20,
        cursor: { file: "src/Main.java", line: 1, column: 4 }
      }
    });
    expect(JSON.stringify(saveView.mock.calls[0]?.[0])).not.toMatch(
      /github|repository|commit|sha|status|uri|lineNumber/iu
    );
  });

  it("flushes the prior student's pending snapshot under that identity when switching", async () => {
    const saveView = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      submissionCommitSha: "a".repeat(40),
      gradingStatus: "not_started",
      viewState: null
    });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      saveView
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));

    expect(saveView).toHaveBeenCalledTimes(1);
    expect(saveView.mock.calls[0]?.[0]).toMatchObject({
      studentId: "ada",
      viewState: { scrollTop: 10 }
    });
    await act(async () => vi.runAllTimersAsync());
    expect(saveView).toHaveBeenCalledTimes(1);
  });

  it("restores each student's own saved location across Adams to Brown to Adams navigation", async () => {
    const saved = new Map<string, GradingEditorViewState>();
    const loadView = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        status: "success" as const,
        studentId,
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "not_started" as const,
        viewState: saved.get(studentId) ?? null
      })
    );
    const saveView = vi.fn(
      ({ studentId, viewState }: { studentId: string; viewState: GradingEditorViewState }) => {
        saved.set(studentId, viewState);
        return Promise.resolve({
          status: "success" as const,
          studentId,
          submissionCommitSha: "a".repeat(40),
          gradingStatus: "not_started" as const,
          viewState
        });
      }
    );
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      loadView,
      saveView
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");

    fireEvent.click(screen.getByRole("button", { name: "Move ada latest" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("grace:");
    fireEvent.click(screen.getByRole("button", { name: "Move grace once" }));
    fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));

    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("ada:");
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent('"scrollTop":20');
    expect(screen.getByTestId("mock-monaco")).not.toHaveTextContent('"scrollTop":10');
    expect(saveView.mock.calls.map(([call]) => call.studentId)).toEqual(["ada", "grace"]);
  });

  it("flushes pending valid state on unmount", async () => {
    const saveView = vi.fn().mockResolvedValue({ status: "success", studentId: "ada" });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      saveView
    );
    const rendered = render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    rendered.unmount();
    expect(saveView).toHaveBeenCalledTimes(1);
    await act(async () => vi.runAllTimersAsync());
    expect(saveView).toHaveBeenCalledTimes(1);
  });

  it("disables restoration and autosave when loading reports submission_changed", async () => {
    const saveView = vi.fn();
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      vi.fn().mockResolvedValue({ status: "submission_changed", studentId: "ada" }),
      saveView
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The local submission changed after grading state was created"
    );
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("null");
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(saveView).not.toHaveBeenCalled();
  });

  it("stops later autosaves and warns without reconciling SHA after save submission_changed", async () => {
    const saveView = vi.fn().mockResolvedValue({ status: "submission_changed", studentId: "ada" });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      saveView
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    await act(async () => vi.runAllTimersAsync());
    expect(screen.getByRole("alert")).toHaveTextContent("Existing grading state was not modified");
    fireEvent.click(screen.getByRole("button", { name: "Move ada latest" }));
    await act(async () => vi.runAllTimersAsync());
    expect(saveView).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(saveView.mock.calls)).not.toMatch(/submissionCommitSha/iu);
  });

  it("keeps the editor and student navigation usable after an autosave failure", async () => {
    const saveView = vi.fn().mockRejectedValue(new Error("private path and stack"));
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      saveView
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    await act(async () => vi.runAllTimersAsync());

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Editor position could not be saved safely"
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("private path and stack");
    vi.useRealTimers();
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("grace:");
  });

  it("keeps student navigation usable after a safe source-load failure", async () => {
    const loadGradingStudentSource = vi
      .fn()
      .mockResolvedValueOnce({ status: "repository_not_recorded" })
      .mockResolvedValueOnce(source("grace"));
    setApis(vi.fn().mockResolvedValue(workspace()), loadGradingStudentSource);

    render(<GradingWorkspacePage request={REQUEST} />);

    expect(
      await screen.findByText(/Download this student's repository through Graider/u)
    ).toBeInTheDocument();
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("grace:class grace {}");
  });

  it("does not request source for a fail-closed workspace outcome", async () => {
    const loadGradingStudentSource = vi.fn();
    setApis(
      vi.fn().mockResolvedValue({ status: "faculty_identity_required" }),
      loadGradingStudentSource
    );

    render(<GradingWorkspacePage request={REQUEST} />);

    expect(
      await screen.findByText("Configure your local faculty MSOE username before grading.")
    ).toBeInTheDocument();
    expect(loadGradingStudentSource).not.toHaveBeenCalled();
  });

  it("shows a non-error empty state when the assignment has no required files", async () => {
    const emptyWorkspace = { ...workspace(), requiredFiles: [] };
    setApis(
      vi.fn().mockResolvedValue(emptyWorkspace),
      vi.fn().mockResolvedValue({
        status: "success",
        studentId: "ada",
        combinedText: "",
        sections: [],
        syntheticCombinedLines: []
      })
    );

    render(<GradingWorkspacePage request={REQUEST} />);
    expect(await screen.findByText("No required files are configured.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("passes an all-missing source model to the viewer in configured order", async () => {
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue({
        status: "success",
        studentId: "ada",
        combinedText: "",
        syntheticCombinedLines: [],
        sections: [
          { status: "missing", file: "src/First.java", insertionLine: 1 },
          { status: "missing", file: "src/Second.java", insertionLine: 1 }
        ]
      })
    );

    render(<GradingWorkspacePage request={REQUEST} />);
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent(
      "src/First.java-missing,src/Second.java-missing"
    );
  });
});

describe("GradingWorkspacePage grading snapshot", () => {
  it("loads the selected snapshot with canonical identity and displays the canonical score order", async () => {
    const loadSnapshot = vi.fn().mockResolvedValue({
      ...snapshot("ada"),
      grade: {
        pointsPossible: 100,
        totalScore: 73.25,
        categories: [
          {
            id: "correctness",
            name: "Correctness",
            pointsPossible: 70,
            score: 50.25,
            categorizedCommentAdjustmentTotal: -19.75,
            manualAdjustmentTotal: 0
          },
          {
            id: "quality",
            name: "Code Quality",
            pointsPossible: 30,
            score: 23,
            categorizedCommentAdjustmentTotal: -5,
            manualAdjustmentTotal: -2
          }
        ],
        uncategorizedCommentAdjustmentTotal: 0
      }
    });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot
    );

    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByText("73.25 / 100")).toBeInTheDocument();
    expect(loadSnapshot).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(Object.keys(loadSnapshot.mock.calls[0]?.[0] as object).sort()).toEqual([
      "assignmentSlug",
      "courseFolderId",
      "courseFolderPath",
      "snapshotPurpose",
      "studentId",
      "termCode"
    ]);
    const categories = screen.getByRole("list", { name: "Rubric categories" });
    expect(categories).toHaveTextContent("Correctness50.25 / 70Code Quality23 / 30");
  });

  it.each([
    ["not_started", "Not Started"],
    ["in_progress", "In Progress"],
    ["complete", "Complete"],
    ["published", "Published"]
  ] as const)("displays the %s status as %s", async (gradingStatus, expected) => {
    setApis(
      vi.fn().mockResolvedValue(workspace([{ studentId: "ada", section: "001", gradingStatus }])),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(snapshot("ada", gradingStatus))
    );

    render(<GradingWorkspacePage request={REQUEST} />);

    expect(
      await screen.findByText(expected, { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
  });

  it.each(["not_started", "in_progress"] as const)(
    "offers Mark Complete for %s grading",
    async (gradingStatus) => {
      setApis(
        vi.fn().mockResolvedValue(workspace([{ studentId: "ada", section: "001", gradingStatus }])),
        vi.fn().mockResolvedValue(source("ada")),
        undefined,
        undefined,
        vi.fn().mockResolvedValue(snapshot("ada", gradingStatus))
      );

      render(<GradingWorkspacePage request={REQUEST} />);

      expect(await screen.findByRole("button", { name: "Mark Complete" })).toBeEnabled();
    }
  );

  it.each([
    ["complete", "Complete"],
    ["published", "Published"]
  ] as const)("keeps %s display-only without lifecycle controls", async (gradingStatus, label) => {
    setApis(
      vi.fn().mockResolvedValue(workspace([{ studentId: "ada", section: "001", gradingStatus }])),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(snapshot("ada", gradingStatus))
    );

    render(<GradingWorkspacePage request={REQUEST} />);

    await screen.findByText(label, {
      selector: ".grading-student-snapshot strong"
    });
    expect(screen.queryByRole("button", { name: "Mark Complete" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Mark Published|Set Status|Unpublish/u })
    ).not.toBeInTheDocument();
  });

  it("confirms Mark Complete, sends only the canonical identity, then refreshes the authoritative snapshot", async () => {
    const markComplete = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "complete"
    });
    const refreshed = {
      ...snapshot("ada", "complete"),
      appliedComments: [{ id: "comment", text: "Snapshot comment", deduction: -5 }],
      grade: {
        ...snapshot("ada").grade,
        totalScore: 95,
        categories: [
          {
            id: "quality",
            name: "Code Quality",
            pointsPossible: 100,
            score: 95,
            categorizedCommentAdjustmentTotal: -5,
            manualAdjustmentTotal: 0
          }
        ]
      }
    };
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(snapshot("ada"))
      .mockResolvedValueOnce(refreshed);
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      markComplete
    );

    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Complete" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Mark ada grading complete?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel marking complete" }));
    expect(markComplete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Mark Complete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Mark Complete" }));
    await waitFor(() =>
      expect(markComplete).toHaveBeenCalledWith({ ...REQUEST, studentId: "ada" })
    );
    expect(Object.keys(markComplete.mock.calls[0]?.[0] as object).sort()).toEqual([
      "assignmentSlug",
      "courseFolderId",
      "courseFolderPath",
      "studentId",
      "termCode"
    ]);
    expect(
      await screen.findByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(screen.getByText("Snapshot comment")).toBeInTheDocument();
    expect(
      await screen.findByText("Grading is finished. No students remain to grade.")
    ).toBeInTheDocument();
    expect(screen.getByText("95 / 100", { selector: ".grading-score-total" })).toBeInTheDocument();
    await showAllStudents();
    expect(screen.getByRole("button", { name: /ada · Section 001/u })).toHaveTextContent(
      "Complete"
    );
  });

  it("flushes view state before Mark Complete and persists newer view state after it", async () => {
    const firstSave = deferred<{
      status: "success";
      studentId: string;
      submissionCommitSha: string;
      gradingStatus: "not_started";
      viewState: null;
    }>();
    const saveView = vi
      .fn()
      .mockReturnValueOnce(firstSave.promise)
      .mockResolvedValue({
        status: "success",
        studentId: "ada",
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "complete",
        viewState: null
      });
    const complete = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "complete";
    }>();
    const markComplete = vi.fn().mockReturnValue(complete.promise);
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      saveView,
      vi
        .fn()
        .mockResolvedValueOnce(snapshot("ada", "not_started"))
        .mockResolvedValueOnce(snapshot("ada", "complete")),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      markComplete
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark Complete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Mark Complete" }));
    await waitFor(() => expect(saveView).toHaveBeenCalledTimes(1));
    expect(markComplete).not.toHaveBeenCalled();

    await act(async () =>
      firstSave.resolve({
        status: "success",
        studentId: "ada",
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "not_started",
        viewState: null
      })
    );
    await waitFor(() => expect(markComplete).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Move ada latest" }));
    await act(async () =>
      complete.resolve({ status: "success", studentId: "ada", gradingStatus: "complete" })
    );
    await waitFor(() => expect(saveView).toHaveBeenCalledTimes(2));
    expect(saveView.mock.calls[1]?.[0]).toMatchObject({
      studentId: "ada",
      viewState: { scrollTop: 20 }
    });
  });

  it("retains the authoritative snapshot and blocks later grading mutations after submission_changed", async () => {
    const markComplete = vi
      .fn()
      .mockResolvedValue({ status: "submission_changed", studentId: "ada" });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(snapshot("ada", "not_started")),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      markComplete
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Complete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Mark Complete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("different local submission");
    expect(
      screen.getByText("Not Started", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark Complete" })).toBeDisabled();
  });

  it("keeps a pending Mark Complete bound to its originating student after navigation", async () => {
    const completion = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "complete";
    }>();
    const markComplete = vi.fn().mockReturnValue(completion.promise);
    const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve(snapshot(studentId, studentId === "ada" ? "not_started" : "complete"))
    );
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      markComplete
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Complete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Mark Complete" }));
    await waitFor(() =>
      expect(markComplete).toHaveBeenCalledWith({ ...REQUEST, studentId: "ada" })
    );
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(
      await screen.findByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();

    await act(async () =>
      completion.resolve({ status: "success", studentId: "ada", gradingStatus: "complete" })
    );
    expect(screen.getByRole("button", { name: /grace · Section 002/u })).toHaveClass("selected");
    expect(screen.queryByRole("button", { name: "Mark Complete" })).not.toBeInTheDocument();
  });

  it("displays a missing-state projection as Not Started with a manual score note", async () => {
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(snapshot("ada"))
    );

    render(<GradingWorkspacePage request={REQUEST} />);

    expect(
      await screen.findByText("Not Started", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(screen.getByText("No rubric — enter a score manually")).toBeInTheDocument();
    expect(screen.queryByText("100 / 100")).not.toBeInTheDocument();
    expect(screen.getByText("No rubric categories are configured.")).toBeInTheDocument();
    expect(screen.getByText("No comments applied.")).toBeInTheDocument();
    expect(screen.getByText("No manual adjustments.")).toBeInTheDocument();
  });

  it("ignores a stale snapshot response after switching students", async () => {
    const ada = deferred<ReturnType<typeof snapshot>>();
    const grace = deferred<ReturnType<typeof snapshot>>();
    const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
      studentId === "ada" ? ada.promise : grace.promise
    );
    const loadLibrary = vi.fn().mockResolvedValue({ status: "success", comments: [] });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      loadSnapshot,
      loadLibrary
    );
    const category = (score: number): ReturnType<typeof snapshot>["grade"]["categories"] =>
      [
        {
          id: "quality",
          name: "Code Quality",
          pointsPossible: 100,
          score,
          categorizedCommentAdjustmentTotal: 0,
          manualAdjustmentTotal: 0
        }
      ] as unknown as ReturnType<typeof snapshot>["grade"]["categories"];
    render(<GradingWorkspacePage request={REQUEST} />);
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await waitFor(() => expect(loadSnapshot).toHaveBeenCalledTimes(2));

    await act(async () =>
      grace.resolve({
        ...snapshot("grace"),
        grade: { ...snapshot("grace").grade, totalScore: 82, categories: category(82) }
      })
    );
    expect(
      await screen.findByText("82 / 100", { selector: ".grading-score-total" })
    ).toBeInTheDocument();
    await act(async () =>
      ada.resolve({
        ...snapshot("ada"),
        grade: { ...snapshot("ada").grade, totalScore: 41, categories: category(41) }
      })
    );
    expect(screen.getByText("82 / 100", { selector: ".grading-score-total" })).toBeInTheDocument();
    expect(
      screen.queryByText("41 / 100", { selector: ".grading-score-total" })
    ).not.toBeInTheDocument();
    expect(loadLibrary).toHaveBeenCalledTimes(1);
  });

  it("shows applied comments, source locations, and manual adjustments", async () => {
    const loaded = {
      ...snapshot("ada", "in_progress"),
      appliedComments: [
        { id: "general", text: "General feedback", deduction: -2 },
        {
          id: "single",
          text: "Single line feedback",
          deduction: -3,
          rubricCategoryId: "quality",
          sourceLocation: { file: "src/Main.java", startLine: 7, endLine: 7 }
        },
        {
          id: "range",
          text: "Range feedback",
          deduction: -4,
          sourceLocation: { file: "src/Other.java", startLine: 2, endLine: 5 }
        }
      ],
      manualAdjustments: [
        { id: "manual", rubricCategoryId: "quality", amount: 1.5, note: "Recovered point" }
      ],
      grade: {
        ...snapshot("ada").grade,
        categories: [
          {
            id: "quality",
            name: "Code Quality",
            pointsPossible: 100,
            score: 100,
            categorizedCommentAdjustmentTotal: 0,
            manualAdjustmentTotal: 0
          }
        ]
      }
    };
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(loaded)
    );

    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByText("General feedback")).toBeInTheDocument();
    expect(screen.getByText("Source: src/Main.java, line 7")).toBeInTheDocument();
    expect(screen.getByText("Source: src/Other.java, lines 2–5")).toBeInTheDocument();
    expect(screen.getAllByText("Category: Code Quality")).toHaveLength(2);
    expect(screen.getByText("Adjustment: +1.5")).toBeInTheDocument();
    expect(screen.getByText("Recovered point")).toBeInTheDocument();
  });

  it("isolates snapshot submission mismatch and keeps student navigation usable", async () => {
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce({ status: "submission_changed", studentId: "ada" })
      .mockResolvedValueOnce(snapshot("grace", "complete"));
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      loadSnapshot
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByText(snapshotSubmissionChangedText)).toBeInTheDocument();
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(
      await screen.findByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("grace:");
  });
});

describe("GradingWorkspacePage comment library", () => {
  it("keeps library controls out of the normal grading sidebar", async () => {
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue({
        ...snapshot("ada"),
        appliedComments: [{ id: "applied", text: "Student feedback", deduction: -1 }]
      }),
      vi.fn().mockResolvedValue({
        status: "success",
        comments: [
          { id: "one", title: "Library feedback", text: "Reusable", defaultDeduction: -1, tags: [] }
        ]
      })
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByText("Student feedback")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox", { name: "Search comments" })).not.toBeInTheDocument();
    expect(screen.queryByText("Library feedback")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browse comment library" })).toBeInTheDocument();
  });

  it("searches title, text, and tags case-insensitively and combines multiple tags with AND", async () => {
    const comments = [
      {
        id: "first",
        title: "Loop Style",
        text: "Prefer a clearer iterator",
        defaultDeduction: -1,
        tags: ["Java", "style"]
      },
      {
        id: "second",
        title: "Test coverage",
        text: "Add edge cases",
        defaultDeduction: -2,
        tags: ["Java", "testing"]
      },
      {
        id: "third",
        title: "Naming",
        text: "Use descriptive identifiers",
        defaultDeduction: -0.5,
        tags: ["style"]
      }
    ];
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      undefined,
      vi.fn().mockResolvedValue({ status: "success", comments })
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    const library = await screen.findByRole("list", { name: "Reusable comments" });
    expect(
      within(library)
        .getAllByRole("listitem")
        .map((item) => item.querySelector("strong")?.textContent)
    ).toEqual(["Loop Style", "Test coverage", "Naming"]);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search comments" }), {
      target: { value: "EDGE" }
    });
    expect(screen.getByRole("list", { name: "Reusable comments" })).toHaveTextContent(
      "Test coverage"
    );
    expect(screen.queryByText("Loop Style")).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search comments" }), {
      target: { value: "" }
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Java" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "style" }));
    expect(screen.getByRole("list", { name: "Reusable comments" })).toHaveTextContent("Loop Style");
    expect(screen.queryByText("Test coverage")).not.toBeInTheDocument();
    expect(screen.queryByText("Naming")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search comments" }), {
      target: { value: "naming" }
    });
    expect(screen.getByText("No matching reusable comments.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    expect(await screen.findByTestId("mock-monaco")).toBeInTheDocument();
  });

  it("keeps snapshot and source usable when the library fails without exposing raw errors", async () => {
    const loadLibrary = vi.fn().mockRejectedValue(new Error("/private/course/comments.json stack"));
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(snapshot("ada")),
      loadLibrary
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByText("No rubric — enter a score manually")).toBeInTheDocument();
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("ada:");
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    expect(
      await screen.findByText("The shared comment library could not be loaded safely.")
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("/private/course/comments.json stack");
  });

  it("does not invoke any grading or comment-library mutation API", async () => {
    const mutations = {
      addGradingStudentComment: vi.fn(),
      editGradingStudentComment: vi.fn(),
      deleteGradingStudentComment: vi.fn(),
      createGradingLibraryComment: vi.fn(),
      editGradingLibraryComment: vi.fn(),
      deleteGradingLibraryComment: vi.fn()
    };
    Object.assign(window.graiderUI, mutations);
    const saveView = vi.fn();
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      saveView,
      undefined,
      vi.fn().mockResolvedValue({
        status: "success",
        comments: [
          { id: "one", title: "One", text: "Feedback", defaultDeduction: -1, tags: ["tag"] }
        ]
      })
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    await screen.findByText("One");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search comments" }), {
      target: { value: "feedback" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await screen.findByText("No rubric — enter a score manually");

    Object.values(mutations).forEach((mutation) => expect(mutation).not.toHaveBeenCalled());
    expect(saveView).not.toHaveBeenCalled();
  });
});

describe("GradingWorkspacePage comment application", () => {
  const reusableComment = {
    id: "library-one",
    title: "Loop clarity",
    text: "Use a clearer loop.",
    defaultDeduction: -2,
    defaultRubricCategoryId: "quality",
    tags: ["style"]
  };
  const rubricWorkspace = () => ({
    ...workspace(),
    rubric: [{ id: "quality", name: "Code Quality", points: 100 }]
  });
  const refreshedSnapshot = (studentId = "ada") => ({
    ...snapshot(studentId, "in_progress"),
    appliedComments: [
      {
        id: "applied-id",
        sourceCommentId: "library-one",
        text: "Customized feedback",
        deduction: -4,
        rubricCategoryId: "quality",
        sourceLocation: { file: "src/Main.java", startLine: 2, endLine: 5 }
      }
    ],
    grade: {
      pointsPossible: 100,
      totalScore: 91.5,
      categories: [
        {
          id: "quality",
          name: "Code Quality",
          pointsPossible: 100,
          score: 91.5,
          categorizedCommentAdjustmentTotal: -8.5,
          manualAdjustmentTotal: 0
        }
      ],
      uncategorizedCommentAdjustmentTotal: 0
    }
  });

  it("enables Add Comment for a selected line and applies a direct anchored comment", async () => {
    const addComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: []
    });
    const directComment = {
      id: "direct-id",
      title: "Branch explanation",
      text: "Explain this branch.",
      deduction: -3,
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi
        .fn()
        .mockResolvedValueOnce(snapshot("ada"))
        .mockResolvedValueOnce({
          ...snapshot("ada", "in_progress"),
          appliedComments: [directComment]
        }),
      undefined,
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    expect(screen.getByRole("button", { name: "Add Comment" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Comment" }));
    expect(screen.getByRole("form", { name: "Add comment" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: directComment.text }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Deduction" }), {
      target: { value: "3" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));

    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    expect(addComment.mock.calls[0]?.[0].comment).toMatchObject({
      text: directComment.text,
      deduction: 3,
      sourceLocation: directComment.sourceLocation
    });
    expect(addComment.mock.calls[0]?.[0].comment).not.toHaveProperty("title");
    expect(addComment.mock.calls[0]?.[0].comment).not.toHaveProperty("sourceCommentId");
    expect(await screen.findByText(directComment.text)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save to course library" })
    ).not.toBeInTheDocument();
  });

  it("applies a title-only general comment from the UI", async () => {
    const addComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: []
    });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi
        .fn()
        .mockResolvedValueOnce(snapshot("ada"))
        .mockResolvedValueOnce(snapshot("ada", "in_progress")),
      undefined,
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    expect(addComment).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a comment title or comment text.");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "  \t" }
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: " \n " }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    expect(addComment).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "  Clear naming  " }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Deduction" }), {
      target: { value: "0" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));

    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    expect(addComment.mock.calls[0]?.[0].comment).toMatchObject({
      title: "Clear naming",
      text: "",
      deduction: 0
    });
  });

  it("prefills and locally saves a promoted one-shot without changing its applied snapshot", async () => {
    const oneShot = {
      id: "00000000-0000-4000-8000-000000000004",
      title: "Branch explanation",
      text: "Explain this `branch`.",
      deduction: -2,
      rubricCategoryId: "quality",
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    const addComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: []
    });
    const createLibraryComment = vi.fn().mockResolvedValue({
      status: "success",
      comment: {
        id: "library-promoted",
        title: oneShot.title,
        text: oneShot.text,
        defaultDeduction: -2,
        defaultRubricCategoryId: "quality",
        tags: ["reviewed"]
      },
      diagnostics: [],
      publication: { status: "failure", diagnostics: [] }
    });
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "00000000-0000-4000-8000-000000000004"
    );
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi
        .fn()
        .mockResolvedValueOnce(snapshot("ada"))
        .mockResolvedValueOnce({
          ...snapshot("ada", "in_progress"),
          appliedComments: [oneShot]
        })
        .mockResolvedValue({ ...snapshot("ada", "in_progress"), appliedComments: [oneShot] }),
      vi.fn().mockResolvedValue({
        status: "success",
        comments: [{ ...reusableComment, tags: ["existing"] }]
      }),
      addComment
    );
    Object.assign(window.graiderUI, { createGradingLibraryComment: createLibraryComment });
    render(<GradingWorkspacePage request={REQUEST} />);

    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: oneShot.title }
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: oneShot.text }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Deduction" }), {
      target: { value: "2" }
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Comment rubric category" }), {
      target: { value: "quality" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Edit comment: Explain this `branch`." })
    );
    await screen.findByRole("button", { name: "Add to Library" });
    expect(createLibraryComment).not.toHaveBeenCalled();
    expect(addComment.mock.calls[0]?.[0].comment).toMatchObject({
      id: oneShot.id,
      title: oneShot.title,
      text: oneShot.text,
      deduction: 2,
      rubricCategoryId: "quality",
      sourceLocation: oneShot.sourceLocation
    });
    fireEvent.click(screen.getByRole("button", { name: "Add to Library" }));
    await screen.findByRole("textbox", { name: "Comment text" });
    expect(screen.getByRole("textbox", { name: "Comment text" })).toHaveValue(oneShot.text);
    expect(screen.getByRole("spinbutton", { name: "Default adjustment" })).toHaveValue(-2);
    expect(screen.getByRole("combobox", { name: "Default rubric category" })).toHaveValue(
      "quality"
    );
    expect(screen.getByLabelText("Selected tags")).toBeEmptyDOMElement();
    expect(document.querySelector("#reusable-comment-tag-suggestions option")).toHaveValue(
      "existing"
    );
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));

    await waitFor(() => expect(createLibraryComment).toHaveBeenCalledTimes(1));
    expect(createLibraryComment).toHaveBeenCalledWith({
      courseFolderId: REQUEST.courseFolderId,
      termCode: REQUEST.termCode,
      comment: {
        title: oneShot.title,
        text: oneShot.text,
        defaultDeduction: -2,
        defaultRubricCategoryId: "quality",
        tags: []
      }
    });
    expect(
      screen.getByText(/Comment saved locally, but the shared course repository could not/u)
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Grading" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save to course library" })
    ).not.toBeInTheDocument();
    expect(addComment.mock.calls[0]?.[0].comment).not.toHaveProperty("sourceCommentId");
    expect(screen.getAllByText("branch").every((element) => element.tagName === "CODE")).toBe(true);
  });

  it("keeps promotion out of the grading panel when a saved one-shot cannot refresh its snapshot", async () => {
    const addComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: []
    });
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi
        .fn()
        .mockResolvedValueOnce(snapshot("ada"))
        .mockResolvedValueOnce({ status: "grading_state_error", studentId: "ada", code: "read" }),
      undefined,
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Saved feedback" }
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "The student comment was saved." }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));

    expect(
      await screen.findByText(
        /The grading change was saved, but current grading details could not/u
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save to course library" })
    ).not.toBeInTheDocument();
  });

  it("does not attach a late one-shot promotion offer to a different student", async () => {
    const mutation = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "in_progress";
      appliedComments: readonly [];
    }>();
    const oneShot = {
      id: "00000000-0000-4000-8000-000000000004",
      title: "Late feedback",
      text: "Saved after navigation.",
      deduction: 0,
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "00000000-0000-4000-8000-000000000004"
    );
    const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        ...snapshot(studentId, studentId === "ada" ? "in_progress" : "complete"),
        appliedComments: studentId === "ada" && addComment.mock.calls.length > 0 ? [oneShot] : []
      })
    );
    const addComment = vi.fn(() => mutation.promise);
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Late feedback" }
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Saved after navigation." }
    });
    fireEvent.click(screen.getByRole("button", { name: "Add to Library" }));
    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));

    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Grace draft" }
    });
    await act(async () =>
      mutation.resolve({
        status: "success",
        studentId: "ada",
        gradingStatus: "in_progress",
        appliedComments: []
      })
    );
    expect(addComment).toHaveBeenCalledExactlyOnceWith({
      ...REQUEST,
      studentId: "ada",
      comment: oneShot
    });
    expect(loadSnapshot).toHaveBeenLastCalledWith({
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(screen.getByRole("heading", { name: "Comments · grace" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Grace draft");
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("");
    expect(screen.queryByRole("textbox", { name: "Comment text" })).not.toBeInTheDocument();
    expect(screen.queryByText(oneShot.text)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard comment" }));
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:class grace {}");
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("[]");
    fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));
    fireEvent.click(await screen.findByRole("button", { name: `Edit comment: ${oneShot.text}` }));
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(oneShot.title);
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue(oneShot.text);
    expect(screen.getByRole("button", { name: "Add to Library" })).toBeEnabled();
    expect(addComment).toHaveBeenCalledTimes(1);
  });

  it("uses the selected canonical range for a direct comment and clears stale selection on student switch", async () => {
    const addComment = vi.fn();
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      undefined,
      undefined,
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Select ada range" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Comment" }));
    expect(screen.getByText("Source target: src/Main.java: 2-5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel comment" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
    expect(screen.getByRole("button", { name: "Add Comment" })).toBeDisabled();
    expect(addComment).not.toHaveBeenCalled();
  });

  it("populates reusable defaults, allows overrides, applies a canonical source range, and refreshes the authoritative grade", async () => {
    const addComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: []
    });
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(snapshot("ada"))
      .mockResolvedValueOnce(refreshedSnapshot());
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot,
      vi.fn().mockResolvedValue({ status: "success", comments: [reusableComment] }),
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Select ada range" }));
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    await screen.findByText("Loop clarity");
    fireEvent.click(screen.getByRole("button", { name: "Apply Loop clarity" }));

    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Use a clearer loop.");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Loop clarity");
    expect(screen.getByRole("spinbutton", { name: "Deduction" })).toHaveValue(2);
    expect(screen.getByRole("combobox", { name: "Comment rubric category" })).toHaveValue(
      "quality"
    );
    expect(screen.getByText("Source target: src/Main.java: 2-5")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Customized feedback" }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Deduction" }), {
      target: { value: "4" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));

    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    expect(addComment).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      comment: {
        id: expect.any(String),
        sourceCommentId: "library-one",
        title: "Loop clarity",
        tags: reusableComment.tags,
        text: "Customized feedback",
        deduction: 4,
        rubricCategoryId: "quality",
        sourceLocation: { file: "src/Main.java", startLine: 2, endLine: 5 }
      }
    });
    expect(loadSnapshot).toHaveBeenNthCalledWith(2, {
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(Object.keys(addComment.mock.calls[0]?.[0] as object).sort()).toEqual([
      "assignmentSlug",
      "comment",
      "courseFolderId",
      "courseFolderPath",
      "studentId",
      "termCode"
    ]);
    expect(
      await screen.findByText("91.5 / 100", { selector: ".grading-score-total" })
    ).toBeInTheDocument();
    expect(screen.getByText("Customized feedback")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /ada · Section 001 · In Progress/u })
    ).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(
      '"sourceLocation":{"file":"src/Main.java","startLine":2,"endLine":5}'
    );
    expect(
      screen.queryByRole("button", { name: "Save to course library" })
    ).not.toBeInTheDocument();
  });

  it("drops an invalid reusable default category and applies a general snapshot without source coordinates", async () => {
    const addComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: []
    });
    const invalidDefault = { ...reusableComment, defaultRubricCategoryId: "old-category" };
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi
        .fn()
        .mockResolvedValueOnce(snapshot("ada"))
        .mockResolvedValueOnce({
          ...snapshot("ada", "in_progress"),
          appliedComments: [
            {
              id: "general-id",
              sourceCommentId: "library-one",
              text: reusableComment.text,
              deduction: -2
            }
          ],
          grade: { ...snapshot("ada").grade, totalScore: 98 }
        }),
      vi.fn().mockResolvedValue({ status: "success", comments: [invalidDefault] }),
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply Loop clarity" }));

    expect(screen.getByRole("combobox", { name: "Comment rubric category" })).toHaveValue("");
    expect(screen.getByRole("radio", { name: "General" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    expect(addComment.mock.calls[0]?.[0].comment).not.toHaveProperty("rubricCategoryId");
    expect(addComment.mock.calls[0]?.[0].comment).not.toHaveProperty("sourceLocation");
    expect(await screen.findByText("No rubric — enter a score manually")).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("[]");
  });

  it("allows faculty to clear a valid default category before applying", async () => {
    const addComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: []
    });
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi
        .fn()
        .mockResolvedValueOnce(snapshot("ada"))
        .mockResolvedValueOnce({
          ...snapshot("ada", "in_progress"),
          grade: { ...snapshot("ada").grade, totalScore: 98 }
        }),
      vi.fn().mockResolvedValue({ status: "success", comments: [reusableComment] }),
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply Loop clarity" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Comment rubric category" }), {
      target: { value: "" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));

    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    expect(addComment.mock.calls[0]?.[0].comment).not.toHaveProperty("rubricCategoryId");
  });

  it("clears a category, prevents invalid-source submission, and cancels without mutation", async () => {
    const addComment = vi.fn();
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      undefined,
      vi.fn().mockResolvedValue({ status: "success", comments: [reusableComment] }),
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply Loop clarity" }));
    expect(screen.getByRole("combobox", { name: "Comment rubric category" })).toHaveValue(
      "quality"
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Comment rubric category" }), {
      target: { value: "" }
    });
    expect(screen.getByRole("combobox", { name: "Comment rubric category" })).toHaveValue("");
    act(() => updateCanonicalSourceSelection?.(undefined));
    expect(screen.getByRole("radio", { name: "Source" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Apply comment" })).toBeDisabled();
    expect(
      screen.getByText("Select a valid source line or range, or choose General.")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    // Exercise the submit guard too, independently of the disabled button.
    fireEvent.submit(screen.getByRole("form", { name: "Apply Loop clarity" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Select a valid source line or range"
    );
    expect(addComment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel comment" }));
    expect(
      screen.getByRole("dialog", { name: "Discard the unsaved comment?" })
    ).toBeInTheDocument();
    expect(addComment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard comment" }));
    expect(screen.queryByRole("form", { name: "Apply Loop clarity" })).not.toBeInTheDocument();
    expect(screen.getByText("No comments applied.")).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("[]");
    expect(addComment).not.toHaveBeenCalled();
    expect(window.graiderUI.editGradingStudentComment).not.toHaveBeenCalled();
    expect(window.graiderUI.deleteGradingStudentComment).not.toHaveBeenCalled();
    expect(window.graiderUI.addGradingStudentManualAdjustment).not.toHaveBeenCalled();
    expect(window.graiderUI.editGradingStudentManualAdjustment).not.toHaveBeenCalled();
    expect(window.graiderUI.deleteGradingStudentManualAdjustment).not.toHaveBeenCalled();
    expect(window.graiderUI.markGradingStudentComplete).not.toHaveBeenCalled();
  });

  it("prevents duplicate apply while pending and retains the prior score on failure", async () => {
    const mutation = deferred<{ status: "grading_state_error"; studentId: string; code: string }>();
    const addComment = vi.fn(() => mutation.promise);
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      undefined,
      vi.fn().mockResolvedValue({ status: "success", comments: [reusableComment] }),
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply Loop clarity" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Applying…" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Applying…" }));
    expect(addComment).toHaveBeenCalledTimes(1);
    await act(async () =>
      mutation.resolve({ status: "grading_state_error", studentId: "ada", code: "invalid" })
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Grading state could not be updated safely"
    );
  });

  it("flushes view state before add and saves changes made during the mutation afterward", async () => {
    const firstSave = deferred<{
      status: "success";
      studentId: string;
      submissionCommitSha: string;
      gradingStatus: "not_started";
      viewState: GradingEditorViewState;
    }>();
    const add = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "in_progress";
      appliedComments: readonly [];
    }>();
    const saveView = vi
      .fn()
      .mockImplementationOnce(() => firstSave.promise)
      .mockImplementation(({ studentId, viewState }) =>
        Promise.resolve({
          status: "success",
          studentId,
          submissionCommitSha: "a".repeat(40),
          gradingStatus: "in_progress",
          viewState
        })
      );
    const addComment = vi.fn(() => add.promise);
    const savedComment = {
      id: "saved-id",
      text: reusableComment.text,
      deduction: -2,
      rubricCategoryId: "quality",
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(snapshot("ada"))
      .mockImplementation(({ studentId }: { studentId: string }) =>
        Promise.resolve(
          studentId === "ada"
            ? {
                ...snapshot("ada", "in_progress"),
                appliedComments: [savedComment],
                grade: {
                  ...refreshedSnapshot().grade,
                  totalScore: 98,
                  categories: refreshedSnapshot().grade.categories.map((category) => ({
                    ...category,
                    score: 98,
                    categorizedCommentAdjustmentTotal: -2
                  }))
                }
              }
            : snapshot(studentId, "complete")
        )
      );
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      saveView,
      loadSnapshot,
      vi.fn().mockResolvedValue({ status: "success", comments: [reusableComment] }),
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply Loop clarity" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    await waitFor(() => expect(saveView).toHaveBeenCalledTimes(1));
    expect(addComment).not.toHaveBeenCalled();
    expect(saveView).toHaveBeenNthCalledWith(1, {
      ...REQUEST,
      studentId: "ada",
      viewState: {
        scrollTop: 10,
        cursor: { file: "src/Main.java", line: 1, column: 2 }
      }
    });
    await act(async () =>
      firstSave.resolve({
        status: "success",
        studentId: "ada",
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "not_started",
        viewState: {
          scrollTop: 10,
          cursor: { file: "src/Main.java", line: 1, column: 2 }
        }
      })
    );
    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    expect(addComment).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      comment: expect.objectContaining({
        text: reusableComment.text,
        sourceLocation: savedComment.sourceLocation
      })
    });
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    fireEvent.click(screen.getByRole("button", { name: "Move ada latest" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
    expect(saveView).toHaveBeenCalledTimes(1);
    await act(async () =>
      add.resolve({
        status: "success",
        studentId: "ada",
        gradingStatus: "in_progress",
        appliedComments: []
      })
    );
    await waitFor(() => expect(saveView).toHaveBeenCalledTimes(2));
    expect(saveView).toHaveBeenNthCalledWith(2, {
      ...REQUEST,
      studentId: "ada",
      viewState: {
        scrollTop: 20,
        cursor: { file: "src/Main.java", line: 1, column: 4 }
      }
    });
    expect(loadSnapshot).toHaveBeenNthCalledWith(3, {
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:");
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("[]");
    fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));
    expect(
      await screen.findByText("98 / 100", { selector: ".grading-score-total" })
    ).toBeInTheDocument();
    expect(screen.getByText(savedComment.text)).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(
      JSON.stringify(savedComment.sourceLocation)
    );
    expect(addComment).toHaveBeenCalledTimes(1);
    expect(saveView).toHaveBeenCalledTimes(2);
    expect(saveView.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER).toBeLessThan(
      addComment.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER
    );
    expect(addComment.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER).toBeLessThan(
      saveView.mock.invocationCallOrder[1] ?? Number.MAX_SAFE_INTEGER
    );
  });

  it("keeps a pending student's refresh from replacing the student selected afterward", async () => {
    const add = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "in_progress";
      appliedComments: readonly [];
    }>();
    const adaSnapshot = refreshedSnapshot();
    const graceComment = {
      id: "grace-comment",
      text: "Grace feedback",
      deduction: -20,
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    const graceSnapshot = {
      ...snapshot("grace", "complete"),
      appliedComments: [graceComment],
      grade: {
        ...adaSnapshot.grade,
        totalScore: 80,
        categories: adaSnapshot.grade.categories.map((category) => ({
          ...category,
          score: 80,
          categorizedCommentAdjustmentTotal: -20
        }))
      }
    };
    const adaRefresh = deferred<typeof adaSnapshot>();
    const saveView = vi.fn().mockImplementation(({ studentId, viewState }) =>
      Promise.resolve({
        status: "success",
        studentId,
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "in_progress",
        viewState
      })
    );
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(snapshot("ada"))
      .mockResolvedValueOnce(graceSnapshot)
      .mockImplementationOnce(() => adaRefresh.promise)
      .mockResolvedValue(adaSnapshot);
    const addComment = vi.fn(() => add.promise);
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      saveView,
      loadSnapshot,
      vi.fn().mockResolvedValue({ status: "success", comments: [reusableComment] }),
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Select ada range" }));
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply Loop clarity" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Customized feedback" }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Deduction" }), {
      target: { value: "4" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Applying…" })).toBeDisabled());
    await waitFor(() => expect(addComment).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    fireEvent.click(screen.getByRole("button", { name: "Move ada latest" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(
      await screen.findByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    await act(async () =>
      add.resolve({
        status: "success",
        studentId: "ada",
        gradingStatus: "in_progress",
        appliedComments: []
      })
    );
    expect(loadSnapshot).toHaveBeenNthCalledWith(3, {
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(saveView).not.toHaveBeenCalled();
    expect(screen.getByText("80 / 100", { selector: ".grading-score-total" })).toBeInTheDocument();
    expect(screen.getByText(graceComment.text)).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(
      JSON.stringify([graceComment])
    );
    await act(async () => adaRefresh.resolve(adaSnapshot));
    await waitFor(() => expect(saveView).toHaveBeenCalledTimes(1));
    expect(saveView).toHaveBeenCalledExactlyOnceWith({
      ...REQUEST,
      studentId: "ada",
      viewState: {
        scrollTop: 20,
        cursor: { file: "src/Main.java", line: 1, column: 4 }
      }
    });
    expect(addComment).toHaveBeenCalledExactlyOnceWith({
      ...REQUEST,
      studentId: "ada",
      comment: {
        id: expect.any(String),
        sourceCommentId: reusableComment.id,
        tags: reusableComment.tags,
        title: reusableComment.title,
        text: "Customized feedback",
        deduction: 4,
        rubricCategoryId: "quality",
        sourceLocation: { file: "src/Main.java", startLine: 2, endLine: 5 }
      }
    });
    expect(
      screen.getByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(screen.getByText("80 / 100", { selector: ".grading-score-total" })).toBeInTheDocument();
    expect(screen.getByText(graceComment.text)).toBeInTheDocument();
    expect(screen.queryByText("Customized feedback")).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(
      JSON.stringify([graceComment])
    );
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:class grace {}");
    fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));
    expect(
      await screen.findByText("91.5 / 100", { selector: ".grading-score-total" })
    ).toBeInTheDocument();
    expect(screen.getByText("Customized feedback")).toBeInTheDocument();
    expect(screen.queryByText(graceComment.text)).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(
      JSON.stringify([
        {
          id: "applied-id",
          text: "Customized feedback",
          deduction: -4,
          rubricCategoryName: "Code Quality",
          sourceLocation: { file: "src/Main.java", startLine: 2, endLine: 5 }
        }
      ])
    );
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:class ada {}");
    expect(addComment).toHaveBeenCalledTimes(1);
    expect(saveView).toHaveBeenCalledTimes(1);
  });

  it("blocks further mutation after submission_changed while navigation remains usable", async () => {
    const addComment = vi
      .fn()
      .mockResolvedValue({ status: "submission_changed", studentId: "ada" });
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      undefined,
      vi.fn().mockResolvedValue({ status: "success", comments: [reusableComment] }),
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Browse comment library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply Loop clarity" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("different local submission");
    expect(screen.getByRole("button", { name: "Apply comment" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    expect(addComment).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("grace:");
    expect(addComment).toHaveBeenCalledTimes(1);
  });

  it("shows persisted source annotations on initial load and replaces them when switching students", async () => {
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce({
        ...snapshot("ada", "in_progress"),
        appliedComments: [
          {
            id: "existing",
            text: "Persisted source feedback",
            deduction: -1,
            sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
          },
          { id: "general", text: "General only", deduction: -1 }
        ]
      })
      .mockResolvedValueOnce({
        ...snapshot("grace", "complete"),
        appliedComments: [{ id: "grace-general", text: "Grace general", deduction: -2 }]
      });
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      loadSnapshot
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByTestId("mock-annotations")).toHaveTextContent(
      "Persisted source feedback"
    );
    expect(screen.getByTestId("mock-annotations")).not.toHaveTextContent("General only");
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("[]");
  });
});

describe("GradingWorkspacePage applied comment editing and deletion", () => {
  const rubricWorkspace = () => ({
    ...workspace(),
    rubric: [
      { id: "quality", name: "Code Quality", points: 60 },
      { id: "correctness", name: "Correctness", points: 40 }
    ]
  });
  const appliedComment = {
    id: "applied-one",
    sourceCommentId: "library-one",
    text: "Original feedback",
    deduction: -5,
    rubricCategoryId: "quality"
  };
  const gradingSnapshot = (
    gradingStatus: "not_started" | "in_progress" | "complete" | "published",
    comments: readonly (typeof appliedComment & {
      readonly sourceLocation?: { file: string; startLine: number; endLine: number };
    })[] = [appliedComment],
    totalScore = 95
  ) => ({
    ...snapshot("ada", gradingStatus),
    appliedComments: comments,
    grade: {
      pointsPossible: 100,
      totalScore,
      categories: [
        {
          id: "quality",
          name: "Code Quality",
          pointsPossible: 60,
          score: totalScore - 40,
          categorizedCommentAdjustmentTotal: totalScore - 100,
          manualAdjustmentTotal: 0
        },
        {
          id: "correctness",
          name: "Correctness",
          pointsPossible: 40,
          score: 40,
          categorizedCommentAdjustmentTotal: 0,
          manualAdjustmentTotal: 0
        }
      ],
      uncategorizedCommentAdjustmentTotal: 0
    }
  });

  it("shows positive magnitude for a legacy positive applied deduction and rejects negative input", async () => {
    const addComment = vi.fn();
    const positiveComment = { ...appliedComment, deduction: 4 };
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(gradingSnapshot("in_progress", [positiveComment])),
      undefined,
      addComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit comment: Original feedback" }));
    expect(screen.getByRole("spinbutton", { name: "Deduction" })).toHaveValue(4);
    fireEvent.click(screen.getByRole("button", { name: "Cancel comment" }));
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Penalty" }
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Too broad." }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Deduction" }), {
      target: { value: "-1" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Deduction must be zero or greater."
    );
    expect(addComment).not.toHaveBeenCalled();
  });

  it("edits snapshot values without sending provenance and refreshes authoritative score and published status", async () => {
    const refreshedComment = {
      ...appliedComment,
      text: "Revised feedback",
      deduction: -8,
      rubricCategoryId: "correctness"
    };
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(gradingSnapshot("published"))
      .mockResolvedValueOnce(gradingSnapshot("complete", [refreshedComment], 92));
    const editComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "complete",
      appliedComments: [refreshedComment]
    });
    const saveView = vi.fn().mockImplementation(({ studentId, viewState }) =>
      Promise.resolve({
        status: "success",
        studentId,
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "published",
        viewState
      })
    );
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      saveView,
      loadSnapshot,
      vi.fn().mockResolvedValue({
        status: "success",
        comments: [
          {
            id: "library-one",
            title: "Different defaults",
            text: "Library text must not be loaded",
            defaultDeduction: -99,
            tags: []
          }
        ]
      }),
      undefined,
      editComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit comment: Original feedback" }));
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Original feedback");
    expect(screen.getByRole("spinbutton", { name: "Deduction" })).toHaveValue(5);
    expect(screen.getByRole("combobox", { name: "Comment rubric category" })).toHaveValue(
      "quality"
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Revised feedback" }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Deduction" }), {
      target: { value: "8" }
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Comment rubric category" }), {
      target: { value: "correctness" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));

    await waitFor(() => expect(editComment).toHaveBeenCalledTimes(1));
    expect(saveView).toHaveBeenCalledTimes(1);
    expect(saveView.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER).toBeLessThan(
      editComment.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER
    );
    expect(editComment).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      commentId: "applied-one",
      replacement: {
        text: "Revised feedback",
        deduction: 8,
        rubricCategoryId: "correctness"
      }
    });
    expect(editComment.mock.calls[0]?.[0].replacement).not.toHaveProperty("sourceCommentId");
    expect(Object.keys(editComment.mock.calls[0]?.[0] as object).sort()).toEqual([
      "assignmentSlug",
      "commentId",
      "courseFolderId",
      "courseFolderPath",
      "replacement",
      "studentId",
      "termCode"
    ]);
    expect(await screen.findByText("Revised feedback")).toBeInTheDocument();
    expect(screen.getByText("92 / 100")).toBeInTheDocument();
    expect(
      screen.getByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
  });

  it("retains an anchored target until Use current selection explicitly replaces it", async () => {
    const anchored = {
      ...appliedComment,
      sourceLocation: { file: "src/Main.java", startLine: 7, endLine: 7 }
    };
    const retained = { ...anchored, text: "Updated feedback at original location" };
    const moved = {
      ...retained,
      sourceLocation: { file: "src/Main.java", startLine: 2, endLine: 5 }
    };
    // Deliberately stale mutation responses: saved comments must come from the snapshot.
    const editComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: [anchored]
    });
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(gradingSnapshot("in_progress", [anchored]))
      .mockResolvedValueOnce(gradingSnapshot("in_progress", [retained]))
      .mockResolvedValueOnce(gradingSnapshot("in_progress", [moved]));
    const sourceText = [
      "class Ada {",
      "  void run() {",
      "    work();",
      "    work();",
      "  }",
      "",
      "}"
    ].join("\n");
    const sourceModel = source("ada", sourceText);
    const sourceLineCount = sourceText.split("\n").length;
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue({
        ...sourceModel,
        sections: sourceModel.sections.map((section) => ({
          ...section,
          sourceLineCount,
          combinedEndLine: sourceLineCount
        }))
      }),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      editComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(await screen.findByRole("button", { name: "Edit comment: Original feedback" }));
    expect(screen.getByText("Source target: src/Main.java: 7")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use current selection" })).toBeDisabled();
    act(() => updateCanonicalSourceSelection?.(moved.sourceLocation));
    expect(screen.getByRole("button", { name: "Use current selection" })).toBeEnabled();
    expect(screen.getByText("Source target: src/Main.java: 7")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: retained.text }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
    await screen.findByRole("button", { name: `Edit comment: ${retained.text}` });
    expect(editComment).toHaveBeenNthCalledWith(1, {
      ...REQUEST,
      studentId: "ada",
      commentId: anchored.id,
      replacement: {
        text: retained.text,
        deduction: Math.abs(anchored.deduction),
        rubricCategoryId: anchored.rubricCategoryId,
        sourceLocation: anchored.sourceLocation
      }
    });
    expect(loadSnapshot).toHaveBeenNthCalledWith(2, {
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(retained.text);
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(
      JSON.stringify(anchored.sourceLocation)
    );
    expect(screen.getByTestId("mock-annotations")).not.toHaveTextContent(
      JSON.stringify(moved.sourceLocation)
    );

    fireEvent.click(screen.getByRole("button", { name: `Edit comment: ${retained.text}` }));
    expect(screen.getByText("Source target: src/Main.java: 7")).toBeInTheDocument();
    act(() => updateCanonicalSourceSelection?.(undefined));
    expect(screen.getByRole("button", { name: "Use current selection" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Use current selection" }));
    expect(screen.getByText("Source target: src/Main.java: 7")).toBeInTheDocument();
    expect(editComment).toHaveBeenCalledTimes(1);
    act(() => updateCanonicalSourceSelection?.(moved.sourceLocation));
    expect(screen.getByText("Source target: src/Main.java: 7")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use current selection" }));
    expect(screen.getByText("Source target: src/Main.java: 2-5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
    await screen.findByRole("button", { name: `Edit comment: ${moved.text}` });
    expect(editComment).toHaveBeenNthCalledWith(2, {
      ...REQUEST,
      studentId: "ada",
      commentId: anchored.id,
      replacement: {
        text: moved.text,
        deduction: Math.abs(anchored.deduction),
        rubricCategoryId: anchored.rubricCategoryId,
        sourceLocation: moved.sourceLocation
      }
    });
    expect(editComment).toHaveBeenCalledTimes(2);
    expect(loadSnapshot).toHaveBeenNthCalledWith(3, {
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(moved.text);
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(
      JSON.stringify(moved.sourceLocation)
    );
    expect(screen.getByTestId("mock-annotations")).not.toHaveTextContent(
      JSON.stringify(anchored.sourceLocation)
    );
    fireEvent.click(screen.getByRole("button", { name: `Edit comment: ${moved.text}` }));
    expect(screen.getByText("Source target: src/Main.java: 2-5")).toBeInTheDocument();
  });

  it("supports Source to General and requires a canonical target for General to Source", async () => {
    const { rubricCategoryId: initialCategory, ...general } = {
      ...appliedComment,
      title: "Loop feedback",
      tags: ["loops"]
    };
    const anchored = {
      ...general,
      rubricCategoryId: initialCategory,
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    const restoredSource = { ...general, sourceLocation: anchored.sourceLocation };
    // Mutation responses deliberately retain the old classification. Only the
    // authoritative snapshot should determine saved comments and annotations.
    const editComment = vi
      .fn()
      .mockResolvedValueOnce({
        status: "success",
        studentId: "ada",
        gradingStatus: "in_progress",
        appliedComments: [anchored]
      })
      .mockResolvedValueOnce({
        status: "success",
        studentId: "ada",
        gradingStatus: "in_progress",
        appliedComments: [general]
      });
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(gradingSnapshot("in_progress", [anchored]))
      .mockResolvedValueOnce({
        ...gradingSnapshot("in_progress"),
        appliedComments: [general]
      })
      .mockResolvedValueOnce({
        ...gradingSnapshot("in_progress"),
        appliedComments: [restoredSource]
      });
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      editComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("Original feedback");
    fireEvent.click(await screen.findByRole("button", { name: "Edit comment: Original feedback" }));
    expect(screen.getByRole("radio", { name: "Source" })).toBeChecked();
    fireEvent.change(screen.getByRole("combobox", { name: "Comment rubric category" }), {
      target: { value: "" }
    });
    fireEvent.click(screen.getByRole("radio", { name: "General" }));
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
    await screen.findByRole("button", { name: "Edit comment: Original feedback" });
    expect(editComment).toHaveBeenNthCalledWith(1, {
      ...REQUEST,
      studentId: "ada",
      commentId: general.id,
      replacement: {
        title: general.title,
        text: general.text,
        deduction: Math.abs(general.deduction)
      }
    });
    expect(editComment.mock.calls[0]?.[0].replacement).not.toHaveProperty("sourceLocation");
    expect(editComment.mock.calls[0]?.[0].replacement).not.toHaveProperty("rubricCategoryId");
    expect(loadSnapshot).toHaveBeenNthCalledWith(2, {
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("[]");

    fireEvent.click(screen.getByRole("button", { name: "Edit comment: Original feedback" }));
    expect(screen.getByRole("radio", { name: "General" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(general.title);
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue(general.text);
    expect(screen.getByRole("spinbutton", { name: "Deduction" })).toHaveValue(
      Math.abs(general.deduction)
    );
    expect(screen.getByRole("combobox", { name: "Comment rubric category" })).toHaveValue("");
    expect(screen.getByRole("radio", { name: "Source" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Source" }));
    expect(screen.getByRole("radio", { name: "General" })).toBeChecked();
    expect(editComment).toHaveBeenCalledTimes(1);
    act(() => updateCanonicalSourceSelection?.(anchored.sourceLocation));
    expect(screen.getByRole("radio", { name: "Source" })).toBeEnabled();
    fireEvent.click(screen.getByRole("radio", { name: "Source" }));
    expect(screen.getByText("Source target: src/Main.java: 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
    await screen.findByRole("button", { name: "Edit comment: Original feedback" });
    expect(editComment).toHaveBeenNthCalledWith(2, {
      ...REQUEST,
      studentId: "ada",
      commentId: general.id,
      replacement: {
        title: general.title,
        text: general.text,
        deduction: Math.abs(general.deduction),
        sourceLocation: anchored.sourceLocation
      }
    });
    expect(loadSnapshot).toHaveBeenNthCalledWith(3, {
      ...REQUEST,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("Original feedback");
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent(
      JSON.stringify(anchored.sourceLocation)
    );
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:class ada {}");
    fireEvent.click(screen.getByRole("button", { name: "Edit comment: Original feedback" }));
    expect(screen.getByRole("radio", { name: "Source" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(general.title);
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue(general.text);
    expect(screen.getByRole("spinbutton", { name: "Deduction" })).toHaveValue(
      Math.abs(general.deduction)
    );
    expect(screen.getByRole("combobox", { name: "Comment rubric category" })).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Cancel comment" }));
    expect(editComment).toHaveBeenCalledTimes(2);
  });

  it("requires deletion confirmation, honors cancel, and refreshes status and annotations after confirm", async () => {
    const anchored = {
      ...appliedComment,
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    const deleteComment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "complete",
      appliedComments: []
    });
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi
        .fn()
        .mockResolvedValueOnce(gradingSnapshot("published", [anchored]))
        .mockResolvedValueOnce(gradingSnapshot("complete", [], 100)),
      undefined,
      undefined,
      undefined,
      deleteComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete comment: Original feedback" })
    );
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Original feedback");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Adjustment: -5");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("src/Main.java, line 1");
    fireEvent.click(screen.getByRole("button", { name: "Cancel deleting comment" }));
    expect(deleteComment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete comment: Original feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm deleting comment" }));

    await waitFor(() => expect(deleteComment).toHaveBeenCalledTimes(1));
    expect(deleteComment).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      commentId: "applied-one"
    });
    expect(await screen.findByText("No comments applied.")).toBeInTheDocument();
    expect(screen.getByText("100 / 100")).toBeInTheDocument();
    expect(
      screen.getByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("[]");
  });

  it("keeps the authoritative comment, score, and annotation after edit and delete failures", async () => {
    const anchored = {
      ...appliedComment,
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    const editComment = vi
      .fn()
      .mockResolvedValue({ status: "grading_state_error", studentId: "ada", code: "invalid" });
    const deleteComment = vi.fn().mockResolvedValue({ status: "not_found", studentId: "ada" });
    const loadSnapshot = vi.fn().mockResolvedValue(gradingSnapshot("in_progress", [anchored], 95));
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      editComment,
      deleteComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit comment: Original feedback" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Local fake" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Grading state could not be updated safely"
    );
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard comment" }));
    expect(screen.getByText("Original feedback")).toBeInTheDocument();
    expect(screen.queryByText("Local fake", { selector: ".grading-comment-list p" })).toBeNull();
    expect(screen.getByText("95 / 100")).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("Original feedback");

    fireEvent.click(screen.getByRole("button", { name: "Delete comment: Original feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm deleting comment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "selected grading record could not be found"
    );
    expect(screen.getByText("Original feedback")).toBeInTheDocument();
    expect(screen.getByText("95 / 100")).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("Original feedback");
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
  });

  it("flushes and defers view-state saves around delete through the shared mutation sequence", async () => {
    const firstSave = deferred<{
      status: "success";
      studentId: string;
      submissionCommitSha: string;
      gradingStatus: "in_progress";
      viewState: GradingEditorViewState;
    }>();
    const deletion = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "in_progress";
      appliedComments: readonly [];
    }>();
    const saveView = vi
      .fn()
      .mockImplementationOnce(() => firstSave.promise)
      .mockImplementation(({ studentId, viewState }) =>
        Promise.resolve({
          status: "success",
          studentId,
          submissionCommitSha: "a".repeat(40),
          gradingStatus: "in_progress",
          viewState
        })
      );
    const deleteComment = vi.fn(() => deletion.promise);
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      saveView,
      vi
        .fn()
        .mockResolvedValueOnce(gradingSnapshot("in_progress"))
        .mockResolvedValueOnce(gradingSnapshot("in_progress", [], 100)),
      undefined,
      undefined,
      undefined,
      deleteComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Move ada once" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete comment: Original feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm deleting comment" }));
    await waitFor(() => expect(saveView).toHaveBeenCalledTimes(1));
    expect(deleteComment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Move ada latest" }));
    await act(async () =>
      firstSave.resolve({
        status: "success",
        studentId: "ada",
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "in_progress",
        viewState: { scrollTop: 10, cursor: { file: "src/Main.java", line: 1, column: 2 } }
      })
    );
    await waitFor(() => expect(deleteComment).toHaveBeenCalledTimes(1));
    await act(async () =>
      deletion.resolve({
        status: "success",
        studentId: "ada",
        gradingStatus: "in_progress",
        appliedComments: []
      })
    );
    await waitFor(() => expect(saveView).toHaveBeenCalledTimes(2));
    expect(saveView.mock.calls[1]?.[0]).toMatchObject({
      studentId: "ada",
      viewState: { scrollTop: 20 }
    });
    expect(saveView.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER).toBeLessThan(
      deleteComment.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER
    );
    expect(deleteComment.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER).toBeLessThan(
      saveView.mock.invocationCallOrder[1] ?? Number.MAX_SAFE_INTEGER
    );
  });

  it("keeps a pending edit bound to its original student and blocks later mutations on submission change", async () => {
    const edit = deferred<{ status: "submission_changed"; studentId: string }>();
    const editComment = vi.fn((_request: unknown) => edit.promise);
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      vi
        .fn()
        .mockResolvedValueOnce(gradingSnapshot("in_progress"))
        .mockResolvedValueOnce(snapshot("grace", "complete"))
        .mockResolvedValueOnce({ status: "submission_changed", studentId: "ada" }),
      undefined,
      undefined,
      editComment
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit comment: Original feedback" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Ada pending feedback" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
    await waitFor(() => expect(editComment).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("grace:");
    await act(async () => edit.resolve({ status: "submission_changed", studentId: "ada" }));
    expect(editComment.mock.calls[0]?.[0]).toMatchObject({
      studentId: "ada",
      commentId: "applied-one",
      replacement: expect.objectContaining({ text: "Ada pending feedback" })
    });
    expect(
      screen.getByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:");
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("[]");
    expect(screen.queryByText("Ada pending feedback")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));
    expect(await screen.findByRole("alert")).toHaveTextContent("different local submission");
    expect(
      screen.queryByRole("button", { name: "Edit comment: Original feedback" })
    ).not.toBeInTheDocument();
    expect(editComment).toHaveBeenCalledTimes(1);
  });
});

describe("GradingWorkspacePage manual adjustments", () => {
  const rubricWorkspace = () => ({
    ...workspace(),
    rubric: [
      { id: "quality", name: "Code Quality", points: 60 },
      { id: "correctness", name: "Correctness", points: 40 }
    ]
  });
  const adjustmentSnapshot = (
    gradingStatus: "not_started" | "in_progress" | "complete" | "published",
    manualAdjustments: readonly {
      id: string;
      rubricCategoryId: string;
      amount: number;
      note?: string;
    }[] = [],
    totalScore = 100
  ) => ({
    ...snapshot("ada", gradingStatus),
    manualAdjustments,
    grade: {
      pointsPossible: 100,
      totalScore,
      categories: [
        {
          id: "quality",
          name: "Code Quality",
          pointsPossible: 60,
          score: 60,
          categorizedCommentAdjustmentTotal: 0,
          manualAdjustmentTotal: 0
        },
        {
          id: "correctness",
          name: "Correctness",
          pointsPossible: 40,
          score: 40,
          categorizedCommentAdjustmentTotal: 0,
          manualAdjustmentTotal: 0
        }
      ],
      uncategorizedCommentAdjustmentTotal: 0
    }
  });

  it("adds a signed decimal adjustment through the narrow API and refreshes the canonical score", async () => {
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(adjustmentSnapshot("not_started"))
      .mockResolvedValueOnce(
        adjustmentSnapshot(
          "in_progress",
          [
            { id: "00000000-0000-4000-8000-000000000000", rubricCategoryId: "quality", amount: 1.5 }
          ],
          101.5
        )
      );
    const addAdjustment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      manualAdjustments: []
    });
    const saveView = vi.fn().mockImplementation(({ studentId, viewState }) =>
      Promise.resolve({
        status: "success",
        studentId,
        submissionCommitSha: "a".repeat(40),
        gradingStatus: "not_started",
        viewState
      })
    );
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "00000000-0000-4000-8000-000000000000"
    );
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      saveView,
      loadSnapshot,
      undefined,
      undefined,
      undefined,
      undefined,
      addAdjustment
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Move ada once" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add adjustment" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Adjustment rubric category" }), {
      target: { value: "quality" }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
      target: { value: "1.5" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save new adjustment" }));

    await waitFor(() => expect(addAdjustment).toHaveBeenCalledTimes(1));
    expect(saveView.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER).toBeLessThan(
      addAdjustment.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER
    );
    expect(addAdjustment).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      adjustment: {
        id: "00000000-0000-4000-8000-000000000000",
        rubricCategoryId: "quality",
        amount: 1.5
      }
    });
    expect(await screen.findByText("101.5 / 100")).toBeInTheDocument();
    expect(
      screen.getByText("In Progress", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
  });

  it("edits and deletes persisted adjustments without locally changing the score", async () => {
    const original = { id: "adjustment-id", rubricCategoryId: "quality", amount: -2, note: "Late" };
    const edited = { id: "adjustment-id", rubricCategoryId: "correctness", amount: 3.25 };
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce(adjustmentSnapshot("published", [original], 98))
      .mockResolvedValueOnce(adjustmentSnapshot("complete", [edited], 103.25))
      .mockResolvedValueOnce(adjustmentSnapshot("complete", [], 100));
    const editAdjustment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "complete",
      manualAdjustments: [edited]
    });
    const deleteAdjustment = vi.fn().mockResolvedValue({
      status: "success",
      studentId: "ada",
      gradingStatus: "complete",
      manualAdjustments: []
    });
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      editAdjustment,
      deleteAdjustment
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit adjustment: quality" }));
    expect(screen.getByRole("combobox", { name: "Adjustment rubric category" })).toHaveValue(
      "quality"
    );
    expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(-2);
    expect(screen.getByRole("textbox", { name: "Note (optional)" })).toHaveValue("Late");
    fireEvent.change(screen.getByRole("combobox", { name: "Adjustment rubric category" }), {
      target: { value: "correctness" }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
      target: { value: "3.25" }
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Note (optional)" }), {
      target: { value: "" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save adjustment" }));

    await waitFor(() => expect(editAdjustment).toHaveBeenCalledTimes(1));
    expect(editAdjustment).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      adjustmentId: "adjustment-id",
      replacement: { rubricCategoryId: "correctness", amount: 3.25 }
    });
    expect(await screen.findByText("103.25 / 100")).toBeInTheDocument();
    expect(
      screen.getByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish this student's report" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Delete adjustment: correctness" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Correctness");
    fireEvent.click(screen.getByRole("button", { name: "Cancel deleting adjustment" }));
    expect(deleteAdjustment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete adjustment: correctness" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm deleting adjustment" }));
    await waitFor(() => expect(deleteAdjustment).toHaveBeenCalledTimes(1));
    expect(deleteAdjustment).toHaveBeenCalledWith({
      ...REQUEST,
      studentId: "ada",
      adjustmentId: "adjustment-id"
    });
    expect(await screen.findByText("100 / 100")).toBeInTheDocument();
    expect(
      screen.getByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
  });

  it("disables adjustment creation when the assignment has no rubric", async () => {
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(snapshot("ada"))
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByRole("button", { name: "Add adjustment" })).toBeDisabled();
    expect(screen.getByText("Manual adjustments require a rubric category.")).toBeInTheDocument();
  });

  it("validates the canonical category and finite signed amount without changing Monaco", async () => {
    const loaded = adjustmentSnapshot(
      "in_progress",
      [{ id: "negative", rubricCategoryId: "quality", amount: -0.25 }],
      99.75
    );
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue({
        ...loaded,
        appliedComments: [
          {
            id: "anchored-comment",
            text: "Keep this annotation",
            deduction: -1,
            sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
          }
        ]
      })
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByText("Adjustment: -0.25")).toBeInTheDocument();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("Keep this annotation");
    fireEvent.click(screen.getByRole("button", { name: "Add adjustment" }));
    const save = screen.getByRole("button", { name: "Save new adjustment" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox", { name: "Adjustment rubric category" }), {
      target: { value: "quality" }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
      target: { value: "Infinity" }
    });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
      target: { value: "-2.75" }
    });
    expect(save).toBeEnabled();
    expect(screen.getByTestId("mock-annotations")).toHaveTextContent("Keep this annotation");
  });

  it("retains the authoritative adjustment and blocks later mutations after failure or submission change", async () => {
    const original = { id: "adjustment-id", rubricCategoryId: "quality", amount: -2, note: "Late" };
    const editAdjustment = vi
      .fn()
      .mockResolvedValue({ status: "grading_state_error", studentId: "ada", code: "invalid" });
    const deleteAdjustment = vi
      .fn()
      .mockResolvedValue({ status: "submission_changed", studentId: "ada" });
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue(adjustmentSnapshot("published", [original], 98)),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      editAdjustment,
      deleteAdjustment
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit adjustment: quality" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
      target: { value: "5" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save adjustment" }));
    await waitFor(() => expect(editAdjustment).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Adjustment: -2")).toBeInTheDocument();
    expect(screen.getByText("98 / 100")).toBeInTheDocument();
    expect(screen.getByText("Late")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("could not be updated safely");

    // The failed edit left the adjustment editor open with unsaved changes, so
    // opening the delete confirmation must ask before discarding that draft.
    fireEvent.click(screen.getByRole("button", { name: "Delete adjustment: quality" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard adjustment" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm deleting adjustment" }));
    await waitFor(() => expect(deleteAdjustment).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Adjustment: -2")).toBeInTheDocument();
    expect(screen.getByText("98 / 100")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("different local submission");
    expect(screen.getByRole("button", { name: "Add adjustment" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit adjustment: quality" })).toBeDisabled();
  });

  it("keeps an adjustment mutation bound to its originating student after navigation", async () => {
    const add = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "in_progress";
      manualAdjustments: readonly [];
    }>();
    const addAdjustment = vi.fn().mockReturnValue(add.promise);
    const loadSnapshot = vi
      .fn()
      .mockImplementation(({ studentId }: { studentId: string }) =>
        Promise.resolve(
          studentId === "ada"
            ? adjustmentSnapshot("not_started")
            : { ...adjustmentSnapshot("complete", [], 80), studentId: "grace" }
        )
      );
    setApis(
      vi.fn().mockResolvedValue(rubricWorkspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      undefined,
      undefined,
      addAdjustment
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    fireEvent.click(await screen.findByRole("button", { name: "Add adjustment" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Adjustment rubric category" }), {
      target: { value: "quality" }
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
      target: { value: "1" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save new adjustment" }));
    await waitFor(() => expect(addAdjustment).toHaveBeenCalledTimes(1));
    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(await screen.findByText("80 / 100")).toBeInTheDocument();
    await act(async () =>
      add.resolve({
        status: "success",
        studentId: "ada",
        gradingStatus: "in_progress",
        manualAdjustments: []
      })
    );
    expect(addAdjustment).toHaveBeenCalledWith(
      expect.objectContaining({ studentId: "ada", adjustment: expect.any(Object) })
    );
    expect(screen.getByText("80 / 100")).toBeInTheDocument();
    expect(screen.queryByText("100 / 100")).not.toBeInTheDocument();
  });
});

describe("GradingWorkspacePage grading progress and filters", () => {
  it("derives header progress and filter pill counts from the same source as the student list", async () => {
    setApis(
      vi.fn().mockResolvedValue(
        workspace([
          { studentId: "ada", section: "001", gradingStatus: "not_started" },
          { studentId: "grace", section: "002", gradingStatus: "complete" },
          { studentId: "henry", section: "003", gradingStatus: "published" },
          { studentId: "ida", section: "004", gradingStatus: "in_progress" }
        ])
      ),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId)))
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByText("2 of 4 graded · 1 published")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "To grade 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Graded 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Published 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All 4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ada · Section 001/u })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ida · Section 004/u })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /grace · Section 002/u })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /henry · Section 003/u })).not.toBeInTheDocument();
  });

  it("changes only which students are listed when a filter pill is selected", async () => {
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId)))
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:");

    fireEvent.click(await screen.findByRole("button", { name: "Graded 1" }));
    expect(screen.queryByRole("button", { name: /ada · Section 001/u })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /grace · Section 002/u })).toBeInTheDocument();
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:");
  });

  it("has no students listed for a filter with a zero count and explains why", async () => {
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId)))
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    fireEvent.click(await screen.findByRole("button", { name: "Published 0" }));
    expect(screen.getByText("No reports have been published yet.")).toBeInTheDocument();
  });

  it("moves to the next visible student and wraps in the active filter", async () => {
    setApis(
      vi.fn().mockResolvedValue(
        workspace([
          { studentId: "ada", section: "001", gradingStatus: "not_started" },
          { studentId: "grace", section: "002", gradingStatus: "complete" },
          { studentId: "henry", section: "003", gradingStatus: "complete" }
        ])
      ),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId)))
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:");

    await showAllStudents();
    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("henry:"));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:"));
  });

  it("disables filter-relative navigation when the active filter is empty", async () => {
    setApis(
      vi.fn().mockResolvedValue(
        workspace([
          { studentId: "ada", section: "001", gradingStatus: "complete" },
          { studentId: "grace", section: "002", gradingStatus: "published" }
        ])
      ),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId)))
    );
    render(<GradingWorkspacePage request={REQUEST} />);

    expect(await screen.findByRole("button", { name: "Next ungraded" })).toBeDisabled();
    expect(screen.getByText("No other visible students.")).toBeInTheDocument();
  });

  it("wraps Previous within the active filter", async () => {
    setApis(
      vi.fn().mockResolvedValue(
        workspace([
          { studentId: "ada", section: "001", gradingStatus: "not_started" },
          { studentId: "grace", section: "002", gradingStatus: "in_progress" }
        ])
      ),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId)))
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");

    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
  });

  it("gives navigation secondary weight so it never competes with Mark Complete or the header publish action", async () => {
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId)))
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");

    expect(screen.getByRole("button", { name: "Previous" })).toHaveClass("secondary-action");
    expect(screen.getByRole("button", { name: "Previous" })).not.toHaveClass("primary-action");
    expect(screen.getByRole("button", { name: "Next ungraded" })).toHaveClass("secondary-action");
    expect(screen.getByRole("button", { name: "Next ungraded" })).not.toHaveClass("primary-action");

    const markComplete = screen.getByRole("button", { name: "Mark Complete" });
    expect(markComplete).toHaveClass("primary-action");
    expect(markComplete).not.toHaveClass("secondary-action");

    const headerPublish = screen.getByRole("button", { name: /^Publish \d+ reports?$/u });
    expect(headerPublish).toHaveClass("primary-action");
    expect(headerPublish).not.toHaveClass("secondary-action");
  });

  it("keeps the student list and grading pane in agreement about status after a fresh snapshot load", async () => {
    setApis(
      vi.fn().mockResolvedValue(
        workspace([
          { studentId: "ada", section: "001", gradingStatus: "not_started" },
          { studentId: "grace", section: "002", gradingStatus: "not_started" }
        ])
      ),
      vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
      undefined,
      undefined,
      vi.fn(({ studentId }: { studentId: string }) =>
        Promise.resolve(snapshot(studentId, studentId === "grace" ? "published" : "not_started"))
      )
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");

    fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
    expect(
      await screen.findByText("Published", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    await showAllStudents();
    expect(screen.getByRole("button", { name: /grace · Section 002/u })).toHaveTextContent(
      "Published"
    );
    expect(screen.getByRole("button", { name: /grace · Section 002/u })).not.toHaveTextContent(
      "Not Started"
    );
  });
});

const snapshotSubmissionChangedText =
  "The local submission changed after grading state was created. Existing grading state belongs to a different local submission and is not being applied.";

describe("comment mutation viewer identity", () => {
  it.each(["", "report.pdf", "report.docx"])(
    "preserves mounted viewer state through add, edit, duplicate, promotion, and delete while viewing %s",
    async (file) => {
      const original = {
        id: "original",
        title: "Naming",
        text: "Original body",
        deduction: 2,
        rubricCategoryId: "quality",
        tags: ["design"],
        sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
      };
      let comments = [original];
      const success = () => ({
        status: "success",
        studentId: "ada",
        gradingStatus: "in_progress",
        appliedComments: comments
      });
      const add = vi.fn(async ({ comment, duplicateOfCommentId }) => {
        comments = [
          ...comments,
          duplicateOfCommentId === undefined
            ? comment
            : {
                ...structuredClone(comments.find(({ id }) => id === duplicateOfCommentId)),
                id: comment.id
              }
        ];
        return success();
      });
      const edit = vi.fn(async ({ commentId, replacement }) => {
        comments = comments.map((comment) =>
          comment.id === commentId ? { ...comment, ...replacement } : comment
        );
        return success();
      });
      const remove = vi.fn(async ({ commentId }) => {
        comments = comments.filter(({ id }) => id !== commentId);
        return success();
      });
      const commitLength = 40;
      const loadSource = vi.fn().mockResolvedValue({
        ...source("ada"),
        documents: ["report.pdf", "report.docx"],
        documentRevision: "a".repeat(commitLength)
      });
      setApis(
        vi.fn().mockResolvedValue({
          ...workspace(),
          rubric: [{ id: "quality", name: "Quality", points: 100 }]
        }),
        loadSource,
        undefined,
        undefined,
        vi.fn(async () => ({ ...snapshot("ada", "in_progress"), appliedComments: comments })),
        undefined,
        add,
        edit,
        remove
      );
      const createLibrary = vi.fn(async ({ comment }) => ({
        status: "success",
        comment: { ...comment, id: "library-copy" },
        diagnostics: [],
        publication: { status: "success" }
      }));
      Object.assign(window.graiderUI, { createGradingLibraryComment: createLibrary });
      render(<GradingWorkspacePage request={REQUEST} />);
      const monaco = await screen.findByTestId("mock-monaco");
      const select = screen.getByRole("combobox", { name: "View submission file" });
      if (file !== "") fireEvent.change(select, { target: { value: file } });
      const viewer = file === "" ? monaco : screen.getByTestId("document-view");
      const gradingScrollTop = 850;
      viewer.scrollTop = gradingScrollTop;
      const assertPosition = () => {
        expect(screen.getByTestId("mock-monaco")).toBe(monaco);
        expect(viewer.isConnected).toBe(true);
        expect(viewer.scrollTop).toBe(gradingScrollTop);
        expect(select).toHaveValue(file);
        expect(loadSource).toHaveBeenCalledTimes(1);
      };
      fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
        target: { value: "section" }
      });
      assertPosition();
      fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
      assertPosition();
      fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
        target: { value: "Added" }
      });
      fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
        target: { value: "New body" }
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Sort by", hidden: true }), {
        target: { value: "lastName" }
      });
      expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("New body");
      assertPosition();
      fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
      await screen.findByRole("button", { name: "Edit comment: New body" });
      assertPosition();
      expect(screen.queryByRole("button", { name: "Add to Library" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Save to course library" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Edit comment: Original body" }));
      fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
      await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
      const duplicateId = add.mock.calls[1]?.[0].comment.id;
      expect(duplicateId).not.toBe(original.id);
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Save comment" })).toBeEnabled()
      );
      expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(original.title);
      expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue(original.text);
      assertPosition();
      fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
        target: { value: "Copy body" }
      });
      fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
      await screen.findByRole("button", { name: "Edit comment: Copy body" });
      expect(comments.find(({ id }) => id === "original")).toEqual(original);
      expect(comments.find(({ id }) => id === duplicateId)).toMatchObject({
        tags: original.tags,
        sourceLocation: original.sourceLocation,
        rubricCategoryId: "quality"
      });
      assertPosition();
      fireEvent.click(screen.getByRole("button", { name: "Edit comment: Copy body" }));
      fireEvent.click(screen.getByRole("button", { name: "Add to Library" }));
      await screen.findByRole("textbox", { name: "Comment text" });
      expect(screen.getByRole("textbox", { name: "Comment text" })).toHaveValue("Copy body");
      expect(screen.getByLabelText("Selected tags")).toHaveTextContent("design");
      assertPosition();
      fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
      await waitFor(() => expect(createLibrary).toHaveBeenCalledTimes(1));
      await screen.findByRole("button", { name: "Edit comment: Copy body" });
      assertPosition();
      fireEvent.click(screen.getByRole("button", { name: "Edit comment: Copy body" }));
      expect(screen.queryByRole("button", { name: "Add to Library" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Cancel comment" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete comment: Copy body" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm deleting comment" }));
      await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Edit comment: Copy body" })).toBeNull()
      );
      expect(comments.find(({ id }) => id === "original")).toEqual(original);
      assertPosition();
    }
  );
});

it("duplicates a library-derived applied instance into the active editor without creating a reusable entry", async () => {
  const original = {
    id: "library-applied",
    sourceCommentId: "reusable",
    title: "Naming",
    text: "Library feedback",
    deduction: 2,
    tags: ["style"],
    rubricCategoryId: "quality",
    sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
  };
  let comments = [original];
  const add = vi.fn(async ({ comment, duplicateOfCommentId }) => {
    expect(duplicateOfCommentId).toBe(original.id);
    comments = [original, { ...structuredClone(original), id: comment.id }];
    return {
      status: "success",
      studentId: "ada",
      gradingStatus: "in_progress",
      appliedComments: comments
    };
  });
  const createReusable = vi.fn();
  setApis(
    vi.fn().mockResolvedValue({
      ...workspace(),
      rubric: [{ id: "quality", name: "Quality", points: 100 }]
    }),
    vi.fn().mockResolvedValue(source("ada")),
    undefined,
    undefined,
    vi.fn(async () => ({ ...snapshot("ada", "in_progress"), appliedComments: comments })),
    undefined,
    add
  );
  Object.assign(window.graiderUI, { createGradingLibraryComment: createReusable });
  render(<GradingWorkspacePage request={REQUEST} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit comment: Library feedback" }));
  expect(screen.queryByRole("button", { name: "Add to Library" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
  await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole("button", { name: "Save comment" })).toBeEnabled());
  expect(comments[1]).toEqual({ ...original, id: add.mock.calls[0]?.[0].comment.id });
  expect(comments[1]?.id).not.toBe(original.id);
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(original.title);
  expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue(original.text);
  expect(screen.queryByRole("button", { name: "Add to Library" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
    target: { value: "Copy draft" }
  });
  expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Copy draft");
  expect(original.text).toBe("Library feedback");
  expect(createReusable).not.toHaveBeenCalled();
});

it("loads faculty-local recents and records only successful applications through the existing library editor", async () => {
  const library = [
    { id: "older", title: "Older", text: "Older body", defaultDeduction: -2, tags: ["style"] },
    { id: "newer", title: "Newer", text: "Newer body", defaultDeduction: 0, tags: [] }
  ];
  const add = vi.fn().mockResolvedValue({
    status: "success",
    studentId: "ada",
    gradingStatus: "in_progress",
    appliedComments: []
  });
  setApis(
    vi.fn().mockResolvedValue(workspace()),
    vi
      .fn()
      .mockImplementation(({ studentId }: { studentId: string }) =>
        Promise.resolve(source(studentId))
      ),
    undefined,
    undefined,
    undefined,
    vi.fn().mockResolvedValue({
      status: "success",
      comments: library,
      recentCommentIds: ["newer", "older"]
    }),
    add
  );
  render(<GradingWorkspacePage request={REQUEST} />);
  const recent = await screen.findByRole("combobox", { name: "Recent Comments" });
  expect(within(recent).getAllByRole("option")[1]).toHaveTextContent("Newer");
  fireEvent.change(recent, { target: { value: "comment:older" } });
  expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Older body");
  expect(add).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Back to grading" }));
  expect(within(recent).getAllByRole("option")[1]).toHaveTextContent("Newer");
  fireEvent.change(recent, { target: { value: "comment:older" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Back to grading" })).not.toBeInTheDocument()
  );
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({
      comment: expect.objectContaining({
        sourceCommentId: "older",
        text: "Older body",
        deduction: 2,
        tags: ["style"],
        id: expect.any(String)
      })
    })
  );
  expect(within(recent).getAllByRole("option")[1]).toHaveTextContent("Older");
});

it("navigates saved comment anchors after reopening and uses relocated positions after Pull latest changes", async () => {
  let relocated = false;
  const target = () => ({
    file: "src/Main.java",
    startLine: relocated ? 3 : 1,
    endLine: relocated ? 3 : 1
  });
  const loadSnapshot = vi.fn().mockImplementation(() =>
    Promise.resolve({
      ...snapshot("ada"),
      appliedComments: [
        {
          id: "saved",
          text: "Saved anchor",
          deduction: 0,
          sourceLocation: target(),
          ...(relocated
            ? {
                sourceAnchor: {
                  status: "relocated",
                  originalCommitSha: "a".repeat(40),
                  originalLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
                }
              }
            : {})
        }
      ]
    })
  );
  const loadedSource = () => {
    const loaded = source("ada", "one\ntwo\nthree");
    return {
      ...loaded,
      sections: loaded.sections.map((section) => ({
        ...section,
        sourceLineCount: 3,
        combinedEndLine: 3
      }))
    };
  };
  setApis(
    vi.fn().mockResolvedValue(workspace()),
    vi.fn().mockImplementation(async () => loadedSource()),
    undefined,
    undefined,
    loadSnapshot
  );
  Object.assign(window.graiderUI, {
    pullLatestGradingStudentChanges: vi.fn(async () => {
      relocated = true;
      return { status: "success" };
    })
  });
  const first = render(<GradingWorkspacePage request={REQUEST} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Show comment location: Saved anchor" })
  );
  expect(screen.getByTestId("mock-navigation")).toHaveTextContent(JSON.stringify(target()));
  first.unmount();
  render(<GradingWorkspacePage request={REQUEST} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Show comment location: Saved anchor" })
  );
  expect(screen.getByTestId("mock-navigation")).toHaveTextContent(JSON.stringify(target()));
  fireEvent.click(screen.getByRole("button", { name: "Pull latest changes" }));
  await waitFor(() =>
    expect(screen.getByText("Source: src/Main.java, line 3")).toBeInTheDocument()
  );
  fireEvent.click(screen.getByRole("button", { name: "Show comment location: Saved anchor" }));
  expect(screen.getByTestId("mock-navigation")).toHaveTextContent(JSON.stringify(target()));
});

describe("grading workflow cleanup", () => {
  it.each(["complete", "published", "in_progress"] as const)(
    "explicitly undoes a marked %s zero without changing student, source, or comments; persists across remount",
    async (status) => {
      let zeroed = true;
      const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
        Promise.resolve(
          studentId === "grace"
            ? snapshot("grace", "complete")
            : {
                ...snapshot(studentId, zeroed ? status : "in_progress"),
                appliedComments: [{ id: "keep", text: "Preserved instructor note", deduction: 2 }],
                grade: {
                  ...snapshot(studentId).grade,
                  categories: [
                    {
                      id: "code",
                      name: "Code",
                      pointsPossible: 100,
                      score: 98,
                      categorizedCommentAdjustmentTotal: -2,
                      manualAdjustmentTotal: 0
                    }
                  ],
                  totalScore: zeroed ? 0 : 98,
                  ...(zeroed ? { finalScoreOverride: 0 } : {})
                }
              }
        )
      );
      setApis(
        vi.fn().mockResolvedValue(
          workspace([
            { studentId: "ada", section: "001", gradingStatus: status },
            { studentId: "grace", section: "002", gradingStatus: "complete" }
          ])
        ),
        vi.fn(({ studentId }: { studentId: string }) =>
          Promise.resolve(source(studentId, "fresh student source"))
        ),
        undefined,
        undefined,
        loadSnapshot
      );
      const undo = vi.fn().mockImplementation(() => {
        zeroed = false;
        return Promise.resolve({
          status: "success",
          studentId: "ada",
          gradingStatus: "in_progress"
        });
      });
      Object.assign(window.graiderUI, { markGradingStudentComplete: undo });
      const page = render(<GradingWorkspacePage request={REQUEST} />);
      const action = await screen.findByRole("button", { name: "Undo zero and complete" });
      expect(screen.getByText(/Final score set to 0/u)).toBeInTheDocument();
      action.focus();
      expect(fireEvent.keyDown(action, { key: "Enter" })).toBe(true);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      fireEvent.click(action);
      await waitFor(() =>
        expect(undo).toHaveBeenCalledExactlyOnceWith({
          ...REQUEST,
          studentId: "ada",
          undoZeroAndComplete: true
        })
      );
      expect(
        await screen.findByText("98 / 100", { selector: ".grading-score-total" })
      ).toBeInTheDocument();
      expect(screen.getByText("Preserved instructor note")).toBeInTheDocument();
      expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:fresh student source");
      expect(
        screen.queryByRole("button", { name: "Undo zero and complete" })
      ).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "To grade 1" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Graded 1" })).toBeInTheDocument();
      await showAllStudents();
      fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
      await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
      fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));
      expect(
        await screen.findByText("98 / 100", { selector: ".grading-score-total" })
      ).toBeInTheDocument();
      page.unmount();
      render(<GradingWorkspacePage request={REQUEST} />);
      expect(
        await screen.findByText("98 / 100", { selector: ".grading-score-total" })
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Undo zero and complete" })
      ).not.toBeInTheDocument();
    }
  );

  it("does not offer undo for an unmarked calculated zero", async () => {
    setApis(
      vi
        .fn()
        .mockResolvedValue(
          workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }])
        ),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi.fn().mockResolvedValue({
        ...snapshot("ada", "complete"),
        grade: {
          ...snapshot("ada").grade,
          totalScore: 0
        }
      })
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    expect(
      screen.queryByRole("button", { name: "Undo zero and complete" })
    ).not.toBeInTheDocument();
    expect(window.graiderUI.markGradingStudentComplete).not.toHaveBeenCalled();
  });

  it("keeps the explicit undo available after Pull latest and invalidates a stale report preview", async () => {
    let pulled = false;
    let undone = false;
    setApis(
      vi
        .fn()
        .mockResolvedValue(
          workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }])
        ),
      vi.fn(() => Promise.resolve(source("ada", pulled ? "Fresh correction" : "Original source"))),
      undefined,
      undefined,
      vi.fn(() =>
        Promise.resolve({
          ...snapshot("ada", pulled || undone ? "in_progress" : "complete"),
          grade: {
            ...snapshot("ada").grade,
            totalScore: undone ? 100 : 0,
            ...(undone ? {} : { finalScoreOverride: 0 })
          }
        })
      )
    );
    const pendingPreview = deferred<{
      status: string;
      studentId: string;
      html: string;
      warnings: [];
    }>();
    const undo = vi.fn().mockImplementation(() => {
      undone = true;
      return Promise.resolve({ status: "success", studentId: "ada", gradingStatus: "in_progress" });
    });
    Object.assign(window.graiderUI, {
      pullLatestGradingStudentChanges: vi.fn(async () => {
        pulled = true;
        return { status: "success" };
      }),
      markGradingStudentComplete: undo,
      previewGradingStudentReport: vi.fn().mockReturnValue(pendingPreview.promise)
    });
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Pull latest changes" }));
    await waitFor(() =>
      expect(screen.getByTestId("mock-monaco")).toHaveTextContent("Fresh correction")
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview Report" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo zero and complete" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Undo zero and complete" })
      ).not.toBeInTheDocument()
    );
    await act(async () =>
      pendingPreview.resolve({
        status: "success",
        studentId: "ada",
        html: "<p>Stale zero report</p>",
        warnings: []
      })
    );
    expect(screen.queryByTitle("Grading report preview")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish Report" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark Complete" })).toBeInTheDocument();
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("Fresh correction");
    expect(undo).toHaveBeenCalledExactlyOnceWith({
      ...REQUEST,
      studentId: "ada",
      undoZeroAndComplete: true
    });
  });

  it.each(["rejected", "submission_changed"])(
    "preserves zero and surfaces an undo %s failure",
    async (failure) => {
      setApis(
        vi
          .fn()
          .mockResolvedValue(
            workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }])
          ),
        vi.fn().mockResolvedValue(source("ada")),
        undefined,
        undefined,
        vi.fn().mockResolvedValue({
          ...snapshot("ada", "complete"),
          grade: {
            ...snapshot("ada").grade,
            totalScore: 0,
            finalScoreOverride: 0
          }
        })
      );
      const undo =
        failure === "rejected"
          ? vi.fn().mockRejectedValue(new Error("failure"))
          : vi.fn().mockResolvedValue({ status: "submission_changed", studentId: "ada" });
      Object.assign(window.graiderUI, { markGradingStudentComplete: undo });
      render(<GradingWorkspacePage request={REQUEST} />);
      fireEvent.click(await screen.findByRole("button", { name: "Undo zero and complete" }));
      await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
      expect(screen.getByText("0 / 100", { selector: ".grading-score-total" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Graded 1" })).toBeInTheDocument();
      if (failure === "submission_changed")
        expect(screen.getByRole("button", { name: "Undo zero and complete" })).toBeDisabled();
    }
  );

  it("blocks duplicate undo while pending and removes publish eligibility even if the saved undo cannot refresh", async () => {
    const pending = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "in_progress";
    }>();
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce({
        ...snapshot("ada", "complete"),
        grade: {
          ...snapshot("ada").grade,
          totalScore: 0,
          finalScoreOverride: 0
        }
      })
      .mockRejectedValue(new Error("Snapshot unavailable"));
    setApis(
      vi
        .fn()
        .mockResolvedValue(
          workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }])
        ),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot
    );
    const undo = vi.fn().mockReturnValue(pending.promise);
    Object.assign(window.graiderUI, { markGradingStudentComplete: undo });
    render(<GradingWorkspacePage request={REQUEST} />);
    const action = await screen.findByRole("button", { name: "Undo zero and complete" });
    fireEvent.click(action);
    expect(action).toBeDisabled();
    fireEvent.click(action);
    await act(async () =>
      pending.resolve({ status: "success", studentId: "ada", gradingStatus: "in_progress" })
    );
    expect(undo).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("alert")).toHaveTextContent("Zero override removed");
    expect(
      screen.queryByText("0 / 100", { selector: ".grading-score-total" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Graded 0" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish Report" })).not.toBeInTheDocument();
  });

  it("confirms the bottom-pane zero action, preserves work, and shares its score across Graded and Publish", async () => {
    let zeroed = false;
    const markComplete = vi.fn().mockImplementation(() => {
      zeroed = true;
      return Promise.resolve({ status: "success", studentId: "ada", gradingStatus: "complete" });
    });
    const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve({
        ...snapshot(studentId, zeroed ? "complete" : "in_progress"),
        appliedComments: [{ id: "keep", text: "Preserved note", deduction: 2 }],
        grade: {
          ...snapshot(studentId).grade,
          totalScore: zeroed ? 0 : 98,
          ...(zeroed ? { finalScoreOverride: 0 } : {})
        }
      })
    );
    setApis(
      vi
        .fn()
        .mockResolvedValue(
          workspace([{ studentId: "ada", section: "001", gradingStatus: "in_progress" }])
        ),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      markComplete
    );
    const publish = vi.fn();
    Object.assign(window.graiderUI, { bulkPublishGradingStudentReports: publish });
    render(<GradingWorkspacePage request={REQUEST} />);
    const action = await screen.findByRole("button", { name: "Set score to 0 and complete" });
    expect(action.closest("aside")?.lastElementChild).toHaveClass("grading-zero-score-action");
    fireEvent.click(action);
    expect(screen.getByRole("dialog")).toHaveTextContent("Set ada score to 0 and mark complete?");
    expect(markComplete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(markComplete).not.toHaveBeenCalled();
    fireEvent.click(action);
    fireEvent.click(screen.getByRole("button", { name: "Confirm set score to 0 and complete" }));
    await waitFor(() =>
      expect(markComplete).toHaveBeenCalledWith({
        ...REQUEST,
        studentId: "ada",
        setScoreToZero: true
      })
    );
    expect(
      await screen.findByText("0 / 100", { selector: ".grading-score-total" })
    ).toBeInTheDocument();
    expect(screen.getByText("Preserved note")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Graded 1" }));
    const graded = await screen.findByRole("region", { name: "Completed grades" });
    expect(within(graded).getByRole("table")).toHaveTextContent("adaSection 0010 / 100");
    expect(within(graded).queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish 1 report" }));
    expect(
      await screen.findByRole("table", { name: "Students ready to publish" })
    ).toHaveTextContent("adaSection 0010 / 100");
    expect(publish).not.toHaveBeenCalled();
    expect(markComplete).toHaveBeenCalledTimes(1);
  });

  it("sorts without switching student or clearing an unsaved comment", async () => {
    const loadSource = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve(source(studentId))
    );
    setApis(
      vi.fn().mockResolvedValue(
        workspace([
          { studentId: "ada", section: "10", gradingStatus: "not_started" },
          { studentId: "grace", section: "2", gradingStatus: "not_started" }
        ])
      ),
      loadSource
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    const viewer = screen.getByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    const editor = screen.getByRole("textbox", { name: "Comment" });
    fireEvent.change(editor, { target: { value: "Unsaved work" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Sort by", hidden: true }), {
      target: { value: "section" }
    });
    expect(editor).toHaveValue("Unsaved work");
    expect(screen.getByTestId("mock-monaco")).toBe(viewer);
    expect(viewer).toHaveTextContent("ada:");
    expect(loadSource).toHaveBeenCalledTimes(1);
  });
});

it("uses sorted visible order for next/previous while preserving the selected row", async () => {
  const loadSource = vi.fn(({ studentId }: { studentId: string }) =>
    Promise.resolve(source(studentId))
  );
  setApis(
    vi.fn().mockResolvedValue(
      workspace([
        { studentId: "ada", section: "10", gradingStatus: "not_started" },
        { studentId: "grace", section: "2", gradingStatus: "not_started" },
        { studentId: "henry", section: "3", gradingStatus: "not_started" }
      ])
    ),
    loadSource
  );
  render(<GradingWorkspacePage request={REQUEST} />);
  await screen.findByTestId("mock-monaco");
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
    target: { value: "section" }
  });
  expect(
    [...document.querySelectorAll(".grading-workspace__student-row")].map(
      (row) => row.textContent?.split(" ·")[0]
    )
  ).toEqual(["grace", "henry", "ada"]);
  expect(document.querySelector(".grading-workspace__student-row.selected")).toHaveTextContent(
    "ada"
  );
  expect(loadSource).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Sort descending" }));
  expect(
    [...document.querySelectorAll(".grading-workspace__student-row")].map(
      (row) => row.textContent?.split(" ·")[0]
    )
  ).toEqual(["ada", "henry", "grace"]);
  expect(document.querySelector(".grading-workspace__student-row.selected")).toHaveTextContent(
    "ada"
  );
  fireEvent.click(screen.getByRole("button", { name: "Sort ascending" }));
  fireEvent.click(screen.getByRole("button", { name: "Previous" }));
  await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("henry:"));
  fireEvent.click(screen.getByRole("button", { name: "Next ungraded" }));
  await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:"));
  rememberStudentSort({ key: "default", direction: "ascending" });
});

it("applies first and last name sorts immediately and keeps selection", async () => {
  const students = [
    {
      studentId: "z-last",
      section: "1",
      firstName: "Ada",
      lastName: "Zulu",
      gradingStatus: "not_started"
    },
    {
      studentId: "a-first",
      section: "1",
      firstName: "Grace",
      lastName: "Able",
      gradingStatus: "not_started"
    },
    {
      studentId: "m-middle",
      section: "1",
      firstName: "Grace",
      lastName: "Mason",
      gradingStatus: "not_started"
    }
  ];
  const loadSource = vi.fn(({ studentId }: { studentId: string }) =>
    Promise.resolve(source(studentId))
  );
  setApis(vi.fn().mockResolvedValue(workspace(students)), loadSource);
  render(<GradingWorkspacePage request={REQUEST} />);
  await screen.findByTestId("mock-monaco");
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
    target: { value: "firstName" }
  });
  expect(
    [...document.querySelectorAll(".grading-workspace__student-row")].map(
      (row) => row.textContent?.split(" ·")[0]
    )
  ).toEqual(["z-last", "a-first", "m-middle"]);
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
    target: { value: "lastName" }
  });
  expect(
    [...document.querySelectorAll(".grading-workspace__student-row")].map(
      (row) => row.textContent?.split(" ·")[0]
    )
  ).toEqual(["a-first", "m-middle", "z-last"]);
  expect(document.querySelector(".grading-workspace__student-row.selected")).toHaveTextContent(
    "z-last"
  );
  fireEvent.keyDown(window, { key: "j" });
  await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("a-first:"));
  fireEvent.keyDown(window, { key: "k" });
  await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("z-last:"));
  expect(loadSource).toHaveBeenCalledTimes(3);
  rememberStudentSort({ key: "default", direction: "ascending" });
});

it.each(["courseFolderId", "courseFolderPath", "termCode", "assignmentSlug"] as const)(
  "scopes completed-grade summary caches to %s when the student id is reused",
  async (field) => {
    const originalScore = 95;
    const nextScore = 85;
    const rubricPoints = 100;
    const changedRequest = { ...REQUEST, [field]: `${REQUEST[field]}-other` };
    const loadSnapshot = vi.fn((request: typeof REQUEST & { studentId: string }) =>
      Promise.resolve({
        ...snapshot(request.studentId, "complete"),
        grade: {
          ...snapshot(request.studentId).grade,
          totalScore: request[field] === REQUEST[field] ? originalScore : nextScore,
          categories: [
            {
              id: "quality",
              name: "Quality",
              pointsPossible: rubricPoints,
              score: request[field] === REQUEST[field] ? originalScore : nextScore,
              categorizedCommentAdjustmentTotal: 0,
              manualAdjustmentTotal: 0
            }
          ]
        }
      })
    );
    setApis(
      vi
        .fn()
        .mockResolvedValue(
          workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }])
        ),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot
    );
    const rendered = render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Graded 1" }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Completed grades" })).toHaveTextContent(
        `${originalScore} / 100`
      )
    );
    rendered.rerender(<GradingWorkspacePage request={changedRequest} />);
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Completed grades" })).toHaveTextContent(
        `${nextScore} / 100`
      )
    );
    expect(screen.getByRole("region", { name: "Completed grades" })).not.toHaveTextContent(
      `${originalScore} / 100`
    );
  }
);

it("invalidates cached completed scores after pulling a newer submission", async () => {
  const originalScore = 95;
  const nextScore = 85;
  let updated = false;
  const loadSnapshot = vi.fn(() =>
    Promise.resolve({
      ...snapshot("ada", "complete"),
      grade: {
        ...snapshot("ada").grade,
        finalScoreOverride: updated ? nextScore : originalScore,
        totalScore: updated ? nextScore : originalScore
      }
    })
  );
  setApis(
    vi
      .fn()
      .mockResolvedValue(
        workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }])
      ),
    vi.fn().mockResolvedValue(source("ada")),
    undefined,
    undefined,
    loadSnapshot
  );
  Object.assign(window.graiderUI, {
    pullLatestGradingStudentChanges: vi.fn(async () => {
      updated = true;
      return { status: "success" };
    })
  });
  render(<GradingWorkspacePage request={REQUEST} />);
  fireEvent.click(await screen.findByRole("button", { name: "Graded 1" }));
  await waitFor(() =>
    expect(screen.getByRole("region", { name: "Completed grades" })).toHaveTextContent(
      `${originalScore} / 100`
    )
  );
  fireEvent.click(screen.getByRole("button", { name: "Pull latest changes" }));
  await waitFor(() =>
    expect(screen.getByRole("region", { name: "Completed grades" })).toHaveTextContent(
      `${nextScore} / 100`
    )
  );
  expect(screen.getByRole("region", { name: "Completed grades" })).not.toHaveTextContent(
    `${originalScore} / 100`
  );
});

it.each(["save", "reload", "save_failure", "reload_failure"] as const)(
  "does not apply an old assignment's saved-feedback reload to a newer assignment with the same student (%s)",
  async (pendingStage) => {
    const originalScore = 95;
    const nextScore = 85;
    const makeSnapshot = (request: typeof REQUEST) => ({
      ...snapshot("ada", "complete"),
      appliedComments: [
        {
          id: "feedback",
          text:
            request.assignmentSlug === REQUEST.assignmentSlug
              ? "Original assignment feedback"
              : "New assignment feedback",
          deduction: 1
        }
      ],
      grade: {
        ...snapshot("ada").grade,
        finalScoreOverride:
          request.assignmentSlug === REQUEST.assignmentSlug ? originalScore : nextScore,
        totalScore: request.assignmentSlug === REQUEST.assignmentSlug ? originalScore : nextScore
      }
    });
    const mutation = deferred<
      | {
          status: "success";
          studentId: string;
          gradingStatus: "complete";
          appliedComments: readonly unknown[];
        }
      | { status: "submission_changed" }
    >();
    const saved = {
      status: "success" as const,
      studentId: "ada",
      gradingStatus: "complete" as const,
      appliedComments: []
    };
    const reloading = pendingStage === "reload" || pendingStage === "reload_failure";
    const oldReload = deferred<
      ReturnType<typeof makeSnapshot> | { status: "submission_changed" }
    >();
    let savedOriginal = false;
    const edit = vi.fn().mockReturnValue(mutation.promise);
    const loadSnapshot = vi.fn((request: typeof REQUEST) =>
      reloading && savedOriginal && request.assignmentSlug === REQUEST.assignmentSlug
        ? oldReload.promise
        : Promise.resolve(makeSnapshot(request))
    );
    setApis(
      vi
        .fn()
        .mockResolvedValue(
          workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }])
        ),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      loadSnapshot,
      undefined,
      undefined,
      edit
    );
    const rendered = render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit comment: Original assignment feedback" })
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Saved old feedback" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
    await waitFor(() => expect(edit).toHaveBeenCalledOnce());
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ ...REQUEST, studentId: "ada" }));
    if (reloading) {
      savedOriginal = true;
      await act(async () => mutation.resolve(saved));
      await waitFor(() =>
        expect(loadSnapshot).toHaveBeenLastCalledWith({
          ...REQUEST,
          studentId: "ada",
          snapshotPurpose: "selected-student"
        })
      );
    }
    const nextRequest = { ...REQUEST, assignmentSlug: "lab2" };
    rendered.rerender(<GradingWorkspacePage request={nextRequest} />);
    await screen.findByRole("button", {
      name: "Edit comment: New assignment feedback",
      hidden: true
    });
    expect(loadSnapshot).toHaveBeenLastCalledWith({
      ...nextRequest,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    await act(async () => {
      if (reloading)
        oldReload.resolve(
          pendingStage === "reload_failure"
            ? { status: "submission_changed" }
            : makeSnapshot(REQUEST)
        );
      else
        mutation.resolve(
          pendingStage === "save_failure" ? { status: "submission_changed" } : saved
        );
    });
    expect(loadSnapshot).toHaveBeenLastCalledWith({
      ...nextRequest,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    expect(
      screen.getByRole("button", { name: "Edit comment: New assignment feedback", hidden: true })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit comment: Original assignment feedback" })
    ).not.toBeInTheDocument();
    expect(screen.getByText(`${nextScore} / 100`)).toBeInTheDocument();
    expect(
      screen.queryAllByText(/Existing grading state belongs to a different local submission/)
    ).toHaveLength(0);
  }
);

it.each(["success", "failure"] as const)(
  "invalidates the shared completed score after saved feedback even when reload is %s",
  async (reload) => {
    let deduction = 5;
    const currentSnapshot = () => ({
      ...snapshot("ada", "complete"),
      appliedComments: [
        { id: "comment", text: "Existing feedback", deduction, rubricCategoryId: "quality" }
      ],
      grade: {
        ...snapshot("ada").grade,
        totalScore: 100 - deduction,
        categories: [
          {
            id: "quality",
            name: "Quality",
            score: 100 - deduction,
            pointsPossible: 100,
            categorizedCommentAdjustmentTotal: -deduction,
            manualAdjustmentTotal: 0
          }
        ]
      }
    });
    const edit = vi.fn().mockImplementation(() => {
      deduction = 15;
      return Promise.resolve({
        status: "success",
        studentId: "ada",
        gradingStatus: "complete",
        appliedComments: currentSnapshot().appliedComments
      });
    });
    setApis(
      vi.fn().mockResolvedValue({
        ...workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }]),
        rubric: [{ id: "quality", name: "Quality", points: 100 }]
      }),
      vi.fn().mockResolvedValue(source("ada")),
      undefined,
      undefined,
      vi
        .fn()
        .mockImplementation(() =>
          deduction === 15 && reload === "failure"
            ? Promise.reject(new Error("Local snapshot unavailable"))
            : Promise.resolve(currentSnapshot())
        ),
      undefined,
      undefined,
      edit
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Graded 1" }));
    const summary = await screen.findByRole("region", { name: "Completed grades" });
    await waitFor(() => expect(summary).toHaveTextContent("95 / 100"));
    fireEvent.click(await screen.findByRole("button", { name: "Edit comment: Existing feedback" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Deduction" }), {
      target: { value: "15" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));
    if (reload === "success") {
      await waitFor(() => expect(summary).toHaveTextContent("85 / 100"));
    } else {
      await screen.findAllByText(
        "The grading change was saved, but current grading details could not be reloaded safely."
      );
    }
    expect(summary).not.toHaveTextContent("95 / 100");
    fireEvent.click(screen.getByRole("button", { name: "Publish 1 report" }));
    expect(
      await screen.findByRole("table", { name: "Students ready to publish" })
    ).toHaveTextContent(reload === "success" ? "85 / 100" : "Score unavailable");
  }
);

it("reorders actual rows for four-column rosters with missing names instead of retaining roster indexes", async () => {
  const students = [
    { studentId: "zulu", section: "2", gradingStatus: "not_started" },
    { studentId: "bravo", section: "1", gradingStatus: "not_started" },
    { studentId: "alpha", section: "2", gradingStatus: "not_started" },
    { studentId: "charlie", section: "1", gradingStatus: "not_started" }
  ];
  const original = structuredClone(students);
  const loadSource = vi.fn(({ studentId }: { studentId: string }) =>
    Promise.resolve(source(studentId))
  );
  setApis(vi.fn().mockResolvedValue(workspace(students)), loadSource);
  render(<GradingWorkspacePage request={REQUEST} />);
  await screen.findByTestId("mock-monaco");
  const rows = () => [...document.querySelectorAll(".grading-workspace__student-row")];
  const ids = () => rows().map((row) => row.textContent?.split(" ·")[0]);
  expect(ids()).toEqual(["zulu", "bravo", "alpha", "charlie"]);
  const viewer = screen.getByTestId("mock-monaco");
  for (const key of ["lastName", "firstName", "section"]) {
    fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: key } });
    expect(ids()).toEqual(
      key === "section"
        ? ["bravo", "charlie", "alpha", "zulu"]
        : ["alpha", "bravo", "charlie", "zulu"]
    );
    expect(rows().findIndex((row) => row.classList.contains("selected"))).toBe(3);
    expect(screen.getByTestId("mock-monaco")).toBe(viewer);
  }
  fireEvent.click(screen.getByRole("button", { name: "Sort descending" }));
  expect(ids()).toEqual(["zulu", "alpha", "charlie", "bravo"]);
  expect(rows().findIndex((row) => row.classList.contains("selected"))).toBe(0);
  expect(loadSource).toHaveBeenCalledTimes(1);
  expect(students).toEqual(original);
});

it.each(["to_grade", "graded"] as const)(
  "renders all sort orders and navigates that order in the %s bucket across snapshot refreshes",
  async (bucket) => {
    const status = bucket === "graded" ? "complete" : "in_progress";
    const students = [
      {
        studentId: "zulu",
        firstName: "Cora",
        lastName: "Baker",
        section: "2",
        gradingStatus: status
      },
      {
        studentId: "bravo",
        firstName: "Ada",
        lastName: "Dover",
        section: "2",
        gradingStatus: status
      },
      {
        studentId: "alpha",
        firstName: "Dora",
        lastName: "Able",
        section: "1",
        gradingStatus: status
      },
      {
        studentId: "charlie",
        firstName: "Bea",
        lastName: "Cole",
        section: "1",
        gradingStatus: status
      },
      {
        studentId: "excluded",
        firstName: "Aaron",
        lastName: "Aaron",
        section: "0",
        gradingStatus: "published"
      }
    ];
    const original = structuredClone(students);
    students.forEach(Object.freeze);
    Object.freeze(students);
    const loadSource = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve(source(studentId))
    );
    const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve(snapshot(studentId, studentId === "excluded" ? "published" : status))
    );
    setApis(
      vi.fn().mockResolvedValue(workspace(students)),
      loadSource,
      undefined,
      undefined,
      loadSnapshot
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    if (bucket === "graded") fireEvent.click(screen.getByRole("button", { name: "Graded 4" }));
    const rows = () => [...document.querySelectorAll(".grading-workspace__student-row")];
    const ids = () => rows().map((row) => row.textContent?.split(" ·")[0]);
    expect(ids()).toEqual(["zulu", "bravo", "alpha", "charlie"]);
    const viewer = screen.getByTestId("mock-monaco");
    const orders = [
      ["lastName", ["alpha", "zulu", "charlie", "bravo"]],
      ["firstName", ["bravo", "charlie", "zulu", "alpha"]],
      ["section", ["alpha", "charlie", "zulu", "bravo"]]
    ] as const;
    for (const [key, expected] of orders) {
      fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
        target: { value: key }
      });
      expect(ids()).toEqual(expected);
      expect(rows().findIndex((row) => row.classList.contains("selected"))).toBe(
        expected.indexOf("zulu")
      );
      expect(screen.getByTestId("mock-monaco")).toBe(viewer);
      if (bucket === "graded")
        expect(
          within(screen.getByRole("table", { name: "Completed grades" }))
            .getAllByRole("rowheader")
            .map((row) => row.textContent)
        ).toEqual(expected);
    }
    fireEvent.click(screen.getByRole("button", { name: "Sort descending" }));
    expect(ids()).toEqual(["bravo", "zulu", "charlie", "alpha"]);
    expect(loadSource).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("charlie:"));
    fireEvent.keyDown(window, { key: "k" });
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("zulu:"));
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("bravo:"));
    fireEvent.click(
      screen.getByRole("button", { name: bucket === "to_grade" ? "Next ungraded" : "Next" })
    );
    await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("zulu:"));
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("section");
    expect(ids()).toEqual(["bravo", "zulu", "charlie", "alpha"]);
    // Saving feedback refreshes the active snapshot and status projection.
    const previousLoads = loadSnapshot.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Refresh while sorted" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply comment" }));
    await waitFor(() => expect(loadSnapshot.mock.calls.length).toBeGreaterThan(previousLoads));
    await screen.findByRole("combobox", { name: "Sort by" });
    expect(ids()).toEqual(["bravo", "zulu", "charlie", "alpha"]);
    expect(screen.getByRole("button", { name: "Sort ascending" })).toBeEnabled();
    expect(document.querySelector(".grading-workspace__student-row.selected")).toHaveTextContent(
      "zulu"
    );
    expect(students).toEqual(original);
  }
);

it.each(["assignment-loaded", "assignment-loading", "student-reselected"] as const)(
  "ignores a delayed import refresh after the workspace selection changes (%s)",
  async (transition) => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn();
    const oldSnapshot = {
      ...snapshot("ada", "in_progress"),
      appliedComments: [
        { id: "old-import", title: "A imported comment", text: "A feedback", deduction: 2 }
      ],
      grade: { ...snapshot("ada").grade, totalScore: 98 }
    };
    const currentSnapshot = {
      ...snapshot("ada", "complete"),
      appliedComments: [
        { id: "current-comment", title: "Current comment", text: "Current feedback", deduction: 7 }
      ],
      grade: { ...snapshot("ada").grade, totalScore: 93, finalScoreOverride: 93 }
    };
    const importRefresh = deferred<typeof oldSnapshot>();
    const selectedSnapshot = deferred<typeof currentSnapshot>();
    const summarySnapshot = deferred<typeof currentSnapshot>();
    let adaSnapshotRequests = 0;
    const loadSnapshot = vi.fn(
      ({ studentId, snapshotPurpose }: { studentId: string; snapshotPurpose: string }) => {
        if (snapshotPurpose === "import-refresh") return importRefresh.promise;
        if (snapshotPurpose === "background-summary") return summarySnapshot.promise;
        if (studentId !== "ada") return Promise.resolve(snapshot(studentId));
        adaSnapshotRequests += 1;
        return adaSnapshotRequests === 1
          ? Promise.resolve(snapshot("ada"))
          : selectedSnapshot.promise;
      }
    );
    setApis(
      vi.fn().mockImplementation(({ assignmentSlug }: GradingWorkspacePrepareRequest) =>
        Promise.resolve({
          ...workspace([
            { studentId: "ada", section: "001", gradingStatus: "not_started" },
            { studentId: "grace", section: "002", gradingStatus: "not_started" }
          ]),
          assignment: { title: assignmentSlug, termCode: REQUEST.termCode, slug: assignmentSlug }
        })
      ),
      vi
        .fn()
        .mockImplementation(({ studentId }: { studentId: string }) =>
          Promise.resolve(source(studentId))
        ),
      undefined,
      undefined,
      loadSnapshot
    );
    Object.assign(window.graiderUI, {
      chooseReviewImport: vi.fn().mockResolvedValue({
        planId: "plan",
        version: 1,
        students: [{ studentId: "ada", githubUsername: "ada-gh", section: "001" }],
        plan: {
          schemaVersion: 1,
          diagnostics: [],
          summary: {
            totalFiles: 1,
            ready: 1,
            warning: 0,
            duplicate: 0,
            invalid: 0,
            unmatched: 0,
            eligibleFindings: 1
          },
          reviews: [
            {
              filename: "ada.json",
              status: "ready",
              matchedStudent: { studentId: "ada", githubUsername: "ada-gh" },
              diagnostics: [],
              findingCounts: { duplicate: 0 },
              findings: [
                {
                  key: "finding",
                  finding: {
                    id: "external-id",
                    title: "A imported comment",
                    text: "A feedback",
                    deduction: 2
                  },
                  status: "ready",
                  eligibleToApply: true,
                  requiresApproval: false,
                  rubric: { status: "general" },
                  anchor: { status: "general" },
                  diagnostics: []
                }
              ]
            }
          ]
        }
      }),
      applyReviewImport: vi.fn().mockResolvedValue({
        applied: 1,
        duplicatesSkipped: 0,
        failed: 0,
        studentsAffected: 1,
        outcomes: [
          { studentId: "ada", findingKey: "finding", status: "applied", message: "Applied" }
        ]
      }),
      closeReviewImport: vi.fn().mockResolvedValue(undefined)
    });
    const { rerender } = render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    fireEvent.click(screen.getByRole("button", { name: "Import Reviews..." }));
    const dialog = await screen.findByRole("dialog", { name: "Review Import Preview" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply Reviews" }));
    await waitFor(() =>
      expect(loadSnapshot).toHaveBeenCalledWith({
        ...REQUEST,
        studentId: "ada",
        snapshotPurpose: "import-refresh"
      })
    );
    const nextRequest =
      transition === "student-reselected" ? REQUEST : { ...REQUEST, assignmentSlug: "lab2" };
    if (transition === "student-reselected") {
      await showAllStudents();
      fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
      await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
      fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));
    } else {
      rerender(<GradingWorkspacePage request={nextRequest} />);
    }
    await waitFor(() => expect(adaSnapshotRequests).toBe(2));
    expect(loadSnapshot).toHaveBeenLastCalledWith({
      ...nextRequest,
      studentId: "ada",
      snapshotPurpose: "selected-student"
    });
    if (transition !== "assignment-loading") {
      await act(async () => selectedSnapshot.resolve(currentSnapshot));
      expect(screen.getByText("Current comment")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Graded 1" }));
      await waitFor(() =>
        expect(loadSnapshot).toHaveBeenCalledWith({
          ...nextRequest,
          studentId: "ada",
          snapshotPurpose: "background-summary"
        })
      );
    }
    await act(async () => importRefresh.resolve(oldSnapshot));
    expect(
      screen.queryByRole("button", { name: "Edit comment: A feedback" })
    ).not.toBeInTheDocument();
    if (transition === "assignment-loading") {
      // A stale refresh must not advance the generation and reject this newer request.
      await act(async () => selectedSnapshot.resolve(currentSnapshot));
      fireEvent.click(await screen.findByRole("button", { name: "Graded 1" }));
      await waitFor(() =>
        expect(loadSnapshot).toHaveBeenCalledWith({
          ...nextRequest,
          studentId: "ada",
          snapshotPurpose: "background-summary"
        })
      );
    }
    await act(async () => summarySnapshot.resolve(currentSnapshot));
    expect(screen.getByText("Current comment")).toBeInTheDocument();
    expect(
      screen.getByText("Complete", { selector: ".grading-student-snapshot strong" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Graded 1" })).toBeInTheDocument();
    expect(screen.getAllByText("93 / 100")).toHaveLength(2);
    expect(screen.queryByText("98 / 100")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit comment: Current feedback" })).toBeEnabled();
  }
);

it.each([
  [false, false],
  [true, false],
  [false, true]
] as const)(
  "imports reviews at assignment level and refreshes comments/scores without resetting source or completing students (deferred modal=%s, reload failure=%s)",
  async (deferModal, reloadFailure) => {
    let pendingDialog: HTMLDialogElement | undefined;
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      if (deferModal) {
        pendingDialog = this;
      } else {
        this.setAttribute("open", "");
      }
    });
    HTMLDialogElement.prototype.close = vi.fn();
    const imported = {
      id: "normal-internal-id",
      title: "Imported title",
      text: "Imported **body**",
      deduction: 2,
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    };
    const loadSource = vi.fn().mockResolvedValue(source("ada"));
    const initialScore = 100;
    const initialSnapshot = {
      ...snapshot("ada", reloadFailure ? "complete" : "not_started"),
      grade: { ...snapshot("ada").grade, finalScoreOverride: initialScore }
    };
    const importedSnapshot = {
      ...snapshot("ada"),
      appliedComments: [imported],
      grade: {
        ...snapshot("ada").grade,
        categories: [
          {
            id: "quality",
            name: "Quality",
            pointsPossible: 100,
            score: 100,
            categorizedCommentAdjustmentTotal: 0,
            manualAdjustmentTotal: 0
          }
        ],
        totalScore: 98,
        uncategorizedCommentAdjustmentTotal: -2
      }
    };
    const loadSnapshot = vi.fn(({ snapshotPurpose }: { snapshotPurpose: string }) =>
      snapshotPurpose === "import-refresh"
        ? reloadFailure
          ? Promise.reject(new Error("Local reload failed"))
          : Promise.resolve(importedSnapshot)
        : Promise.resolve(initialSnapshot)
    );
    setApis(
      vi
        .fn()
        .mockResolvedValue(
          reloadFailure
            ? workspace([{ studentId: "ada", section: "001", gradingStatus: "complete" }])
            : workspace()
        ),
      loadSource,
      undefined,
      undefined,
      loadSnapshot
    );
    Object.assign(window.graiderUI, {
      chooseReviewImport: vi.fn().mockResolvedValue({
        planId: "plan",
        version: 1,
        students: [{ studentId: "ada", githubUsername: "ada-gh", section: "001" }],
        plan: {
          schemaVersion: 1,
          diagnostics: [],
          summary: {
            totalFiles: 1,
            ready: 1,
            warning: 0,
            duplicate: 0,
            invalid: 0,
            unmatched: 0,
            eligibleFindings: 1
          },
          reviews: [
            {
              filename: "ada.json",
              status: "ready",
              matchedStudent: { studentId: "ada", githubUsername: "ada-gh" },
              diagnostics: [],
              findingCounts: { duplicate: 0 },
              findings: [
                {
                  key: "stable-pair",
                  finding: {
                    id: "external-id",
                    title: "Imported title",
                    text: imported.text,
                    deduction: 2
                  },
                  status: "ready",
                  eligibleToApply: true,
                  requiresApproval: false,
                  rubric: { status: "general" },
                  anchor: { status: "general" },
                  diagnostics: []
                }
              ]
            }
          ]
        }
      }),
      applyReviewImport: vi.fn().mockResolvedValue({
        applied: 1,
        duplicatesSkipped: 0,
        failed: 0,
        studentsAffected: 1,
        outcomes: [
          { studentId: "ada", findingKey: "stable-pair", status: "applied", message: "Applied" }
        ]
      }),
      closeReviewImport: vi.fn().mockResolvedValue(undefined)
    });
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findByTestId("mock-monaco");
    if (reloadFailure) {
      fireEvent.click(screen.getByRole("button", { name: "Graded 1" }));
      await waitFor(() =>
        expect(screen.getByRole("region", { name: "Completed grades" })).toHaveTextContent(
          `${initialScore} / 100`
        )
      );
    }
    fireEvent.click(screen.getByRole("button", { name: "Select ada line" }));
    fireEvent.click(screen.getByRole("button", { name: "Import Reviews..." }));
    const applyReviews = async () => {
      // Preview markup can commit before showModal makes its controls accessible.
      const dialog = await screen.findByRole("dialog", { name: "Review Import Preview" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply Reviews" }));
    };
    if (deferModal) {
      await waitFor(() => expect(pendingDialog).toBeDefined());
      expect(screen.getByText("Review Import Preview")).toBeInTheDocument();
      expect(screen.queryByRole("dialog", { name: "Review Import Preview" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Apply Reviews" })).toBeNull();
    }
    const applying = applyReviews();
    if (deferModal) {
      await screen.findByText("Review Import Preview");
      expect(window.graiderUI.applyReviewImport).not.toHaveBeenCalled();
      act(() => {
        pendingDialog!.setAttribute("open", "");
      });
    }
    await applying;
    await screen.findByText("Review import results");
    if (reloadFailure) {
      await screen.findByText(
        "Reviews were saved, but grading details could not be refreshed. Reopen the grading workspace to see them."
      );
      expect(
        screen.getByRole("region", { name: "Completed grades", hidden: true })
      ).not.toHaveTextContent(`${initialScore} / 100`);
      expect(
        screen.getByRole("region", { name: "Completed grades", hidden: true })
      ).toHaveTextContent("Score unavailable");
    }
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    if (!reloadFailure) {
      expect(await screen.findByText("Imported title")).toBeInTheDocument();
      expect(loadSnapshot).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ snapshotPurpose: "selected-student" })
      );
      expect(loadSnapshot).toHaveBeenLastCalledWith(
        expect.objectContaining({ studentId: "ada", snapshotPurpose: "import-refresh" })
      );
      expect(screen.getByText("98 / 100")).toBeInTheDocument();
      expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:class ada {}");
      expect(loadSource).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Selected source: src\/Main.java: 1/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Mark Complete" })).toBeEnabled();
      fireEvent.click(
        screen.getByRole("button", { name: "Show comment location: Imported title" })
      );
      expect(screen.getByTestId("mock-navigation")).toHaveTextContent('"startLine":1');
      expect(screen.getByRole("button", { name: "Edit comment: Imported **body**" })).toBeEnabled();
    }
  }
);

describe("completion navigation", () => {
  it.each([false, true])("advances after persisted completion (zero=%s)", async (zero) => {
    if (zero) rememberStudentSort({ key: "section", direction: "descending" });
    const completion = deferred<{
      status: "success";
      studentId: string;
      gradingStatus: "complete";
    }>();
    setApis(
      vi.fn().mockResolvedValue(
        workspace([
          { studentId: "ada", section: "001", gradingStatus: "not_started" },
          { studentId: "grace", section: "002", gradingStatus: "in_progress" },
          { studentId: "zed", section: "003", gradingStatus: "not_started" },
          { studentId: "bea", section: "004", gradingStatus: "complete" },
          { studentId: "cy", section: "005", gradingStatus: "published" }
        ])
      ),
      vi.fn().mockImplementation(({ studentId }) => Promise.resolve(source(studentId)))
    );
    Object.assign(window.graiderUI, {
      markGradingStudentComplete: vi.fn().mockReturnValue(completion.promise)
    });
    render(<GradingWorkspacePage request={REQUEST} />);
    if (zero) {
      await showAllStudents();
      fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));
      await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:"));
      fireEvent.click(await screen.findByRole("button", { name: "Set score to 0 and complete" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm set score to 0 and complete" }));
    } else {
      fireEvent.click(await screen.findByRole("button", { name: "Mark Complete" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm Mark Complete" }));
    }
    expect(await screen.findByTestId("mock-monaco")).toHaveTextContent("ada:");
    await act(async () =>
      completion.resolve({ status: "success", studentId: "ada", gradingStatus: "complete" })
    );
    await waitFor(() =>
      expect(screen.getByTestId("mock-monaco")).toHaveTextContent(zero ? "zed:" : "grace:")
    );
    expect(
      screen.getByRole("button", { name: zero ? /zed · Section 003/u : /grace · Section 002/u })
    ).toHaveFocus();
  });

  it.each([false, true])(
    "wraps to the first ungraded row or stays on the last student (last=%s)",
    async (last) => {
      setApis(
        vi.fn().mockResolvedValue(
          workspace([
            { studentId: "ada", section: "001", gradingStatus: last ? "complete" : "not_started" },
            { studentId: "grace", section: "002", gradingStatus: "in_progress" }
          ])
        ),
        vi.fn().mockImplementation(({ studentId }) => Promise.resolve(source(studentId)))
      );
      render(<GradingWorkspacePage request={REQUEST} />);
      await showAllStudents();
      fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
      await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
      fireEvent.click(screen.getByRole("button", { name: "Mark Complete" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm Mark Complete" }));
      const filter = screen.getByRole("button", { name: "All 2" });
      filter.focus();
      if (last) {
        await screen.findByText("Grading is finished. No students remain to grade.");
        expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:");
        expect(filter).toHaveFocus();
      } else {
        await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:"));
        expect(screen.getByRole("button", { name: /ada · Section 001/u })).toHaveFocus();
      }
    }
  );

  it("does not move selection or focus after cancelling completion", async () => {
    setApis(
      vi.fn().mockResolvedValue(workspace()),
      vi.fn().mockImplementation(({ studentId }) => Promise.resolve(source(studentId)))
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Complete" }));
    const row = screen.getByRole("button", { name: /ada · Section 001/u });
    row.focus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel marking complete" }));
    expect(window.graiderUI.markGradingStudentComplete).not.toHaveBeenCalled();
    expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:");
    expect(row).toHaveFocus();
  });
});

it("benchmarks latency-injected student switching", async () => {
  const latency = { snapshot: 180, source: 240, view: 160 };
  const delayed = <T,>(value: T, ms: number): Promise<T> =>
    new Promise((resolve) => setTimeout(() => resolve(value), ms));
  const loadSource = vi.fn(({ studentId }: { studentId: string }) =>
    delayed(source(studentId), latency.source)
  );
  const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
    delayed(snapshot(studentId), latency.snapshot)
  );
  const loadView = vi.fn(({ studentId }: { studentId: string }) =>
    delayed({ status: "success", studentId, viewState: null }, latency.view)
  );
  const repair = vi.fn().mockResolvedValue({ status: "grading_not_eligible" });
  setApis(vi.fn().mockResolvedValue(workspace()), loadSource, loadView, undefined, loadSnapshot);
  Object.assign(window.graiderUI, { repairGradingStudentWorkflow: repair });
  render(<GradingWorkspacePage request={REQUEST} />);
  await screen.findByTestId("mock-monaco");
  await showAllStudents();
  loadSource.mockClear();
  loadSnapshot.mockClear();
  loadView.mockClear();
  repair.mockClear();
  const started = performance.now();
  fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
  const selectionMs = performance.now() - started;
  await waitFor(() =>
    expect(document.querySelector(".grading-student-snapshot")).toHaveTextContent("Not Started")
  );
  const snapshotMs = performance.now() - started;
  await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
  process.stdout.write(
    JSON.stringify({
      synthetic: true,
      latency,
      selectionMs,
      snapshotMs,
      sourceVisibleMs: performance.now() - started,
      requests: {
        snapshot: loadSnapshot.mock.calls.length,
        source: loadSource.mock.calls.length,
        view: loadView.mock.calls.length,
        repair: repair.mock.calls.length
      }
    })
  );
});

it.each(["failure", "submission_changed", "manual_navigation", "manual_navigation_back"])(
  "does not auto-advance on %s",
  async (scenario) => {
    const pending = deferred<unknown>();
    setApis(
      vi.fn().mockResolvedValue(
        workspace([
          { studentId: "ada", section: "001", gradingStatus: "not_started" },
          { studentId: "grace", section: "002", gradingStatus: "in_progress" }
        ])
      ),
      vi.fn().mockImplementation(({ studentId }) => Promise.resolve(source(studentId)))
    );
    Object.assign(window.graiderUI, {
      markGradingStudentComplete: vi.fn().mockReturnValue(pending.promise)
    });
    render(<GradingWorkspacePage request={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Complete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Mark Complete" }));
    await waitFor(() => expect(window.graiderUI.markGradingStudentComplete).toHaveBeenCalled());
    const manuallyNavigated = scenario.startsWith("manual_navigation");
    if (manuallyNavigated) {
      fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
      await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
    }
    if (scenario === "manual_navigation_back") {
      fireEvent.click(screen.getByRole("button", { name: /ada · Section 001/u }));
      await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("ada:"));
    }
    const filter = screen.getByRole("button", { name: "To grade 2" });
    filter.focus();
    await act(async () =>
      pending.resolve({
        status: manuallyNavigated ? "success" : scenario,
        studentId: "ada",
        gradingStatus: "complete"
      })
    );
    await waitFor(() =>
      expect(screen.getByTestId("mock-monaco")).toHaveTextContent(
        scenario === "manual_navigation" ? "grace:" : "ada:"
      )
    );
    expect(filter).toHaveFocus();
  }
);

it("preserves selection when discovery supplies the same workspace identity", async () => {
  const prepare = vi.fn().mockResolvedValue(workspace());
  const loadSource = vi
    .fn()
    .mockImplementation(({ studentId }) => Promise.resolve(source(studentId)));
  setApis(prepare, loadSource);
  const rendered = render(<GradingWorkspacePage request={REQUEST} />);
  await showAllStudents();
  fireEvent.click(screen.getByRole("button", { name: /grace · Section 002/u }));
  await waitFor(() => expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:"));
  rendered.rerender(<GradingWorkspacePage request={{ ...REQUEST }} />);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(loadSource).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId("mock-monaco")).toHaveTextContent("grace:");
});

describe("initial student selection", () => {
  it.each([
    {
      name: "skips complete and published students",
      students: [
        { studentId: "ada", section: "001", gradingStatus: "complete" },
        { studentId: "grace", section: "002", gradingStatus: "published" },
        { studentId: "lin", section: "003", gradingStatus: "in_progress" }
      ],
      expected: "lin"
    },
    {
      name: "uses the saved descending section sort among students needing grading",
      students: [
        { studentId: "ada", section: "001", gradingStatus: "not_started" },
        { studentId: "grace", section: "002", gradingStatus: "in_progress" }
      ],
      expected: "grace"
    },
    {
      name: "falls back to the first sorted student when all are graded",
      students: [
        { studentId: "ada", section: "001", gradingStatus: "complete" },
        { studentId: "grace", section: "002", gradingStatus: "published" }
      ],
      expected: "grace"
    }
  ])("$name and loads only that student's data", async ({ students, expected }) => {
    rememberStudentSort({ key: "section", direction: "descending" });
    const loadSource = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve(source(studentId))
    );
    const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
      Promise.resolve(snapshot(studentId))
    );
    setApis(
      vi.fn().mockResolvedValue(workspace(students)),
      loadSource,
      undefined,
      undefined,
      loadSnapshot
    );
    render(<GradingWorkspacePage request={REQUEST} />);
    await waitFor(() =>
      expect(screen.getByTestId("mock-monaco")).toHaveTextContent(`${expected}:`)
    );
    expect(loadSource).toHaveBeenCalledTimes(1);
    expect(loadSource).toHaveBeenCalledWith(expect.objectContaining({ studentId: expected }));
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    expect(loadSnapshot).toHaveBeenCalledWith(expect.objectContaining({ studentId: expected }));
  });

  it("handles an empty roster without loading student data", async () => {
    const prepare = vi.fn().mockResolvedValue(workspace([]));
    const loadSource = vi.fn();
    const loadSnapshot = vi.fn();
    setApis(prepare, loadSource, undefined, undefined, loadSnapshot);
    render(<GradingWorkspacePage request={REQUEST} />);
    await screen.findAllByText("No assigned students.");
    expect(loadSource).not.toHaveBeenCalled();
    expect(loadSnapshot).not.toHaveBeenCalled();
  });
});

it("labels foreground selection separately from background summary snapshots", async () => {
  const loadSnapshot = vi.fn(({ studentId }: { studentId: string }) =>
    Promise.resolve(snapshot(studentId, "complete"))
  );
  setApis(
    vi.fn().mockResolvedValue(
      workspace([
        { studentId: "ada", section: "001", gradingStatus: "complete" },
        { studentId: "grace", section: "002", gradingStatus: "complete" }
      ])
    ),
    vi.fn(({ studentId }: { studentId: string }) => Promise.resolve(source(studentId))),
    undefined,
    undefined,
    loadSnapshot
  );
  render(<GradingWorkspacePage request={REQUEST} />);
  await waitFor(() =>
    expect(loadSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ studentId: "ada", snapshotPurpose: "selected-student" })
    )
  );
  fireEvent.click(await screen.findByRole("button", { name: "Graded 2" }));
  await waitFor(() =>
    expect(loadSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ studentId: "grace", snapshotPurpose: "background-summary" })
    )
  );
  expect(loadSnapshot.mock.calls.map(([request]) => request)).not.toContainEqual(
    expect.objectContaining({ studentId: "grace", snapshotPurpose: "selected-student" })
  );
});
