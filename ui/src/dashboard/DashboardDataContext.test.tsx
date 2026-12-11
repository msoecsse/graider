import { MemoryRouter, Route, Routes } from "react-router-dom";
import { useResolvedAssignmentSelection, useResolvedCourseFolder } from "./useRouteResolution";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DashboardDataProvider, useDashboardData } from "./DashboardDataContext";
import type { GithubOAuthState } from "../../electron/githubOAuthTypes";
import type { CombinedDashboardResult, CourseFolderDashboardResult } from "../../electron/ipc";

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

it.each(["manual", "full"] as const)(
  "does not restore a removed course when its pending %s refresh finishes",
  async (source) => {
    const folder = {
      id: "removed-course",
      path: "course-path",
      displayAlias: null,
      lastOpenedAt: "",
      lastRefreshedAt: null,
      lastDashboardStatus: null
    };
    const result: CourseFolderDashboardResult = {
      courseFolderId: folder.id,
      courseFolderPath: folder.path,
      status: "success",
      error: null,
      refreshedAt: null,
      dashboard: {
        schemaVersion: 1,
        commandName: "dashboard",
        status: "success",
        exitCode: 0,
        summary: {},
        diagnostics: [],
        cards: [{ courseSlug: "removed-course", termSlug: "27s1", assignments: [] }]
      }
    };
    const pending = deferred<CourseFolderDashboardResult>();
    const refreshDashboard = vi
      .fn()
      .mockResolvedValueOnce({ status: "success", results: [result] })
      .mockImplementation(() => pending.promise.then((value) => ({ results: [value] })));
    Object.assign(window.graiderUI, {
      listCourseFolders: vi.fn().mockResolvedValue([folder]),
      loadDashboardDisplay: undefined,
      githubOAuth: undefined,
      refreshDashboard,
      refreshCourseFolder: vi.fn().mockReturnValue(pending.promise),
      removeCourseFolder: vi.fn().mockResolvedValue(undefined)
    });
    const View = () => {
      const data = useDashboardData();
      return (
        <>
          <span>{data.aggregatedDashboard.cards.length} visible courses</span>
          <button
            onClick={() =>
              void (source === "manual"
                ? data.handleRefreshCourseFolder(folder.id)
                : data.handleRefreshDashboard())
            }
          >
            Refresh
          </button>
          <button onClick={() => void data.handleRemoveCourseFolder(folder.id)}>Remove</button>
        </>
      );
    };
    render(
      <DashboardDataProvider>
        <View />
      </DashboardDataProvider>
    );
    await screen.findByText("1 visible courses");
    fireEvent.click(screen.getByText("Refresh"));
    fireEvent.click(screen.getByText("Remove"));
    await screen.findByText("0 visible courses");
    await act(async () => pending.resolve(result));
    expect(screen.getByText("0 visible courses")).toBeInTheDocument();
  }
);

it.each(["background", "manual", "full"] as const)(
  "keeps newer assignment state when an older %s refresh finishes last",
  async (source) => {
    const accountId = 42;
    const repositoryId = 20;
    const folder = {
      id: "course",
      path: "course-path",
      displayAlias: null,
      lastOpenedAt: "",
      lastRefreshedAt: null,
      lastDashboardStatus: null
    };
    const dashboardResult = (isCurrent: boolean): CourseFolderDashboardResult => ({
      courseFolderId: folder.id,
      courseFolderPath: folder.path,
      status: "success",
      error: null,
      refreshedAt: isCurrent ? "2026-12-08T12:00:00Z" : "2026-12-07T12:00:00Z",
      dashboard: {
        schemaVersion: 1,
        commandName: "dashboard",
        status: "success",
        exitCode: 0,
        summary: {},
        diagnostics: [],
        cards: [
          {
            courseSlug: "course",
            termSlug: "27s1",
            assignments: [
              { slug: "lab1", title: "Lab 1", applyState: isCurrent ? "applied" : "not_applied" },
              ...(isCurrent
                ? [
                    {
                      slug: "lab2",
                      title: "Lab 2",
                      assignmentFile: "terms/27s1/assignments/lab2/assignment.yml"
                    }
                  ]
                : [])
            ]
          }
        ]
      }
    });
    const cached = dashboardResult(false);
    const current = dashboardResult(true);
    const olderRead = deferred<CourseFolderDashboardResult>();
    const refreshCourseDisplay = vi.fn().mockResolvedValue(cached);
    if (source === "background") refreshCourseDisplay.mockReturnValue(olderRead.promise);
    const refreshCourseFolder = vi
      .fn()
      .mockReturnValue(source === "full" ? Promise.resolve(current) : olderRead.promise);
    const refreshDashboard = vi
      .fn()
      .mockReturnValue(
        source === "full"
          ? olderRead.promise.then((result) => ({ status: "success", results: [result] }))
          : Promise.resolve({ status: "success", results: [current] })
      );
    Object.assign(window.graiderUI, {
      listCourseFolders: vi.fn().mockResolvedValue([folder]),
      loadDashboardDisplay: vi.fn().mockResolvedValue({ userId: accountId, results: [cached] }),
      refreshCourseDisplay,
      refreshCourseFolder,
      refreshDashboard,
      githubOAuth: {
        get: vi.fn().mockResolvedValue({
          identity: { id: accountId },
          courseDiscovery: {
            courses: [{ repositoryId, localFolderIds: [folder.id], authorization: "authorized" }]
          }
        })
      }
    });
    const View = () => {
      const data = useDashboardData();
      const assignment = useResolvedAssignmentSelection();
      return (
        <>
          <span>Assignment route {assignment.status}</span>
          <span>{data.aggregatedDashboard.cards[0]?.card.assignments[0]?.applyState}</span>
          <span>{data.refreshResults[folder.id]?.refreshedAt}</span>
          <span>{data.refreshingId === null ? "course settled" : "course pending"}</span>
          <button onClick={() => void data.handleRefreshCourseFolder(folder.id)}>
            Refresh course
          </button>
          <button onClick={() => void data.handleRefreshDashboard()}>Refresh all</button>
        </>
      );
    };
    render(
      <MemoryRouter initialEntries={["/course/27s1/lab2"]}>
        <DashboardDataProvider>
          <Routes>
            <Route path="/:courseSlug/:termSlug/:assignment" element={<View />} />
          </Routes>
        </DashboardDataProvider>
      </MemoryRouter>
    );
    await waitFor(() => expect(refreshCourseDisplay).toHaveBeenCalledOnce());
    expect(screen.getByText("not_applied")).toBeInTheDocument();
    if (source === "manual") {
      fireEvent.click(screen.getByText("Refresh course"));
      await waitFor(() => expect(refreshCourseFolder).toHaveBeenCalledOnce());
    }
    fireEvent.click(screen.getByText("Refresh all"));
    if (source === "full") {
      await waitFor(() => expect(refreshDashboard).toHaveBeenCalledOnce());
      fireEvent.click(screen.getByText("Refresh course"));
    }
    expect(await screen.findByText("applied")).toBeInTheDocument();
    expect(screen.getByText("Assignment route ready")).toBeInTheDocument();
    await act(async () => {
      olderRead.resolve(cached);
      await olderRead.promise;
    });
    expect(screen.getByText("applied")).toBeInTheDocument();
    expect(screen.getByText("Assignment route ready")).toBeInTheDocument();
    expect(screen.getByText(current.refreshedAt!)).toBeInTheDocument();
    expect(screen.getByText("course settled")).toBeInTheDocument();
    expect(refreshCourseDisplay).toHaveBeenCalledOnce();
    expect(refreshCourseFolder).toHaveBeenCalledTimes(source === "background" ? 0 : 1);
    expect(refreshDashboard).toHaveBeenCalledOnce();
  }
);

it("shows each local dashboard independently, preserves it during discovery, and rejects old account results", async () => {
  const template = await window.graiderUI.refreshCourseFolder("template");
  const folders = ["a", "b"].map((id) => ({
    id,
    path: id,
    displayAlias: null,
    lastOpenedAt: "",
    lastRefreshedAt: null,
    lastDashboardStatus: null
  }));
  let state: GithubOAuthState = {
    status: "signed_in",
    busy: false,
    identity: { id: 42, login: "faculty", name: null },
    persistence: "secure",
    message: null,
    repositoryPermission: "available",
    organizationPermission: "available",
    organizationDiscovery: { status: "ready", organizations: [], stale: false, message: null },
    courseDiscovery: {
      status: "loading",
      userId: 42,
      discoveredAt: null,
      diagnostics: [],
      courses: folders.map((folder, index) => ({
        repositoryId: index + 1,
        organizationId: 10,
        nodeId: null,
        organizationLogin: "fixture",
        name: folder.id,
        fullName: `fixture/${folder.id}`,
        url: `https://github.com/fixture/${folder.id}`,
        defaultBranch: "main",
        visibility: "private",
        archived: false,
        code: folder.id,
        title: folder.id,
        schemaVersion: 1,
        localStatus: "registered_local",
        localFolderIds: [folder.id],
        authorization: "unavailable",
        freshness: "cached",
        discoveryHints: [],
        diagnostics: []
      }))
    }
  };
  let completeAll!: (result: CombinedDashboardResult) => void;
  let completeOther!: (result: CourseFolderDashboardResult) => void;
  const get = vi.fn(async () => state);
  const refreshDashboard = vi.fn(
    () =>
      new Promise<CombinedDashboardResult>((resolve) => {
        completeAll = resolve;
      })
  );
  const refreshCourseFolder = vi.fn(async (id: string) =>
    id === "a"
      ? { ...template, courseFolderId: id }
      : await new Promise<CourseFolderDashboardResult>((resolve) => {
          completeOther = resolve;
        })
  );
  Object.assign(window.graiderUI, {
    listCourseFolders: vi.fn().mockResolvedValue(folders),
    refreshDashboard,
    refreshCourseFolder,
    githubOAuth: { get }
  });
  const View = () => {
    const data = useDashboardData();
    const route = useResolvedCourseFolder();
    return (
      <div>
        <span>Course route {route.status}</span>
        <span>{data.isRefreshingAll ? "combined pending" : "combined settled"}</span>
        <button onClick={() => data.acceptGithubAccount(state.identity?.id ?? null)}>
          Apply account
        </button>
        {Object.keys(data.refreshResults).map((id) => (
          <span key={id}>{id} loaded</span>
        ))}
      </div>
    );
  };
  render(
    <MemoryRouter initialEntries={["/b/27s1"]}>
      <DashboardDataProvider>
        <Routes>
          <Route path="/:courseSlug/:termSlug" element={<View />} />
        </Routes>
      </DashboardDataProvider>
    </MemoryRouter>
  );
  expect(await screen.findByText("a loaded")).toBeInTheDocument();
  expect(screen.queryByText("b loaded")).not.toBeInTheDocument();
  state = { ...state, courseDiscovery: { ...state.courseDiscovery, status: "error" } };
  await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1));
  expect(screen.getByText("a loaded")).toBeInTheDocument();
  expect(refreshCourseFolder).toHaveBeenCalledTimes(2);
  completeAll({ status: "success", results: [] });
  await screen.findByText("combined settled");
  expect(screen.getByText("Course route loading")).toBeInTheDocument();
  expect(screen.getByText("a loaded")).toBeInTheDocument();
  refreshDashboard.mockResolvedValue({ status: "success", results: [] });
  state = {
    ...state,
    identity: { id: 43, login: "other", name: null },
    courseDiscovery: { ...state.courseDiscovery, userId: 43, courses: [] }
  };
  fireEvent.click(screen.getByRole("button", { name: "Apply account" }));
  expect(screen.queryByText("a loaded")).not.toBeInTheDocument();
  state = { ...state, identity: { id: 42, login: "faculty", name: null } };
  fireEvent.click(screen.getByRole("button", { name: "Apply account" }));
  await act(async () => {
    completeOther({ ...template, courseFolderId: "b" });
    await Promise.resolve();
  });
  expect(screen.queryByText("b loaded")).not.toBeInTheDocument();
});

it("keeps cached assignments navigable while background refresh is pending and after failure", async () => {
  window.location.hash = "#/course/cached/27s1";
  const cached: CourseFolderDashboardResult = {
    courseFolderId: "cached",
    courseFolderPath: "cached-path",
    status: "success",
    error: null,
    refreshedAt: "2026-01-01T00:00:00Z",
    dashboard: {
      schemaVersion: 1,
      commandName: "dashboard",
      status: "cached",
      exitCode: 0,
      summary: {},
      diagnostics: [],
      cards: [
        { courseSlug: "cached", termSlug: "27s1", assignments: [{ slug: "lab1", title: "Lab 1" }] }
      ]
    }
  };
  let complete!: (result: CourseFolderDashboardResult) => void;
  const background = vi.fn(
    () =>
      new Promise<CourseFolderDashboardResult>((resolve) => {
        complete = resolve;
      })
  );
  const manual = vi.fn().mockResolvedValue({ status: "success", results: [] });
  Object.assign(window.graiderUI, {
    listCourseFolders: vi.fn().mockResolvedValue([]),
    loadDashboardDisplay: vi.fn().mockResolvedValue({ status: "success", results: [cached] }),
    refreshCourseDisplay: background,
    refreshDashboard: manual,
    githubOAuth: {
      get: vi.fn().mockResolvedValue({
        status: "signed_in",
        identity: { id: 42 },
        courseDiscovery: {
          courses: [
            {
              repositoryId: 20,
              localFolderIds: ["cached"],
              authorization: "unavailable"
            }
          ]
        }
      })
    }
  });
  const View = () => {
    const data = useDashboardData();
    const route = useResolvedCourseFolder();
    return (
      <>
        <span>Cached route {route.status}</span>
        <span>{data.aggregatedDashboard.cards[0]?.card.assignments[0]?.title}</span>
        <button
          onClick={() => {
            void data.handleRefreshDashboard();
          }}
        >
          Manual refresh
        </button>
      </>
    );
  };
  render(
    <MemoryRouter initialEntries={["/cached/27s1"]}>
      <DashboardDataProvider>
        <Routes>
          <Route path="/:courseSlug/:termSlug" element={<View />} />
        </Routes>
      </DashboardDataProvider>
    </MemoryRouter>
  );
  expect(await screen.findByText("Lab 1")).toBeInTheDocument();
  expect(screen.getByText("Cached route ready")).toBeInTheDocument();
  await waitFor(() => expect(background).toHaveBeenCalledOnce());
  expect(window.graiderUI.loadDashboardDisplay).toHaveBeenCalledWith("cached");
  window.location.hash = "";
  expect(manual).not.toHaveBeenCalled();
  await act(async () => {
    complete({ ...cached, status: "failure", dashboard: null });
  });
  expect(screen.getByText("Lab 1")).toBeInTheDocument();
  expect(screen.getByText("Cached route ready")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Manual refresh"));
  await waitFor(() => expect(manual).toHaveBeenCalledOnce());
});
