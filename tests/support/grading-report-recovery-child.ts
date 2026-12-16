import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import {
  OctokitGitHubClient,
  type OctokitRestClientLike
} from "../../src/github/octokit-github-client.js";
import { createGradingBulkReportPublicationService } from "../../ui/electron/gradingBulkReportPublicationService.js";
import {
  createGradingStudentReportPublicationService,
  type GradingStudentReportPublicationDependencies
} from "../../ui/electron/gradingStudentReportPublicationService.js";

const CRASH_EXIT_CODE = 86;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_GATEWAY_TIMEOUT = 504;
const HTTP_OK = 200;
const [root, boundary] = process.argv.slice(2);
if (!root || !boundary) throw new Error("Synthetic recovery arguments required.");
const load = createRequire(import.meta.url);
// The backend bundle is generated for CI. The services above run via the test's tsx loader.
const { gradingStudentReportPublicationBackend: backend } = load(
  path.resolve("dist-electron/gradingStudentReportPublicationBackend.cjs")
) as {
  gradingStudentReportPublicationBackend: ReturnType<
    GradingStudentReportPublicationDependencies["loadBackend"]
  >;
};
const course = path.join(root, "course");
const runtime = process.env.GRAIDER_MANAGED_COURSE_RUNTIME || course;
const stateFile = path.join(runtime, ".graider/grading/27s1/lab04/state/jones.json");
const remoteFile = path.join(root, "remote.json");
interface Remote {
  content: string;
  sha: string;
  acceptedWrites: number;
}
const readRemote = (): Remote | undefined =>
  fs.existsSync(remoteFile)
    ? (JSON.parse(fs.readFileSync(remoteFile, "utf8")) as Remote)
    : undefined;
const trace = (kind: string, input: Record<string, unknown>): void => {
  fs.appendFileSync(path.join(root, "traffic.jsonl"), `${JSON.stringify({ kind, input })}\n`);
};
const reject = (status: number): never => {
  throw Object.assign(new Error("Synthetic transport failure"), { status });
};
const target = { owner: "example-org", repo: "27s1-se2030-lab04-seanjones" };
const reportPath = fs.existsSync(path.join(root, "report-path.txt"))
  ? fs.readFileSync(path.join(root, "report-path.txt"), "utf8")
  : "grading/report.html";
let remoteChanged = false;
const octokit = {
  rest: {
    repos: {
      get: (input: Record<string, unknown>) => {
        assert.deepEqual(input, target);
        trace("metadata", input);
        return Promise.resolve({ status: HTTP_OK, data: { default_branch: "main" } });
      },
      getContent: (input: Record<string, unknown>) => {
        assert.deepEqual(input, { ...target, path: reportPath, ref: "main" });
        trace("contents", input);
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
          path: reportPath,
          branch: "main",
          message: "Publish Graider grading report [skip ci]"
        });
        trace("put", { ...identity, ...(sha === undefined ? {} : { sha }) });
        if (boundary === "remote_changed" && !remoteChanged) {
          const previous = readRemote();
          assert.ok(previous);
          fs.writeFileSync(
            remoteFile,
            JSON.stringify({ ...previous, content: "Newer remote edit", sha: "newer-remote-sha" })
          );
          remoteChanged = true;
        }
        const current = readRemote();
        if (sha !== current?.sha) reject(HTTP_CONFLICT);
        if (boundary === "before_remote") reject(HTTP_GATEWAY_TIMEOUT);
        const html = Buffer.from(String(content), "base64").toString("utf8");
        const remote: Remote = {
          content: html,
          sha: createHash("sha1").update(html).digest("hex"),
          acceptedWrites: (current?.acceptedWrites ?? 0) + 1
        };
        fs.writeFileSync(remoteFile, JSON.stringify(remote));
        if (boundary === "after_remote") process.exit(CRASH_EXIT_CODE);
        if (boundary === "lost_response") reject(HTTP_GATEWAY_TIMEOUT);
        return Promise.resolve({
          status: HTTP_OK,
          data: { commit: { sha: remote.sha }, content: { path: input.path } }
        });
      }
    }
  }
} as unknown as OctokitRestClientLike;
const client = new OctokitGitHubClient({ token: "synthetic-token", octokit });
const rename = fs.renameSync;
fs.renameSync = (source, destination) => {
  const canonical = String(destination) === stateFile;
  if (canonical && boundary === "before_status") process.exit(CRASH_EXIT_CODE);
  rename(source, destination);
  if (canonical && boundary === "after_status") process.exit(CRASH_EXIT_CODE);
};
const service = createGradingStudentReportPublicationService({
  loadBackend: () => backend,
  resolveFacultyScope: () => ({
    status: "success",
    sections: ["001"],
    students: fs.existsSync(path.join(root, "deny-access"))
      ? []
      : [{ studentId: "jones", githubUsername: "seanjones", section: "001" }],
    errors: []
  }),
  resolveRepository: () => ({ status: "success", localPath: path.join(root, "student") }),
  readHead: () =>
    Promise.resolve({
      status: "success",
      submissionCommitSha: fs.readFileSync(path.join(root, "head.txt"), "utf8")
    }),
  readHistory: () => Promise.resolve({ status: "success", commits: [] }),
  resolveToken: () => Promise.resolve({ status: "success", token: "synthetic-token" }),
  provideClient: () => client,
  extractDocuments: () => Promise.resolve([])
});
const request = {
  courseFolderId: "synthetic-course",
  courseFolderPath: course,
  userDataPath: root,
  termCode: "27s1",
  assignmentSlug: "lab04",
  studentId: "jones"
};
const result =
  boundary === "bulk"
    ? await createGradingBulkReportPublicationService({
        publishOne: async (request) => {
          const result = await service(request, "publish");
          if (result.status === "success" && "html" in result)
            throw new Error("Expected a publication result from the recovery fixture.");
          return result;
        }
      })({
        ...request,
        studentIds: [request.studentId]
      })
    : await service(request);
process.stdout.write(JSON.stringify(result));
