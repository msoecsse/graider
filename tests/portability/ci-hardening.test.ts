import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { nativeMatrix } from "../../scripts/ci/selection.js";

const PACKAGE_JSON_PATH = path.resolve("package.json");
const CI_WORKFLOW_PATH = path.resolve(".github/workflows/ci.yml");
const LIVE_TEST_PATH = path.resolve("tests/live/octokit-github-client.live.test.ts");
const SOURCE_ROOT = path.resolve("src");
const PACKAGE_MANAGER_LOCK = path.resolve("package-lock.json");
const SEMVER_PATCH_FLOORS = new Map([
  ["5", "5.7.3"],
  ["6", "6.3.2"],
  ["7", "7.8.6"]
]);
const FIRST_UNAFFECTED_SEMVER_MAJOR = 8;
const SEMVER_PACKAGE_PATH = /(?:^|\/)node_modules\/semver$/u;
const STABLE_PACKAGE_VERSION = /^\d+\.\d+\.\d+$/u;
const MINIMATCH_PACKAGE_PATH = /(?:^|\/)node_modules\/minimatch$/u;
const FIRST_AFFECTED_MINIMATCH_MAJOR = 7;
const MINIMATCH_PATCH_FLOOR = "11.0.8";
const GITHUB_CLI_PATTERN = /\bgh\s/u;
const LIVE_TEST_COMMAND_PATTERN = /npm run test:live|vitest run tests\/live/u;

interface PackageJson {
  scripts?: Record<string, string>;
}

interface ValidationWorkflow {
  jobs: Record<
    string,
    {
      if?: string;
      strategy?: {
        matrix: string;
      };
      "continue-on-error"?: boolean;
      steps: {
        name?: string;
        id?: string;
        run?: string;
        uses?: string;
        if?: string;
        "continue-on-error"?: boolean;
      }[];
    }
  >;
}

const readPackageJson = (filename = PACKAGE_JSON_PATH): PackageJson =>
  JSON.parse(fs.readFileSync(filename, "utf8")) as PackageJson;

const readTextFiles = (directory: string): string[] =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      return readTextFiles(entryPath);
    }

    return entry.isFile() ? [fs.readFileSync(entryPath, "utf8")] : [];
  });

describe("CI and dependency hardening", () => {
  it("retains both native platforms for comprehensive runs and gates focused Windows separately", () => {
    const workflow = parse(fs.readFileSync(CI_WORKFLOW_PATH, "utf8")) as ValidationWorkflow;
    for (const domain of ["apply", "grading", "safety", "signing", "migration"]) {
      const job = workflow.jobs[domain];
      expect(job?.strategy?.matrix).toBe("${{ fromJSON(needs.select.outputs.native_matrix) }}");
      expect(job?.if).toBe(`\${{ needs.select.outputs.${domain} == 'true' }}`);
    }
    const mac = { runner: "macos-15", architecture: "arm64", target: "macOS arm64" };
    const windows = { runner: "windows-latest", architecture: "x64", target: "Windows x64" };
    expect(nativeMatrix(false)).toBe(JSON.stringify({ include: [mac] }));
    expect(nativeMatrix(true)).toBe(JSON.stringify({ include: [mac, windows] }));
    expect(workflow.jobs.windows?.if).toBe("${{ needs.select.outputs.windows == 'true' }}");
    expect(workflow.jobs.windows?.steps).toContainEqual(
      expect.objectContaining({ name: "Mandatory native credential and IPC mutation checks" })
    );
  });

  it("runs the required native grading benchmark without competing Vitest files", () => {
    const workflow = parse(fs.readFileSync(CI_WORKFLOW_PATH, "utf8")) as ValidationWorkflow;
    const benchmarkFile = "electron/gradingLocalPerformance.integration.test.ts";
    const gradingSteps = workflow.jobs.grading?.steps ?? [];
    const benchmarkRuns = gradingSteps.filter((step) => step.run?.includes(benchmarkFile));
    expect(benchmarkRuns).toHaveLength(1);
    const [benchmark] = benchmarkRuns;
    expect(benchmark?.run?.match(/\S+\.test\.tsx?\b/gu)).toEqual([benchmarkFile]);
    expect(benchmark).toMatchObject({
      "working-directory": "ui",
      env: { GRAIDER_GRADING_PERFORMANCE: "1", GRAIDER_GRADING_BENCHMARK: "1" }
    });
    expect(benchmark?.if).toBe(
      "${{ !cancelled() && steps.grading_integration.outcome != 'skipped' }}"
    );
    expect(benchmark?.["continue-on-error"]).toBeUndefined();
  });

  it("runs the native authoritative CLI refusal check without competing test files", () => {
    const workflow = parse(fs.readFileSync(CI_WORKFLOW_PATH, "utf8")) as ValidationWorkflow;
    const refusalFile = "tests/cli/legacy-mutation-boundary.test.ts";
    const applySteps = workflow.jobs.apply?.steps ?? [];
    const refusalRuns = applySteps.filter((step) => step.run?.includes(refusalFile));
    expect(refusalRuns).toHaveLength(1);
    const [refusal] = refusalRuns;
    expect(refusal?.run?.match(/\S+\.test\.tsx?\b/gu)).toEqual([refusalFile]);
    expect(refusal?.if).toBe("${{ !cancelled() && steps.apply_root.outcome != 'skipped' }}");
    expect(refusal?.["continue-on-error"]).toBeUndefined();
  });

  it("starts GRT1 in a standalone run before the complete native orchestrator group", () => {
    const workflow = parse(fs.readFileSync(CI_WORKFLOW_PATH, "utf8")) as ValidationWorkflow;
    const safetySteps = workflow.jobs.safety?.steps ?? [];
    const grt1File = "tests/unit/orchestrator-grt1.test.ts";
    const grt1Runs = safetySteps.filter((step) => step.run?.includes(grt1File));
    expect(grt1Runs).toHaveLength(2);
    const [standalone, combined] = grt1Runs;
    const nativeWrapper = "node --import tsx scripts/ci/focused.ts --native ";
    expect(standalone?.run?.startsWith(nativeWrapper)).toBe(true);
    expect(combined?.run?.startsWith(nativeWrapper)).toBe(true);
    expect(standalone?.run?.match(/\S+\.test\.tsx?\b/gu)).toEqual([grt1File]);
    expect(standalone?.if).toBe("${{ always() }}");
    expect(safetySteps.some((step) => step.id === "review_import_ui")).toBe(true);
    expect(combined?.run?.match(/\S+\.test\.tsx?\b/gu)).toEqual([
      "tests/unit/orchestrator.test.ts",
      grt1File,
      "tests/unit/orchestrator-grt1-watchdog.test.ts",
      "tests/unit/orchestrator-grt1-checkout.test.ts",
      "tests/unit/orchestrator-baseline.test.ts"
    ]);
    expect(combined?.if).toBe("${{ !cancelled() && steps.review_import_ui.outcome == 'success' }}");
    expect(standalone?.["continue-on-error"]).toBeUndefined();
    expect(combined?.["continue-on-error"]).toBeUndefined();
  });

  it("defines normal and gated-live npm scripts", () => {
    const packageJson = readPackageJson();

    expect(typeof packageJson.scripts?.build).toBe("string");
    expect(packageJson.scripts).toMatchObject({
      test: "vitest run",
      "test:watch": "vitest",
      "test:live": "vitest run tests/live",
      "build:electron-backends": "npm --prefix ui run build:template-sync",
      typecheck: "npm run build:electron-backends && npm run typecheck:prepared",
      "typecheck:prepared": "tsc --noEmit",
      lint: "npm run build:electron-backends && npm run lint:prepared --",
      "lint:prepared": "node --max-old-space-size=3072 ./node_modules/eslint/bin/eslint.js .",
      format: "prettier . --write",
      "format:check": "prettier . --check",
      audit: "npm audit --audit-level=high"
    });
    expect(packageJson.scripts?.check).toContain("npm run typecheck");
    expect(packageJson.scripts?.check).toContain("npm run lint:prepared");
    expect(packageJson.scripts?.check).toContain("npm run format:check");
    expect(packageJson.scripts?.check).toContain("npm test");
  });

  it("makes direct UI typechecks generate backend declarations before strict checks", () => {
    expect(readPackageJson(path.resolve("ui/package.json")).scripts).toMatchObject({
      "build:template-sync": "node scripts/build-template-sync.mjs",
      typecheck: "npm run build:template-sync && npm run typecheck:prepared",
      "typecheck:prepared":
        "tsc --noEmit --project tsconfig.json && tsc --noEmit --project tsconfig.node.json"
    });
  });

  it.each(["ci.yml", "windows-preview-build.yml"])(
    "%s generates backend declarations before prepared checks on a clean checkout",
    (filename) => {
      const workflow = parse(
        fs.readFileSync(path.resolve(".github/workflows", filename), "utf8")
      ) as ValidationWorkflow;
      const jobs = filename === "ci.yml" ? [workflow.jobs.fast] : Object.values(workflow.jobs);
      for (const job of jobs) {
        expect(job).toBeDefined();
        const setup = parse(
          fs.readFileSync(path.resolve(".github/actions/ci-setup/action.yml"), "utf8")
        ) as { runs: { steps: { run?: string }[] } };
        const commands = (job?.steps ?? []).flatMap((step) =>
          step.uses === "./.github/actions/ci-setup"
            ? setup.runs.steps.map((entry) => entry.run ?? "")
            : [step.run ?? ""]
        );
        const rootInstall = filename === "ci.yml" ? "npm run ci:install" : "npm ci";
        const uiInstall =
          filename === "ci.yml" ? "npm run ci:install -- --prefix ui" : "npm ci --prefix ui";
        const installation = commands.indexOf(uiInstall);
        expect(commands.indexOf(rootInstall)).toBeGreaterThanOrEqual(0);
        expect(commands.indexOf(rootInstall)).toBeLessThan(installation);
        const preparation = commands.indexOf("npm run build:electron-backends");
        expect(installation).toBeGreaterThanOrEqual(0);
        expect(preparation).toBeGreaterThan(installation);
        expect(
          commands.filter((command) => command === "npm run build:electron-backends")
        ).toHaveLength(1);
        for (const command of [
          "npm run typecheck:prepared",
          "npm --prefix ui run typecheck:prepared",
          "npm run lint:prepared"
        ]) {
          expect(commands.indexOf(command)).toBeGreaterThan(preparation);
        }
      }
    }
  );

  it.each(["package-lock.json", "ui/package-lock.json"])(
    "%s resolves semver versions patched for GHSA-rfgr-cjwv-66j6",
    (filename) => {
      const lock = JSON.parse(fs.readFileSync(path.resolve(filename), "utf8")) as {
        packages: Record<string, { version?: string }>;
      };
      const packages = Object.entries(lock.packages).filter(([name]) =>
        SEMVER_PACKAGE_PATH.test(name)
      );
      for (const [name, { version = "" }] of packages) {
        const [major = ""] = version.split(".");
        const floor = SEMVER_PATCH_FLOORS.get(major);
        const patched = floor
          ? version.localeCompare(floor, "en", { numeric: true }) >= 0
          : Number(major) >= FIRST_UNAFFECTED_SEMVER_MAJOR;
        expect(STABLE_PACKAGE_VERSION.test(version) && patched, `${name}@${version}`).toBe(true);
      }
    }
  );

  it("resolves root minimatch versions outside both affected advisory ranges", () => {
    const lock = JSON.parse(fs.readFileSync(PACKAGE_MANAGER_LOCK, "utf8")) as {
      packages: Record<string, { version?: string }>;
    };
    for (const [name, { version = "" }] of Object.entries(lock.packages)) {
      if (MINIMATCH_PACKAGE_PATH.test(name)) {
        const [major] = version.split(".");
        const patched =
          Number(major) < FIRST_AFFECTED_MINIMATCH_MAJOR ||
          version.localeCompare(MINIMATCH_PATCH_FLOOR, "en", { numeric: true }) >= 0;
        expect(STABLE_PACKAGE_VERSION.test(version) && patched, `${name}@${version}`).toBe(true);
      }
    }
  });

  it("keeps package-lock.json available for npm ci", () => {
    expect(fs.existsSync(PACKAGE_MANAGER_LOCK)).toBe(true);
  });

  it("requires an unsuppressed audit after all fast checks even when earlier checks fail", () => {
    const workflow = parse(fs.readFileSync(CI_WORKFLOW_PATH, "utf8")) as ValidationWorkflow;
    const fast = workflow.jobs.fast;
    expect(fast).toBeDefined();
    expect(fast?.if).toBeUndefined();
    expect(fast?.["continue-on-error"]).toBeUndefined();
    const audit = fast?.steps.find((step) => step.run === "npm run audit");
    expect(audit).toBeDefined();
    expect(audit?.if).toBe("${{ always() }}");
    expect(audit?.["continue-on-error"]).toBeUndefined();
    const commands = fast?.steps.flatMap((step) => (step.run ? [step.run] : [])) ?? [];
    expect(commands.indexOf("npm run audit")).toBeGreaterThan(
      commands.indexOf("npm --prefix ui run build")
    );
    expect(fast?.steps.filter((step) => step.name !== "Job duration summary").pop()).toBe(audit);
    expect(
      Object.entries(workflow.jobs).flatMap(([job, value]) =>
        value.steps.filter((step) => step.run === "npm run audit").map(() => job)
      )
    ).toEqual(["fast"]);
  });

  it("normal CI workflow runs required checks without live tests", () => {
    const workflow = fs.readFileSync(CI_WORKFLOW_PATH, "utf8");

    for (const command of [
      "npm ci",
      "npm run typecheck",
      "npm run lint:prepared",
      "npm run format:check",
      "npx vitest run",
      "npm run build",
      "npm run audit"
    ]) {
      expect(workflow).toContain(command);
    }

    expect(workflow).not.toMatch(LIVE_TEST_COMMAND_PATTERN);
    const parsed = parse(workflow) as ValidationWorkflow;
    expect(
      parsed.jobs.root?.steps.some((step) => step.run === "npx vitest run --maxWorkers=2")
    ).toBe(true);
    expect(
      parsed.jobs.ui?.steps.some(
        (step) => step.run === "npx vitest run --shard=${{ matrix.shard }}/3"
      )
    ).toBe(true);
    expect(parsed.jobs.fast?.steps.some((step) => step.run === "npm run test:hygiene")).toBe(true);
  });

  it("live GitHub tests are explicitly gated and skip when sandbox variables are missing", () => {
    const liveTestSource = fs.readFileSync(LIVE_TEST_PATH, "utf8");

    expect(liveTestSource).toContain("GRAIDER_RUN_LIVE_GITHUB_TESTS");
    expect(liveTestSource).toContain("GRAIDER_GITHUB_TOKEN");
    expect(liveTestSource).toContain("GRAIDER_LIVE_ORG");
    expect(liveTestSource).toContain("GRAIDER_RUN_LIVE_DESTRUCTIVE_TESTS");
    expect(liveTestSource).toContain("describe.skip");
  });

  it("normal source code does not shell out to GitHub CLI auth", () => {
    const sourceText = readTextFiles(SOURCE_ROOT).join("\n");

    expect(sourceText).not.toMatch(GITHUB_CLI_PATTERN);
  });
});
