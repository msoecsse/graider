// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import {
  createGradingStudentReportPublicationService,
  type GradingStudentReportPublicationDependencies
} from "./gradingStudentReportPublicationService.js";
import type { GitHubClient } from "./githubClientProvider.js";

const load = createRequire(path.join(process.cwd(), "package.json"));
const { gradingStudentReportPublicationBackend: backend } = load(
  "./dist-electron/gradingStudentReportPublicationBackend.cjs"
) as {
  gradingStudentReportPublicationBackend: ReturnType<
    GradingStudentReportPublicationDependencies["loadBackend"]
  >;
};
const roots: string[] = [];
const COMMIT_SHA_LENGTH = 40;
const SHA = "a".repeat(COMMIT_SHA_LENGTH);

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it.each(["final revision read", "status persistence"] as const)(
  "retains acknowledged remote success after an exception in %s and retries without rewriting",
  async (failurePoint) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-report-ack-"));
    roots.push(root);
    const course = path.join(root, "course");
    fs.cpSync(path.resolve("../tests/fixtures/roster/valid-course"), course, { recursive: true });
    fs.appendFileSync(
      path.join(course, "terms/27s1/assignments/lab04/assignment.yml"),
      "\ngrading:\n  required_files: [Main.java]\n  rubric:\n    - id: code\n      name: Code\n      points: 100\n"
    );
    const manifest = path.join(course, "terms/27s1/manifests/lab04/manifest.yml");
    fs.mkdirSync(path.dirname(manifest), { recursive: true });
    fs.copyFileSync(
      path.resolve("../tests/fixtures/manifest/valid-manifest/manifest.yml"),
      manifest
    );
    const repository = path.join(root, "student");
    fs.mkdirSync(repository);
    fs.writeFileSync(path.join(repository, "Main.java"), "class Main {}\n");
    const stateFile = path.join(course, ".graider/grading/27s1/lab04/state/jones.json");
    const state = {
      schemaVersion: 1,
      studentId: "jones",
      submissionCommitSha: SHA,
      status: "complete",
      finalScoreOverride: 0,
      appliedComments: [
        {
          id: "approved-feedback",
          text: "Preserve this faculty feedback",
          deduction: -2.5,
          rubricCategoryId: "code",
          sourceLocation: { file: "Main.java", startLine: 1, endLine: 1 }
        }
      ],
      manualAdjustments: []
    };
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(state));
    const originalBytes = fs.readFileSync(stateFile, "utf8");
    const remoteFile = path.join(root, "synthetic-remote-report.html");
    const getRepository = vi.fn(async () => ({ defaultBranch: "main" }));
    const getRepositoryFileContent = vi.fn(async () =>
      fs.existsSync(remoteFile) ? fs.readFileSync(remoteFile, "utf8") : null
    );
    const writeRepositoryFile = vi.fn(async (input: { content: string; path: string }) => {
      fs.writeFileSync(remoteFile, input.content);
      return { path: input.path, commitSha: "b".repeat(COMMIT_SHA_LENGTH) };
    });
    const client = {
      getRepository,
      getRepositoryFileContent,
      writeRepositoryFile
    } as unknown as GitHubClient;
    let interrupted = false;
    const dependencies: GradingStudentReportPublicationDependencies = {
      resolveFacultyScope: () => ({
        status: "success",
        sections: ["001"],
        students: [{ studentId: "jones", githubUsername: "seanjones", section: "001" }],
        errors: []
      }),
      resolveRepository: () => ({ status: "success", localPath: repository }),
      readHead: async () => {
        if (failurePoint === "final revision read" && fs.existsSync(remoteFile) && !interrupted) {
          interrupted = true;
          throw new Error("Synthetic final revision read failure");
        }
        return { status: "success", submissionCommitSha: SHA };
      },
      readHistory: async () => ({ status: "success", commits: [] }),
      provideClient: () => client,
      resolveToken: async () => ({ status: "success", token: "synthetic-token" }),
      extractDocuments: async () => [],
      loadBackend: () => ({
        ...backend,
        markPreparedGradingStudentReportPublished: (...args) => {
          if (failurePoint === "status persistence" && !interrupted) {
            interrupted = true;
            throw new Error("Synthetic status persistence failure");
          }
          return backend.markPreparedGradingStudentReportPublished(...args);
        }
      })
    };
    const request = {
      courseFolderId: "course",
      courseFolderPath: course,
      userDataPath: root,
      termCode: "27s1",
      assignmentSlug: "lab04",
      studentId: "jones"
    };
    const first = await createGradingStudentReportPublicationService(dependencies)(request);
    expect(interrupted).toBe(true);
    expect(writeRepositoryFile).toHaveBeenCalledExactlyOnceWith({
      owner: "example-org",
      repo: "27s1-se2030-lab04-seanjones",
      branch: "main",
      path: "grading/report.html",
      content: expect.any(String),
      message: "Publish Graider grading report [skip ci]"
    });
    expect(fs.readFileSync(remoteFile, "utf8")).toContain("Preserve this faculty feedback");
    expect(fs.readFileSync(stateFile, "utf8")).toBe(originalBytes);
    expect(first).toEqual({
      status: "publication_state_record_failed",
      studentId: "jones",
      reportPath: "grading/report.html",
      remoteReportPublished: true,
      warnings: []
    });

    // A fresh service derives its retry from canonical state and existing remote bytes.
    const remoteBytes = fs.readFileSync(remoteFile, "utf8");
    const retry = await createGradingStudentReportPublicationService(dependencies)(request);
    expect(retry).toMatchObject({
      status: "success",
      gradingStatus: "published",
      remoteWrite: "unchanged"
    });
    expect(JSON.parse(fs.readFileSync(stateFile, "utf8"))).toEqual({
      ...state,
      status: "published"
    });
    expect(fs.readFileSync(remoteFile, "utf8")).toBe(remoteBytes);
    expect(writeRepositoryFile).toHaveBeenCalledOnce();
    expect(getRepository).toHaveBeenCalledTimes(2);
    expect(getRepositoryFileContent).toHaveBeenNthCalledWith(
      2,
      "example-org",
      "27s1-se2030-lab04-seanjones",
      "grading/report.html",
      "main"
    );
    expect(getRepositoryFileContent).toHaveBeenCalledTimes(2);
  }
);
