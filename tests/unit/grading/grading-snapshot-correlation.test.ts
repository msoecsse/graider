import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGradingStudentSnapshotService } from "../../../ui/electron/gradingStudentSnapshotService.js";
import { splitGradingSnapshotDiagnostic } from "../../../ui/electron/gradingSnapshotTrace.js";
import { isGradingStudentViewStateRequest } from "../../../ui/electron/gradingStudentViewStateRequestValidation.js";

const FINGERPRINT_LENGTH = 16;
const PREFIX = "[graider-snapshot-trace] ";
const fingerprint = (value: string) =>
  createHash("sha256").update(value).digest("hex").slice(0, FINGERPRINT_LENGTH);
const request = {
  courseFolderId: "private-course",
  courseFolderPath: "private-path",
  userDataPath: "private-user",
  termCode: "27s1",
  assignmentSlug: "lab9",
  studentId: " GONELAM ",
  snapshotPurpose: "selected-student"
};
const saved = {
  status: "success" as const,
  studentId: "gonelam",
  gradingStatus: "in_progress" as const,
  appliedComments: [{ id: "private-id", text: "private feedback ghp_fake_secret", deduction: 0 }],
  manualAdjustments: [],
  grade: {
    pointsPossible: 100,
    totalScore: 100,
    categories: [],
    uncategorizedCommentAdjustmentTotal: 0
  }
};
const backend = vi.fn(() => saved);
const readHead = vi.fn(() =>
  Promise.resolve({
    status: "success" as const,
    submissionCommitSha: "trusted-sha"
  })
);
const service = () =>
  createGradingStudentSnapshotService({
    resolveFacultyScope: () => ({
      status: "success",
      sections: [],
      errors: [],
      students: [{ studentId: request.studentId, githubUsername: "private-github", section: "001" }]
    }),
    resolveRepository: () => ({ status: "success", localPath: "private-repository" }),
    readHead,
    loadBackend: () => ({ loadGradingStudentSnapshotContext: backend })
  });
const records = () =>
  vi
    .mocked(console.error)
    .mock.calls.map(
      ([line]) => JSON.parse(String(line).slice(PREFIX.length)) as Record<string, unknown>
    );

it("strips only diagnostic metadata before the unchanged strict IPC identity checks", () => {
  const rendererRequest = {
    courseFolderId: request.courseFolderId,
    courseFolderPath: request.courseFolderPath,
    termCode: request.termCode,
    assignmentSlug: request.assignmentSlug,
    studentId: request.studentId,
    snapshotPurpose: request.snapshotPurpose
  };
  const parsed = splitGradingSnapshotDiagnostic(rendererRequest);
  expect(parsed.snapshotPurpose).toBe("selected-student");
  expect(isGradingStudentViewStateRequest(parsed.request)).toBe(true);
  expect(parsed.request).not.toHaveProperty("snapshotPurpose");
  expect(
    isGradingStudentViewStateRequest(
      splitGradingSnapshotDiagnostic({
        ...rendererRequest,
        unexpectedPrivilege: true
      }).request
    )
  ).toBe(false);
  const invalid = splitGradingSnapshotDiagnostic({
    ...rendererRequest,
    snapshotPurpose: "private"
  });
  expect(invalid.snapshotPurpose).toBeUndefined();
  expect(isGradingStudentViewStateRequest(invalid.request)).toBe(true);
});

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("GRAIDER_STATE_TRACE", "1");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(["selected-student", "background-summary", "import-refresh"])(
  "correlates %s requests/results and disk metadata without changing the business result",
  async (purpose) => {
    const result = await service()({ ...request, snapshotPurpose: purpose });
    expect(result).toEqual(saved);
    const [start, finish] = records();
    expect(start).toMatchObject({
      event: "request",
      purpose,
      studentFingerprint: fingerprint("gonelam"),
      termFingerprint: fingerprint("27s1"),
      assignmentFingerprint: fingerprint("lab9")
    });
    expect(start?.requestId).toMatch(/^[a-f0-9-]{36}$/u);
    expect(finish).toMatchObject({
      ...start,
      event: "result",
      status: "success",
      resultStudentFingerprint: fingerprint("gonelam"),
      appliedCommentsCount: 1
    });
    expect(backend.mock.calls[0]).toEqual([
      {
        courseFolderPath: request.courseFolderPath,
        termCode: request.termCode,
        assignmentSlug: request.assignmentSlug,
        studentId: request.studentId,
        currentSubmissionCommitSha: "trusted-sha"
      },
      { purpose, requestId: start?.requestId }
    ]);
    const output = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(output).not.toMatch(/GONELAM|gonelam|private|ghp_fake_secret|27s1|lab9/u);
  }
);

it.each([
  ["production", "1"],
  ["test", "1"],
  ["development", "0"],
  ["development", undefined]
])("is silent for NODE_ENV=%s and flag=%s", async (mode, flag) => {
  vi.stubEnv("NODE_ENV", mode);
  vi.stubEnv("GRAIDER_STATE_TRACE", flag);
  expect(await service()(request)).toEqual(saved);
  expect(console.error).not.toHaveBeenCalled();
  expect(backend.mock.calls[0]).toHaveLength(1);
});

it("strips arbitrary renderer metadata and labels invalid purpose unspecified", async () => {
  const untrustedRequest = {
    ...request,
    snapshotPurpose: "private ghp_fake_secret",
    requestId: "private-id"
  };
  await service()(untrustedRequest);
  expect(records()[0]).toMatchObject({ purpose: "unspecified" });
  expect(JSON.stringify(records())).not.toMatch(/private|ghp_fake_secret/u);
});

it("reports the actual result identity even when it differs from the requested student", async () => {
  backend.mockReturnValueOnce({ ...saved, studentId: "MOHAKUDA", appliedComments: [] });
  const result = await service()(request);
  expect(result).toEqual({ ...saved, studentId: "MOHAKUDA", appliedComments: [] });
  expect(records()[1]).toMatchObject({
    studentFingerprint: "25e7a3b3c5a57301",
    resultStudentFingerprint: "13db4e094f8f74e5",
    appliedCommentsCount: 0
  });
  expect(JSON.stringify(records())).not.toMatch(/MOHAKUDA|GONELAM/u);
});

it("keeps overlapping foreground/background invocations distinct", async () => {
  await Promise.all([
    service()(request),
    service()({ ...request, snapshotPurpose: "background-summary" })
  ]);
  const starts = records().filter((record) => record.event === "request");
  const finishes = records().filter((record) => record.event === "result");
  expect(starts).toHaveLength(2);
  expect(new Set(starts.map((record) => record.requestId)).size).toBe(2);
  for (const start of starts)
    expect(finishes).toContainEqual(
      expect.objectContaining({
        requestId: start.requestId,
        purpose: start.purpose
      })
    );
});

it("records rejection without leaking error details or changing the rejection", async () => {
  const error = new Error("private-path ghp_fake_secret");
  readHead.mockRejectedValueOnce(error);
  await expect(service()(request)).rejects.toBe(error);
  expect(records()).toMatchObject([
    { event: "request" },
    { event: "failure", status: "exception" }
  ]);
  expect(JSON.stringify(records())).not.toMatch(/private|ghp_fake_secret/u);
});

it("records early business failures and tolerates a failing console", async () => {
  const inaccessible = createGradingStudentSnapshotService({
    resolveFacultyScope: () => ({
      status: "faculty_identity_required",
      sections: [],
      students: [],
      errors: []
    })
  });
  await expect(inaccessible(request)).resolves.toEqual({ status: "faculty_identity_required" });
  expect(records()).toMatchObject([
    { event: "request" },
    { event: "result", status: "faculty_identity_required" }
  ]);
  vi.mocked(console.error).mockImplementation(() => {
    throw new Error("private");
  });
  await expect(service()(request)).resolves.toEqual(saved);
});
