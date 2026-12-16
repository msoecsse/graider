import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import {
  OctokitGitHubClient,
  type OctokitRestClientLike
} from "../../src/github/octokit-github-client.js";
import {
  createGradingBulkReportPublicationService,
  type BulkPublishGradingStudentReportsResult,
  type GradingBulkReportPublicationProgress
} from "../../ui/electron/gradingBulkReportPublicationService.js";
import {
  createGradingStudentReportPublicationService,
  type GradingStudentReportPublicationDependencies
} from "../../ui/electron/gradingStudentReportPublicationService.js";
import { createLocalRepositoryCommitHistoryReader } from "../../ui/electron/localRepositoryCommitHistory.js";
import { createLocalRepositoryHeadReader } from "../../ui/electron/localRepositoryHead.js";
import { managedCourseOperation } from "../../ui/electron/managedCourseOperationContext.js";

const CRASH_EXIT_CODE = 86;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_GATEWAY_TIMEOUT = 504;
const [root] = process.argv.slice(2);
assert.ok(root);
const config = JSON.parse(fs.readFileSync(path.join(root, "batch.json"), "utf8")) as {
  students: Array<{ studentId: string; githubUsername: string; sha: string }>;
  selected: string[];
  failures: Record<string, string>;
};
const load = createRequire(import.meta.url);
// CI generates backend bundles before tests; the Electron services run via tsx.
const { createDugiteGitWorkspaceFactory } = load(
  path.resolve("dist-electron/dugiteGitWorkspaceBackend.cjs")
) as Pick<
  typeof import("../../src/git/dugite-git-workspace-context.js"),
  "createDugiteGitWorkspaceFactory"
>;
const gitWorkspace = createDugiteGitWorkspaceFactory();
const readLocalRepositoryHead = createLocalRepositoryHeadReader(gitWorkspace);
const readLocalRepositoryCommitHistory = createLocalRepositoryCommitHistoryReader(gitWorkspace);
const { gradingStudentReportPublicationBackend: backend } = load(
  path.resolve("dist-electron/gradingStudentReportPublicationBackend.cjs")
) as {
  gradingStudentReportPublicationBackend: ReturnType<
    GradingStudentReportPublicationDependencies["loadBackend"]
  >;
};
const trace = (file: string, value: unknown): void => {
  fs.appendFileSync(path.join(root, file), `${JSON.stringify(value)}\n`);
};
const reject = (status: number): never => {
  throw Object.assign(new Error("Synthetic transport failure"), { status });
};
interface Remote {
  content: string;
  sha: string;
  acceptedWrites: number;
}
const course = path.join(root, "course");
const runtime = process.env.GRAIDER_MANAGED_COURSE_RUNTIME || course;
const rename = fs.renameSync;
fs.renameSync = (source, destination) => {
  const student = config.students.find(
    ({ studentId }) =>
      String(destination) ===
      path.join(runtime, ".graider/grading/27s1/lab04/state", `${studentId}.json`)
  );
  const failure = student && config.failures[student.studentId];
  if (failure === "record_failure") throw new Error("Synthetic status recording failure");
  rename(source, destination);
  if (failure === "after_status") process.exit(CRASH_EXIT_CODE);
};
const publishOne = async (
  request: Parameters<
    typeof import("../../ui/electron/gradingStudentReportPublicationService.js").publishGradingStudentReport
  >[0]
) => {
  const student = config.students.find(({ studentId }) => studentId === request.studentId);
  assert.ok(student);
  const failure = config.failures[student.studentId];
  const remoteFile = path.join(root, `${student.studentId}-remote.json`);
  const readRemote = (): Remote | undefined =>
    fs.existsSync(remoteFile)
      ? (JSON.parse(fs.readFileSync(remoteFile, "utf8")) as Remote)
      : undefined;
  const target = { owner: "example-org", repo: `27s1-se2030-lab04-${student.githubUsername}` };
  let currentCourse = true;
  const octokit = {
    rest: {
      repos: {
        get: (input: Record<string, unknown>) => {
          assert.deepEqual(input, target);
          trace("traffic.jsonl", { studentId: student.studentId, kind: "metadata", input });
          if (failure === "stale_course") currentCourse = false;
          return Promise.resolve({ status: HTTP_OK, data: { default_branch: "main" } });
        },
        getContent: (input: Record<string, unknown>) => {
          assert.deepEqual(input, { ...target, path: "grading/report.html", ref: "main" });
          trace("traffic.jsonl", { studentId: student.studentId, kind: "contents", input });
          const remote = readRemote();
          if (!remote) return reject(HTTP_NOT_FOUND);
          return Promise.resolve({
            status: HTTP_OK,
            data: {
              type: "file",
              sha: remote.sha,
              content: Buffer.from(remote.content).toString("base64"),
              encoding: "base64"
            }
          });
        },
        createOrUpdateFileContents: (input: Record<string, unknown>) => {
          const { content, sha, ...identity } = input;
          assert.deepEqual(identity, {
            ...target,
            branch: "main",
            path: "grading/report.html",
            message: "Publish Graider grading report [skip ci]"
          });
          trace("traffic.jsonl", { studentId: student.studentId, kind: "put", input: identity });
          const current = readRemote();
          if (sha !== current?.sha) reject(HTTP_CONFLICT);
          if (failure === "before_remote") reject(HTTP_GATEWAY_TIMEOUT);
          const html = Buffer.from(String(content), "base64").toString("utf8");
          const remote = {
            content: html,
            sha: createHash("sha1").update(html).digest("hex"),
            acceptedWrites: (current?.acceptedWrites ?? 0) + 1
          };
          fs.writeFileSync(remoteFile, JSON.stringify(remote));
          if (failure === "after_remote") process.exit(CRASH_EXIT_CODE);
          if (failure === "lost_response") reject(HTTP_GATEWAY_TIMEOUT);
          return Promise.resolve({
            status: HTTP_OK,
            data: { commit: { sha: remote.sha }, content: { path: input.path } }
          });
        }
      }
    }
  } as unknown as OctokitRestClientLike;
  const client = new OctokitGitHubClient({ token: "synthetic-token", octokit });
  const service = createGradingStudentReportPublicationService({
    loadBackend: () => backend,
    resolveFacultyScope: () => ({
      status: "success",
      sections: ["001"],
      students: config.students
        .filter(({ studentId }) => config.failures[studentId] !== "denied")
        .map((value) => ({ ...value, section: "001" })),
      errors: []
    }),
    resolveRepository: () => ({
      status: "success",
      localPath: path.join(root, student.studentId)
    }),
    readHead: (repositoryRoot) =>
      failure === "stale_revision"
        ? Promise.resolve({ status: "success", submissionCommitSha: "stale-head" })
        : readLocalRepositoryHead(repositoryRoot),
    readHistory: readLocalRepositoryCommitHistory,
    resolveToken: () => Promise.resolve({ status: "success", token: "synthetic-token" }),
    provideClient: () => client,
    extractDocuments: () => Promise.resolve([])
  });
  // The production service consumes the same main-owned freshness closure as IPC.
  return managedCourseOperation.run(
    {
      revalidate: () => {
        assert.ok(currentCourse, "Synthetic course/account revision changed during await");
        return Promise.resolve();
      }
    } as Parameters<typeof managedCourseOperation.run>[0],
    () =>
      service(request, "publish") as Promise<
        import("../../ui/electron/gradingStudentReportPublicationService.js").PublishGradingStudentReportResult
      >
  );
};
const result: BulkPublishGradingStudentReportsResult =
  await createGradingBulkReportPublicationService({
    publishOne,
    onProgress: (progress: GradingBulkReportPublicationProgress) => {
      trace("progress.jsonl", progress);
    }
  })({
    courseFolderId: "synthetic-course",
    courseFolderPath: course,
    userDataPath: root,
    termCode: "27s1",
    assignmentSlug: "lab04",
    studentIds: config.selected
  });
process.stdout.write(JSON.stringify(result));
