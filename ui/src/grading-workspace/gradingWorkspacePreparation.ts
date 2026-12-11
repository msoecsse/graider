import type { GradingWorkspacePrepareRequest } from "../../electron/ipc";

interface CoursePreparationQueue {
  readonly pending: Map<string, Promise<unknown>>;
  settled: Promise<unknown>;
}

// Each renderer has its own module instance, matching the IPC sender/window.
// IPC ownership is per course, even when the assignment or term changes.
const courses = new Map<string, CoursePreparationQueue>();

export const gradingWorkspaceRequestKey = (request: GradingWorkspacePrepareRequest): string =>
  JSON.stringify([
    request.courseFolderId,
    request.courseFolderPath,
    request.termCode,
    request.assignmentSlug
  ]);

export const prepareGradingWorkspace = (
  request: GradingWorkspacePrepareRequest
): Promise<unknown> => {
  const key = gradingWorkspaceRequestKey(request);
  const course = courses.get(request.courseFolderId) ?? {
    pending: new Map<string, Promise<unknown>>(),
    settled: Promise.resolve()
  };
  const existing = course.pending.get(key);
  if (existing !== undefined) return existing;

  const pending = course.settled
    .then(() => window.graiderUI.prepareGradingWorkspace(request))
    .finally(() => {
      course.pending.delete(key);
      // Keep only in-flight work, including across real unmount/remounts.
      if (course.pending.size === 0) courses.delete(request.courseFolderId);
    });
  course.pending.set(key, pending);
  // A rejected preparation must release the queue for the next request/retry.
  course.settled = pending.catch(() => undefined);
  courses.set(request.courseFolderId, course);
  return pending;
};
