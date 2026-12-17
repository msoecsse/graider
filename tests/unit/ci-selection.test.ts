import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { readFileSync } from "node:fs";
import { matchingNativeTests, nativeJobsForTests } from "../../scripts/ci/native-tests.js";
import {
  fullSelection,
  gateFailures,
  nativeMatrix,
  parseChanges,
  REGRESSION_JOBS,
  selectChanges
} from "../../scripts/ci/selection.js";

describe("conservative CI selection", () => {
  it("keeps documentation on fast feedback", () => {
    expect(
      Object.values(selectChanges([{ status: "M", path: "docs/migration-regression.md" }]).jobs)
    ).not.toContain(true);
  });
  it("selects focused renderer tests for a narrow UI leaf", () => {
    const result = selectChanges([
      { status: "M", path: "ui/src/roster-manager/RosterManagerPage.tsx" }
    ]);
    expect(result.related).toEqual(["ui/src/roster-manager/RosterManagerPage.tsx"]);
    expect(Object.values(result.jobs)).not.toContain(true);
  });
  it("keeps a root unit test focused", () => {
    const result = selectChanges([{ status: "M", path: "tests/unit/report-renderer.test.ts" }]);
    expect(result.related).toHaveLength(1);
    expect(result.jobs.root).toBe(false);
  });
  it.each([
    "src/reporting/faculty-csv-renderer.ts",
    "src/shared/comment-content.ts",
    "src/migration/migration-git.ts",
    "ui/electron/githubOAuth.ts",
    "src/git/git-workspace.ts",
    "package.json",
    "ui/package-lock.json",
    "vitest.config.ts",
    ".github/workflows/ci.yml",
    "tests/fixtures/gui/SmokeTest.java",
    "tests/helpers/grading-artifact.ts",
    "new-unknown.file",
    "ui/src/components/Notice.tsx",
    "ui/src/test/setup.ts"
  ])("fails full for shared/backend/configuration/unknown input %s", (file) => {
    expect(Object.values(selectChanges([{ status: "M", path: file }]).jobs)).toEqual(
      REGRESSION_JOBS.map((job) => job !== "windows")
    );
  });
  it.each([
    ["ui/src/apply-preview/ApplyPreviewPage.tsx", "apply"],
    ["ui/src/grading-workspace/GradingWorkspaceRoute.tsx", "grading"],
    ["ui/src/migration-review/MigrationReviewPage.tsx", "migration"],
    ["ui/src/course-setup/CourseSetupPage.tsx", "migration"],
    ["tests/unit/github/authority.test.ts", "migration"],
    ["tests/unit/workflows/java-gui.test.ts", "gui"]
  ])("retains native domain coverage for %s", (file, job) => {
    expect(
      selectChanges([{ status: "M", path: file }]).jobs[
        job as keyof ReturnType<typeof selectChanges>["jobs"]
      ]
    ).toBe(true);
  });
  it("limits a development PR to its independent backend and mandatory native suites", () => {
    const file = "src/planning/operation-ordering.ts";
    const result = selectChanges(
      [{ status: "M", path: file }],
      ["tests/unit/planning/operation-ordering.test.ts"],
      true
    );
    expect(result.related).toEqual(["tests/unit/planning/operation-ordering.test.ts"]);
    expect(nativeJobsForTests(result.related)).toEqual(["apply"]);
    expect(result.jobs).toEqual({
      root: false,
      ui: false,
      gui: false,
      apply: false,
      grading: false,
      safety: true,
      signing: true,
      migration: false,
      windows: false
    });
    expect(selectChanges([{ status: "M", path: file }]).jobs).toEqual(fullSelection("push").jobs);
  });
  it("runs native security and signing on a documentation-only development PR", () => {
    const result = selectChanges([{ status: "M", path: "README.md" }], [], true);
    expect(REGRESSION_JOBS.filter((job) => result.jobs[job])).toEqual(["safety", "signing"]);
  });
  it("adds root regression for CLI consumers and runs cross-project tests directly", () => {
    const result = selectChanges(
      [{ status: "M", path: "src/grade-preview/grade-preview-models.ts" }],
      [
        "src/cli/commands/assignment.command.ts",
        "ui/src/grade-preview/GradePreviewPage.tsx",
        "ui/src/grade-preview/GradePreviewPage.test.tsx"
      ],
      true
    );
    expect(result.jobs.root).toBe(true);
    expect(result.jobs.grading).toBe(false);
    expect(result.jobs.ui).toBe(false);
    expect(result.related).toContain("ui/src/grade-preview/GradePreviewPage.test.tsx");
  });
  it("fails full for a changed backend with an unknown or generated bridge consumer", () => {
    const change = { status: "M", path: "src/reporting/report-writer.ts" };
    for (const consumer of ["ui/electron/reportService.ts", "ui/scripts/build-template-sync.mjs"])
      expect(selectChanges([change], [consumer], true).jobs).toEqual(fullSelection("bridge").jobs);
  });
  it("keeps dashboard page checks focused and routes context tests to their exact native suite", () => {
    const pageTest = "ui/src/dashboard/DashboardPage.test.tsx";
    const contextTest = "ui/src/dashboard/DashboardDataContext.test.tsx";
    expect(nativeJobsForTests([pageTest])).toEqual([]);
    expect(nativeJobsForTests([contextTest])).toEqual(["grading"]);
    expect(
      matchingNativeTests([pageTest, contextTest], "ui", [
        "src/dashboard/DashboardDataContext.test.tsx",
        "electron/gradingLocalPerformance.integration.test.ts"
      ])
    ).toEqual(["src/dashboard/DashboardDataContext.test.tsx"]);
  });
  it("routes exact native Apply, migration and orchestrator tests to their declared suites", () => {
    expect(nativeJobsForTests(["ui/src/apply-preview/ApplyPreviewPage.test.tsx"])).toEqual([
      "apply"
    ]);
    expect(nativeJobsForTests(["tests/cli/legacy-mutation-boundary.test.ts"])).toEqual(["apply"]);
    expect(nativeJobsForTests(["tests/unit/migration/course.test.ts"])).toEqual(["migration"]);
    expect(nativeJobsForTests(["tests/unit/orchestrator-grt1.test.ts"])).toEqual(["safety"]);
  });
  it("includes transitive cross-feature importer domains", () => {
    expect(
      selectChanges(
        [{ status: "M", path: "ui/src/roster-manager/model.ts" }],
        ["ui/src/migration-review/MigrationReviewPage.tsx"]
      ).jobs.migration
    ).toBe(true);
  });
  it("retains both rename endpoints, spaces, deletions and additions", () => {
    const changes = parseChanges(
      "D\0ui/src/migration-review/old name.tsx\0A\0ui/src/roster-manager/new name.tsx\0"
    );
    expect(changes).toHaveLength(2);
    expect(selectChanges(changes).windowsFull).toBe(true);
    expect(selectChanges([{ status: "D", path: "tests/unit/simple.test.ts" }]).windowsFull).toBe(
      true
    );
  });
  it.each(["M\0file", "R100\0old\0new\0", "X\0file\0", "M\0\0"])(
    "rejects unreliable diff data %j",
    (output) => {
      expect(() => parseChanges(output)).toThrow();
    }
  );
  it("fails full for an empty comparison", () => {
    expect(selectChanges([]).jobs).toEqual(fullSelection("fallback").jobs);
  });
});

describe("required CI gate", () => {
  const selected = {
    ...Object.fromEntries(REGRESSION_JOBS.map((job) => [job, String(job !== "windows")])),
    scoped: "false",
    windows_full: "true",
    native_matrix: nativeMatrix(true)
  };
  const successful = Object.fromEntries(
    ["select", "fast", ...REGRESSION_JOBS].map((job) => [job, { result: "success" }])
  );
  it("accepts complete selected success", () => {
    expect(gateFailures(selected, successful)).toEqual([]);
  });
  it.each(["skipped", "failure", "cancelled"])("rejects selected %s", (result) => {
    expect(gateFailures(selected, { ...successful, migration: { result } })).toContain(
      `migration: ${result}`
    );
  });
  it("accepts only deliberately unselected skips", () => {
    expect(
      gateFailures(
        {
          ...selected,
          migration: "false",
          windows_full: "false",
          native_matrix: nativeMatrix(false)
        },
        { ...successful, migration: { result: "skipped" } }
      )
    ).toEqual([]);
    expect(gateFailures({}, successful)).not.toEqual([]);
  });
  it.each([
    "docs/codex-development-contract.md",
    "ui/src/roster-manager/RosterManagerPage.tsx",
    "tests/unit/ci-selection.test.ts"
  ])("requires fast feedback including the audit for narrow change %s", (file) => {
    const selection = selectChanges([{ status: "M", path: file }]);
    expect(Object.values(selection.jobs)).not.toContain(true);
    const outputs = Object.fromEntries(
      Object.entries(selection.jobs).map(([job, value]) => [job, String(value)])
    );
    outputs.scoped = "false";
    outputs.windows_full = "false";
    outputs.native_matrix = nativeMatrix(false);
    const results = {
      ...Object.fromEntries(REGRESSION_JOBS.map((job) => [job, { result: "skipped" }])),
      select: { result: "success" },
      fast: { result: "success" }
    };
    expect(gateFailures(outputs, results)).toEqual([]);
    for (const result of ["failure", "cancelled", "skipped"]) {
      expect(gateFailures(outputs, { ...results, fast: { result } })).toEqual([`fast: ${result}`]);
    }
  });
  it("rejects a missing selection mode or a scoped PR without mandatory native security", () => {
    expect(gateFailures({ ...selected, scoped: "" }, successful)).toContain(
      "scoped: invalid selection"
    );
    expect(gateFailures({ ...selected, scoped: "true", safety: "false" }, successful)).toContain(
      "safety: mandatory for scoped PRs"
    );
  });
  it.each(["skipped", "failure", "cancelled", undefined])(
    "refuses focused Windows coverage with result %s",
    (result) => {
      const scoped = {
        ...selected,
        windows_full: "false",
        native_matrix: nativeMatrix(false),
        windows: "true"
      };
      const results = { ...successful };
      if (result === undefined) delete results.windows;
      else results.windows = { result };
      expect(gateFailures(scoped, results)).toEqual([`windows: ${result ?? "missing"}`]);
    }
  );
  it("rejects missing or inconsistent native matrix coverage", () => {
    expect(gateFailures({ ...selected, native_matrix: nativeMatrix(false) }, successful)).toContain(
      "native_matrix: does not match Windows coverage"
    );
    expect(gateFailures({ ...selected, migration: "false" }, successful)).toContain(
      "migration: mandatory for full Windows CI"
    );
  });
  it("rejects a failed selector or missing fast path", () => {
    expect(gateFailures(selected, { ...successful, select: { result: "failure" } })).toContain(
      "select: failure"
    );
    expect(gateFailures(selected, { ...successful, fast: { result: "skipped" } })).toContain(
      "fast: skipped"
    );
  });
  it("wires every optional job into the always-run gate without workflow path filters", () => {
    const workflow = parse(readFileSync(".github/workflows/ci.yml", "utf8")) as {
      on: { push: Record<string, unknown>; pull_request: unknown; workflow_dispatch: unknown };
      jobs: Record<
        string,
        { needs?: string[]; if?: string; steps?: { name?: string; run?: string }[] }
      >;
    };
    expect(workflow.on.push.paths).toBeUndefined();
    expect(workflow.on.workflow_dispatch).toBeDefined();
    expect(workflow.jobs.required?.if).toBe("${{ always() }}");
    expect(workflow.jobs.fast?.if).toBeUndefined();
    expect(workflow.jobs.fast?.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Mandatory dependency security audit",
          run: "npm run audit",
          if: "${{ always() }}"
        })
      ])
    );
    expect(workflow.jobs.windows?.steps).toContainEqual(
      expect.objectContaining({
        name: "Run affected platform-sensitive tests",
        run: "node --import tsx scripts/ci/focused.ts --windows"
      })
    );
    expect(
      workflow.jobs.fast?.steps?.some((step) => step.run?.includes("tests/architecture"))
    ).toBe(true);
    expect(
      workflow.jobs.fast?.steps?.some((step) => step.run?.includes("src/security-boundary.test.ts"))
    ).toBe(true);
    const nativeSecurity = workflow.jobs.safety?.steps?.find(
      (step) => step.name === "Mandatory native credential and IPC mutation checks"
    );
    expect(nativeSecurity?.run).toContain(
      "electron/assignmentApplyRunner.test.ts electron/tokenResolver.test.ts electron/managedCourseMutationGuard.test.ts"
    );
    expect(workflow.jobs.required?.needs).toEqual(
      expect.arrayContaining(["select", "fast", ...REGRESSION_JOBS])
    );
    for (const job of REGRESSION_JOBS)
      expect(workflow.jobs[job]?.if).toBe(`\u0024{{ needs.select.outputs.${job} == 'true' }}`);
  });
});
