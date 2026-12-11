import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GradingWorkspacePrepareRequest } from "../../electron/ipc";
import { GradingWorkspacePage } from "./GradingWorkspacePage";

const REQUEST: GradingWorkspacePrepareRequest = {
  courseFolderId: "course-1",
  courseFolderPath: "course-folder",
  termCode: "27s1",
  assignmentSlug: "lab1"
};

const ready = (title: string) => ({
  status: "success",
  assignment: { title, termCode: REQUEST.termCode, slug: REQUEST.assignmentSlug },
  requiredFiles: [],
  rubric: [],
  students: []
});

const deferred = () => {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<unknown>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

// Model the main-process sender/channel/course guard: assignment and term do
// not distinguish active preparations. These tests never invoke Electron.
const guardPreparation = (
  prepare: (request: GradingWorkspacePrepareRequest) => Promise<unknown>
) => {
  const activeCourses = new Set<string>();
  const bridge = vi.fn((request: GradingWorkspacePrepareRequest) => {
    if (activeCourses.has(request.courseFolderId))
      return Promise.reject(
        new Error("CourseMutationBlocked: This course action is already running.")
      );
    activeCourses.add(request.courseFolderId);
    return prepare(request).finally(() => {
      activeCourses.delete(request.courseFolderId);
    });
  });
  Object.assign(window.graiderUI, { prepareGradingWorkspace: bridge });
  return bridge;
};

const workspace = (request = REQUEST) => (
  <StrictMode>
    <GradingWorkspacePage request={request} />
  </StrictMode>
);

describe("grading workspace preparation lifecycle", () => {
  it("shares the pending invocation during StrictMode replay and delivers to the mounted consumer", async () => {
    const pending = deferred();
    const bridge = guardPreparation(() => pending.promise);
    render(workspace());
    await act(async () => {
      pending.resolve(ready("Current assignment"));
    });
    expect(bridge).toHaveBeenCalledExactlyOnceWith(REQUEST);
    expect(screen.getByRole("heading", { name: "Current assignment" })).toBeVisible();
    expect(screen.queryByText("Preparing grading workspace…")).toBeNull();
  });

  it("shows a safe actionable failure on rejection and starts a fresh invocation on retry", async () => {
    const pending = deferred();
    const retry = deferred();
    const bridge = guardPreparation(
      () => (bridge.mock.calls.length === 1 ? pending : retry).promise
    );
    render(workspace());
    await act(async () => {
      pending.reject(new Error("private transport details"));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/could not be prepared/iu);
    expect(screen.getByRole("alert")).toHaveTextContent(/retry/iu);
    expect(screen.queryByText(/private transport details/iu)).toBeNull();
    expect(screen.queryByText("Preparing grading workspace…")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry preparation" }));
    expect(screen.getByText("Preparing grading workspace…")).toBeVisible();
    await waitFor(() => expect(bridge).toHaveBeenCalledTimes(2));
    await act(async () => {
      retry.resolve(ready("Recovered assignment"));
    });
    expect(screen.getByRole("heading", { name: "Recovered assignment" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["resolve", "reject"] as const)(
    "serializes rapid same-course assignment changes after the old preparation %s, ignoring stale outcomes",
    async (outcome) => {
      const old = deferred();
      const next = deferred();
      const current = deferred();
      const nextRequest = { ...REQUEST, assignmentSlug: "lab2" };
      const currentRequest = { ...REQUEST, assignmentSlug: "lab3", termCode: "27s2" };
      const bridge = guardPreparation((request) => {
        const pending =
          request.assignmentSlug === REQUEST.assignmentSlug
            ? old
            : request.assignmentSlug === nextRequest.assignmentSlug
              ? next
              : current;
        return pending.promise;
      });
      const view = render(workspace());
      await waitFor(() => expect(bridge).toHaveBeenCalledTimes(1));
      view.rerender(workspace(nextRequest));
      view.rerender(workspace(currentRequest));
      expect(bridge).toHaveBeenCalledTimes(1);
      await act(async () => {
        if (outcome === "resolve") old.resolve(ready("Old assignment"));
        else old.reject(new Error("Old preparation failed"));
      });
      expect(bridge).toHaveBeenCalledTimes(2);
      expect(bridge).toHaveBeenLastCalledWith(nextRequest);
      expect(screen.getByText("Preparing grading workspace…")).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Old assignment" })).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => {
        next.resolve(ready("Intermediate assignment"));
      });
      expect(bridge).toHaveBeenCalledTimes(3);
      expect(bridge).toHaveBeenLastCalledWith(currentRequest);
      expect(screen.getByText("Preparing grading workspace…")).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Intermediate assignment" })).toBeNull();
      await act(async () => {
        current.resolve(ready("Current assignment"));
      });
      expect(screen.getByRole("heading", { name: "Current assignment" })).toBeVisible();
    }
  );

  it.each([
    { ...REQUEST, termCode: "27s2" },
    { ...REQUEST, courseFolderPath: "relocated-course-folder" }
  ])("serializes distinct same-assignment requests: %j", async (nextRequest) => {
    const old = deferred();
    const current = deferred();
    const bridge = guardPreparation((request) =>
      request.termCode === REQUEST.termCode && request.courseFolderPath === REQUEST.courseFolderPath
        ? old.promise
        : current.promise
    );
    const view = render(workspace());
    await waitFor(() => expect(bridge).toHaveBeenCalledTimes(1));
    view.rerender(workspace(nextRequest));
    expect(bridge).toHaveBeenCalledTimes(1);
    await act(async () => {
      old.resolve(ready("Old assignment"));
    });
    expect(bridge).toHaveBeenCalledTimes(2);
    expect(bridge).toHaveBeenLastCalledWith(nextRequest);
    expect(screen.getByText("Preparing grading workspace…")).toBeVisible();
    await act(async () => {
      current.resolve(ready("Current assignment"));
    });
    expect(screen.getByRole("heading", { name: "Current assignment" })).toBeVisible();
  });

  it("hides an already loaded old result immediately on a request change", async () => {
    const pending = deferred();
    const bridge = guardPreparation((request) =>
      request.termCode === REQUEST.termCode
        ? Promise.resolve(ready("Previous term"))
        : pending.promise
    );
    const view = render(workspace());
    await screen.findByRole("heading", { name: "Previous term" });
    const nextRequest = { ...REQUEST, termCode: "27s2" };
    view.rerender(workspace(nextRequest));
    expect(screen.queryByRole("heading", { name: "Previous term" })).toBeNull();
    expect(screen.getByText("Preparing grading workspace…")).toBeVisible();
    await waitFor(() => expect(bridge).toHaveBeenLastCalledWith(nextRequest));
    await act(async () => {
      pending.resolve(ready("Current term"));
    });
    expect(screen.getByRole("heading", { name: "Current term" })).toBeVisible();
  });

  it("shares an in-flight preparation across genuine unmount/remount, without caching the completed result", async () => {
    const pending = deferred();
    const bridge = guardPreparation(() =>
      bridge.mock.calls.length === 1 ? pending.promise : Promise.resolve(ready("Fresh assignment"))
    );
    const first = render(workspace());
    await waitFor(() => expect(bridge).toHaveBeenCalledTimes(1));
    first.unmount();
    const second = render(workspace({ ...REQUEST }));
    await act(async () => {
      pending.resolve(ready("Shared assignment"));
    });
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Shared assignment" })).toBeVisible();
    second.unmount();
    render(workspace());
    expect(await screen.findByRole("heading", { name: "Fresh assignment" })).toBeVisible();
    expect(bridge).toHaveBeenCalledTimes(2);
  });

  it.each(["resolve", "reject"] as const)(
    "releases a preparation that %s while unmounted so a later mount prepares afresh",
    async (outcome) => {
      const pending = deferred();
      const bridge = guardPreparation(() =>
        bridge.mock.calls.length === 1
          ? pending.promise
          : Promise.resolve(ready("Fresh assignment"))
      );
      const view = render(workspace());
      await waitFor(() => expect(bridge).toHaveBeenCalledTimes(1));
      view.unmount();
      await act(async () => {
        if (outcome === "resolve") pending.resolve(ready("Unmounted assignment"));
        else pending.reject(new Error("Unmounted preparation failed"));
      });
      render(workspace());
      expect(await screen.findByRole("heading", { name: "Fresh assignment" })).toBeVisible();
      expect(bridge).toHaveBeenCalledTimes(2);
    }
  );

  it("allows different courses to prepare independently", async () => {
    const first = deferred();
    const second = deferred();
    const otherRequest = { ...REQUEST, courseFolderId: "course-2" };
    const bridge = guardPreparation((request) =>
      request.courseFolderId === REQUEST.courseFolderId ? first.promise : second.promise
    );
    const view = render(workspace());
    await waitFor(() => expect(bridge).toHaveBeenCalledTimes(1));
    view.rerender(workspace(otherRequest));
    await waitFor(() => expect(bridge).toHaveBeenCalledTimes(2));
    await act(async () => {
      second.resolve(ready("Other course"));
    });
    expect(screen.getByRole("heading", { name: "Other course" })).toBeVisible();
    await act(async () => {
      first.resolve(ready("Old course"));
    });
    expect(screen.getByRole("heading", { name: "Other course" })).toBeVisible();
  });
});
