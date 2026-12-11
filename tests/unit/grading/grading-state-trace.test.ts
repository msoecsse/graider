import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as configLoader from "../../../src/config/config-loader.js";
import { courseRuntimePath } from "../../../src/core/course-runtime-paths.js";
import { loadManifest } from "../../../src/manifest/manifest-loader.js";
import { loadGradingState, type GradingState } from "../../../src/grading/grading-state.js";
import { loadGradingStudentSnapshotContext } from "../../../src/grading/grading-student-snapshot-context.js";
import { createReviewImportContext } from "../../../src/review-import/review-context.js";

// No real grading store, runtime-root resolution, or filesystem mutations.
vi.mock("../../../src/core/course-runtime-paths.js", () => ({ courseRuntimePath: vi.fn() }));
const config = configLoader.loadGraiderConfig({
  cwd: path.resolve("tests/fixtures/config/valid-course"),
  assignmentFile: "terms/27s1/assignments/lab04/assignment.yml"
});
const manifest = loadManifest(path.resolve("tests/fixtures/manifest/valid-manifest/manifest.yml"));
if (config.status !== "success" || manifest.status !== "loaded")
  throw new Error("Invalid trace config fixtures");
const loadedConfig = config.config;
const loadedManifest = manifest.manifest;
const request = {
  courseRoot: path.resolve(".codex-tmp", "private-course"),
  termCode: "27s1",
  assignmentSlug: "lab04",
  studentId: "jones"
};
const actualPath = path.resolve(".codex-tmp", "private-runtime", "jones.json");
const SHA_LENGTH = 40;
const FINGERPRINT_LENGTH = 16;
const MAX_TRACE_LINE_LENGTH = 600;
const PREFIX = "[graider-state-trace] ";
const sha = "a".repeat(SHA_LENGTH);
const state: GradingState = {
  schemaVersion: 1,
  studentId: request.studentId,
  submissionCommitSha: sha,
  status: "in_progress",
  appliedComments: [
    {
      id: "private-comment-id",
      text: "private feedback ghp_fake_secret",
      deduction: -1,
      importProvenance: {
        source: "review_import",
        schemaVersion: 1,
        reviewId: "private-review-id",
        findingId: "private-finding-id"
      }
    },
    { id: "private-manual-id", text: "manual feedback", deduction: 0 }
  ],
  manualAdjustments: []
};
const fingerprint = (value: string) =>
  createHash("sha256").update(value).digest("hex").slice(0, FINGERPRINT_LENGTH);
const output = () => vi.mocked(console.error).mock.calls.map((call) => String(call[0]));
const records = () =>
  output().map((line) => {
    expect(line.startsWith(PREFIX)).toBe(true);
    expect(line.length).toBeLessThan(MAX_TRACE_LINE_LENGTH);
    return JSON.parse(line.slice(PREFIX.length)) as Record<string, unknown>;
  });
const preview = () =>
  createReviewImportContext({
    config: {
      ...loadedConfig,
      summary: { ...loadedConfig.summary, repoRoot: request.courseRoot }
    },
    manifest: loadedManifest,
    students: [{ studentId: request.studentId, githubUsername: "seanjones" }],
    currentHeads: new Map([[request.studentId, sha]]),
    repository: () => Promise.resolve(null)
  });
const snapshot = () =>
  loadGradingStudentSnapshotContext({
    courseFolderPath: request.courseRoot,
    termCode: request.termCode,
    assignmentSlug: request.assignmentSlug,
    studentId: request.studentId,
    currentSubmissionCommitSha: sha
  });

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("GRAIDER_STATE_TRACE", "1");
  vi.mocked(courseRuntimePath).mockReturnValue(actualPath);
  vi.spyOn(configLoader, "loadGraiderConfig").mockReturnValue(config);
  vi.spyOn(fs.realpathSync, "native").mockImplementation((value) => path.resolve(String(value)));
  vi.spyOn(fs, "readFileSync").mockReturnValue(JSON.stringify(state));
  vi.spyOn(fs, "mkdirSync").mockImplementation(() => {
    throw new Error("Unexpected mkdir");
  });
  vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
    throw new Error("Unexpected write");
  });
  vi.spyOn(fs, "copyFileSync").mockImplementation(() => {
    throw new Error("Unexpected copy");
  });
  vi.spyOn(fs, "renameSync").mockImplementation(() => {
    throw new Error("Unexpected rename");
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  expect(fs.mkdirSync).not.toHaveBeenCalled();
  expect(fs.writeFileSync).not.toHaveBeenCalled();
  expect(fs.copyFileSync).not.toHaveBeenCalled();
  expect(fs.renameSync).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("opt-in development grading state trace", () => {
  it.each([undefined, "0", "true"])("is silent with flag %s", (flag) => {
    vi.stubEnv("GRAIDER_STATE_TRACE", flag);
    expect(snapshot().status).toBe("success");
    expect(preview().status).toBe("success");
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([undefined, "production", "test"])("is silent outside development (%s)", (mode) => {
    vi.stubEnv("NODE_ENV", mode);
    snapshot();
    preview();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("tags each actual caller once, counts loaded data, and fingerprints the actual read path", () => {
    expect(snapshot()).toMatchObject({ status: "success", appliedComments: state.appliedComments });
    expect(preview()).toMatchObject({
      status: "success",
      context: { submissions: [{ gradingState: state }] }
    });
    expect(fs.readFileSync).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync).toHaveBeenNthCalledWith(1, actualPath, "utf8");
    expect(fs.readFileSync).toHaveBeenNthCalledWith(2, actualPath, "utf8");
    expect(courseRuntimePath).toHaveBeenCalledTimes(2);
    const expected = {
      termFingerprint: fingerprint(request.termCode),
      assignmentFingerprint: fingerprint(request.assignmentSlug),
      stateFileFingerprint: fingerprint(actualPath),
      courseRootFingerprint: fingerprint(request.courseRoot),
      studentFingerprint: fingerprint(request.studentId),
      loadedCommentCount: 2,
      importedProvenanceCount: 1,
      outcome: "read"
    };
    expect(records()).toEqual([
      { caller: "student-snapshot", ...expected },
      { caller: "review-import", ...expected }
    ]);
    for (const secret of [
      request.courseRoot,
      actualPath,
      request.studentId,
      request.termCode,
      request.assignmentSlug,
      sha,
      "private",
      "feedback",
      "ghp_fake_secret",
      "seanjones"
    ])
      expect(output().join("\n")).not.toContain(secret);
  });

  it("keeps untagged loads silent and uses normalized identity without changing the read", () => {
    loadGradingState(request);
    expect(console.error).not.toHaveBeenCalled();
    loadGradingState({ ...request, studentId: " JONES " }, "review-import");
    expect(records()).toMatchObject([{ studentFingerprint: fingerprint("jones") }]);
    expect(fs.readFileSync).toHaveBeenLastCalledWith(actualPath, "utf8");
  });

  it("reports missing without extra resolution, reads, or writes", () => {
    vi.mocked(fs.readFileSync).mockImplementation(() => {
      throw Object.assign(new Error("private path ghp_fake_secret"), { code: "ENOENT" });
    });
    expect(loadGradingState(request, "student-snapshot")).toEqual({ status: "missing" });
    expect(courseRuntimePath).toHaveBeenCalledOnce();
    expect(fs.readFileSync).toHaveBeenCalledOnce();
    expect(records()).toMatchObject([
      { outcome: "missing", loadedCommentCount: 0, importedProvenanceCount: 0 }
    ]);
  });

  it.each(["read", "json", "schema"])("reports %s errors without error text or data", (kind) => {
    if (kind === "read")
      vi.mocked(fs.readFileSync).mockImplementation(() => {
        throw new Error("private path ghp_fake_secret");
      });
    else vi.mocked(fs.readFileSync).mockReturnValue(kind === "json" ? "private malformed" : "{}");
    expect(loadGradingState(request, "review-import").status).toBe("failure");
    expect(records()).toMatchObject([
      { outcome: "error", loadedCommentCount: null, importedProvenanceCount: null }
    ]);
    expect(output().join("\n")).not.toMatch(/private|ghp_fake_secret|malformed/u);
  });

  it("does not let a failing console change the loaded result", () => {
    vi.mocked(console.error).mockImplementation(() => {
      throw new Error("Console unavailable");
    });
    expect(loadGradingState(request, "student-snapshot")).toEqual({
      status: "success",
      value: state
    });
  });

  it("reports an empty read and falls back to lexical paths when canonicalization fails", () => {
    vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify({ ...state, appliedComments: [] }));
    vi.mocked(fs.realpathSync.native).mockImplementation(() => {
      throw new Error("private unavailable path");
    });
    expect(loadGradingState(request, "review-import")).toMatchObject({ status: "success" });
    expect(records()).toMatchObject([
      {
        outcome: "read",
        loadedCommentCount: 0,
        importedProvenanceCount: 0,
        stateFileFingerprint: fingerprint(actualPath),
        courseRootFingerprint: fingerprint(request.courseRoot)
      }
    ]);
  });

  it("distinguishes the resolved file from the course root and canonicalizes existing aliases", () => {
    const otherPath = path.resolve(".codex-tmp", "other-runtime", "jones.json");
    loadGradingState(request, "student-snapshot");
    vi.mocked(courseRuntimePath).mockReturnValue(otherPath);
    loadGradingState(request, "review-import");
    expect(records().map((record) => record.stateFileFingerprint)).toEqual([
      fingerprint(actualPath),
      fingerprint(otherPath)
    ]);
    vi.mocked(fs.realpathSync.native).mockImplementation((value) =>
      String(value) === otherPath ? actualPath : path.resolve(String(value))
    );
    loadGradingState(request, "review-import");
    expect(records()[2]?.stateFileFingerprint).toBe(fingerprint(actualPath));
    expect(fs.readFileSync).toHaveBeenLastCalledWith(otherPath, "utf8");
  });
});

it("correlates a snapshot invocation with its actual disk load using only validated metadata", () => {
  const trace = { purpose: "selected-student", requestId: "d76a92dc-1795-47cc-8770-b9a91f5b1c78" };
  const snapshotRequest = {
    courseFolderPath: request.courseRoot,
    termCode: request.termCode,
    assignmentSlug: request.assignmentSlug,
    studentId: request.studentId,
    currentSubmissionCommitSha: sha
  };
  expect(loadGradingStudentSnapshotContext(snapshotRequest, trace)).toMatchObject({
    status: "success"
  });
  expect(records()).toMatchObject([
    { ...trace, studentFingerprint: fingerprint("jones"), loadedCommentCount: 2 }
  ]);
  vi.mocked(console.error).mockClear();
  loadGradingStudentSnapshotContext(snapshotRequest, {
    purpose: "private",
    requestId: "ghp_fake_secret"
  });
  expect(records()[0]).not.toHaveProperty("purpose");
  expect(output().join("\n")).not.toMatch(/private|ghp_fake_secret/u);
});
