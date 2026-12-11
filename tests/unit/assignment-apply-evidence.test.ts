import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAssignmentApplySummary } from "../../src/assignment-detail/assignment-apply-state.js";
import type { Diagnostic } from "../../src/diagnostics/diagnostic.js";

const roots: string[] = [];
const failure: Diagnostic = {
  code: "github_permission_denied",
  severity: "error",
  message: "Untrusted provider text https://user:password@example.test?secret=private",
  context: {
    operationType: "verify_repository_baseline",
    statusCode: 403,
    repositoryName: "course-lab-student1",
    student_id: "s1",
    github_username: "student1",
    authorization: "Bearer private",
    endpoint: "https://user:password@example.test?secret=private"
  }
};
const fixture = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-saved-apply-"));
  roots.push(root);
  const file = path.join(root, "terms", "27s1", "manifests", "lab01", "manifest.yml");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const manifest = {
    schema_version: 2,
    repository_mode: "individual",
    targets: [
      {
        target_id: "s1",
        mode: "individual",
        repository_name: "course-lab-student1",
        section_ids: ["001"],
        student_ids: ["s1"],
        github_usernames: ["student1"],
        diagnostics: [failure]
      }
    ],
    student_mappings: [],
    diagnostics: [failure]
  };
  const write = () => {
    fs.writeFileSync(file, JSON.stringify(manifest));
  };
  write();
  const target = manifest.targets[0];
  if (target === undefined) throw new Error("Expected saved target fixture.");
  return { root, file, manifest, target, write };
};
afterEach(() => {
  roots.splice(0).forEach((root) => {
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("saved Apply evidence", () => {
  it("exposes deduplicated saved operation, code, status and faculty context without provider text or writes", () => {
    const f = fixture();
    const before = fs.readFileSync(f.file, "utf8");
    const result = readAssignmentApplySummary(f.root, f.file);
    expect(result.status).toBe("partially_applied");
    expect(result.savedDiagnostics).toHaveLength(1);
    expect(result.savedDiagnostics?.[0]).toMatchObject({
      code: "github_permission_denied",
      context: {
        operationType: "verify_repository_baseline",
        statusCode: 403,
        repositoryName: "course-lab-student1",
        student_id: "s1",
        github_username: "student1"
      }
    });
    expect(result.savedDiagnostics?.[0]?.context?.remediation).toMatch(/Faculty settings/u);
    expect(JSON.stringify(result)).not.toMatch(
      /private|password|https:|Bearer|endpoint|Untrusted/u
    );
    expect(result.savedDiagnostics?.[0]?.context).not.toHaveProperty("authorization");
    expect(fs.readFileSync(f.file, "utf8")).toBe(before);
  });
  it("ignores non-Apply errors and warnings after recovery", () => {
    const f = fixture();
    f.target.diagnostics = [];
    f.manifest.diagnostics = [
      { ...failure, severity: "warning" },
      { ...failure, context: { ...failure.context, operationType: "report" } }
    ];
    f.write();
    expect(readAssignmentApplySummary(f.root, f.file)).toEqual({ status: "applied" });
  });
  it("drops unsafe identifiers, invalid status and unknown codes", () => {
    const f = fixture();
    f.target.diagnostics = [];
    f.manifest.diagnostics = [
      {
        ...failure,
        code: "ghp_unsafe_saved_credential",
        context: {
          ...failure.context,
          repositoryName: "https://user:password@example.test",
          student_id: "ghp_unsafe_saved_credential",
          github_username: "Bearer private",
          statusCode: "403 private"
        }
      }
    ];
    f.write();
    const result = readAssignmentApplySummary(f.root, f.file);
    expect(result.savedDiagnostics).toHaveLength(1);
    expect(result.savedDiagnostics?.[0]?.code).toBe("github_api_error");
    expect(JSON.stringify(result)).not.toMatch(/unsafe_saved|Bearer|https:|password|403 private/u);
  });
  it("uses the containing target identity when a saved failure lacks operation context identities", () => {
    const f = fixture();
    f.manifest.diagnostics = [];
    f.target.diagnostics = [{ ...failure, context: { operationType: "enable_actions" } }];
    f.write();
    expect(readAssignmentApplySummary(f.root, f.file).savedDiagnostics?.[0]?.context).toMatchObject(
      {
        repositoryName: "course-lab-student1",
        student_id: "s1",
        github_username: "student1"
      }
    );
  });
  it("returns no evidence for absent, invalid, outside-root or linked manifests", () => {
    const f = fixture();
    expect(readAssignmentApplySummary(f.root, path.join(f.root, "absent.yml"))).toEqual({
      status: "not_applied"
    });
    expect(readAssignmentApplySummary(path.join(f.root, "other"), f.file)).toEqual({
      status: "unknown"
    });
    fs.writeFileSync(f.file, "invalid: manifest");
    expect(readAssignmentApplySummary(f.root, f.file)).toEqual({ status: "unknown" });
    f.write();
    fs.linkSync(f.file, path.join(f.root, "linked.yml"));
    expect(readAssignmentApplySummary(f.root, f.file)).toEqual({ status: "unknown" });
  });
});
