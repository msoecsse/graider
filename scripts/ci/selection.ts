/** Fail closed: only explicitly understood leaves can use narrow development CI. */
export const REGRESSION_JOBS = [
  "root",
  "ui",
  "gui",
  "apply",
  "grading",
  "safety",
  "signing",
  "migration",
  "windows"
] as const;
export type RegressionJob = (typeof REGRESSION_JOBS)[number];
export interface Change {
  status: string;
  path: string;
}
export interface Selection {
  scoped: boolean;
  jobs: Record<RegressionJob, boolean>;
  reasons: string[];
  related: string[];
  nativeRelated: string[];
  windowsFull: boolean;
  windowsRelated: string[];
}

export function fullSelection(reason: string): Selection {
  return {
    scoped: false,
    jobs: Object.fromEntries(REGRESSION_JOBS.map((job) => [job, job !== "windows"])) as Record<
      RegressionJob,
      boolean
    >,
    reasons: [reason],
    related: [],
    nativeRelated: [],
    windowsFull: true,
    windowsRelated: []
  };
}

/** --no-renames represents moves as deletion + addition, retaining both names. */
export function parseChanges(output: string): Change[] {
  const fields = output.split("\0");
  if (fields.pop() !== "" || fields.length % 2 !== 0) throw new Error("Incomplete Git change list");
  const changes: Change[] = [];
  for (let index = 0; index < fields.length; index += 2) {
    const status = fields[index];
    const path = fields[index + 1];
    if (!status || !/^[AMD]$/.test(status) || !path)
      throw new Error("Unsupported Git change record");
    changes.push({ status, path });
  }
  return changes;
}

const rendererLeaf =
  /^ui\/src\/(assignment-detail|assignment-edit|assignment-setup|apply-preview|comment-library|course-setup|dashboard|faculty-report|grade-preview|grade-status|grading-workspace|migration-review|review-import|roster-manager)\/[^/]+\.(tsx?|css)$/;
const rootTest =
  /^tests\/(unit|cli|architecture|authorization|recovery|performance)\/.*\.test\.ts$/;
const backendTest = /^tests\/(grade-preview|planning|reporting)\/.*\.test\.ts$/;
const backendLeaf = /^src\/(grade-preview|planning|reporting)\/[^/]+\.ts$/;
const appComposition = /^ui\/src\/(App|AppRoutes|main)(\.test)?\.tsx$/;

/** Narrow selection is an allowlist of known test domains and their consumers. */
export function selectChanges(
  changes: Change[],
  importers: string[] = [],
  scopedPullRequest = false
): Selection {
  if (changes.length === 0) return fullSelection("No reliable changed files");
  const selection: Selection = {
    scoped: scopedPullRequest,
    jobs: Object.fromEntries(REGRESSION_JOBS.map((job) => [job, false])) as Record<
      RegressionJob,
      boolean
    >,
    reasons: [],
    related: [],
    nativeRelated: [],
    windowsFull: true,
    windowsRelated: []
  };
  if (scopedPullRequest) {
    selection.jobs.safety = true;
    selection.jobs.signing = true;
    selection.reasons.push("Required native PR security and credential-free signing");
  }
  selection.windowsFull = false;
  const backendChanged = scopedPullRequest && changes.some(({ path }) => backendLeaf.test(path));
  for (const change of changes) {
    const file = change.path;
    if (/^(docs\/.*\.md|[^/]+\.md)$/.test(file)) selection.reasons.push(`Documentation: ${file}`);
    else if (change.status === "D") return fullSelection(`Deleted or renamed code: ${file}`);
    else if (
      rendererLeaf.test(file) ||
      rootTest.test(file) ||
      (scopedPullRequest && backendTest.test(file)) ||
      (backendChanged && backendLeaf.test(file))
    ) {
      selection.related.push(file);
      selection.reasons.push(`Focused tests and importer coverage: ${file}`);
    } else return fullSelection(`Shared, backend, fixture, configuration or unknown path: ${file}`);
  }
  const affected = new Set(selection.related);
  for (const file of importers) {
    if (appComposition.test(file)) {
      if (scopedPullRequest && /\.test\.tsx?$/.test(file)) affected.add(file);
    } else if (!affected.has(file)) {
      if (backendChanged && file.startsWith("src/cli/")) {
        // CLI tests can launch the bundled entry in a subprocess without importing it.
        selection.jobs.root = true;
        selection.reasons.push(`CLI consumer requires root regression: ${file}`);
      } else if (
        !rendererLeaf.test(file) &&
        !rootTest.test(file) &&
        !(scopedPullRequest && backendTest.test(file)) &&
        !(backendChanged && backendLeaf.test(file))
      ) {
        return fullSelection(`Shared or unknown importer: ${file}`);
      }
      affected.add(file);
    }
  }

  if (scopedPullRequest) {
    selection.related = [...affected].filter((file) => /\.test\.tsx?$/.test(file));
    return selection;
  }

  // Vitest's related traversal runs inside each project's configuration.
  const relatedProjects = new Set(selection.related.map((file) => file.startsWith("ui/")));
  for (const file of affected) {
    if (!relatedProjects.has(file.startsWith("ui/")) && /\.test\.tsx?$/.test(file))
      selection.related.push(file);
  }
  for (const file of affected) {
    if (
      /migration|schema|course|faculty|config|auth|github|git|reconcil|managed|token|ipc|preload|security/i.test(
        file
      ) ||
      /(?:^|[/_-])terms?(?:[/_.-]|$)/i.test(file)
    ) {
      for (const job of ["migration", "apply", "grading", "safety", "signing"] as const)
        selection.jobs[job] = true;
      selection.reasons.push(`Native migration/authority boundary: ${file}`);
    }
    if (/apply|planning|execution|assignment|groups|recovery|performance|workflows/i.test(file)) {
      selection.jobs.apply = true;
      selection.jobs.safety = true;
      selection.reasons.push(`Apply/IPC boundary: ${file}`);
    }
    if (/grad|report|review-import|comment|dashboard/i.test(file)) {
      for (const job of ["grading", "safety", "signing", "apply"] as const)
        selection.jobs[job] = true;
      selection.reasons.push(`Grading and publication boundary: ${file}`);
    }
    if (/gui|workflows/i.test(file)) selection.jobs.gui = true;
  }
  return selection;
}

export function gateFailures(
  selection: Record<string, string>,
  results: Record<string, { result: string }>
): string[] {
  const failures: string[] = [];
  if (selection.windows_full !== "true" && selection.windows_full !== "false")
    failures.push("windows_full: invalid selection");
  if (selection.native_matrix !== nativeMatrix(selection.windows_full === "true"))
    failures.push("native_matrix: does not match Windows coverage");
  if (selection.windows_full === "true") {
    for (const job of ["apply", "grading", "safety", "signing", "migration"])
      if (selection[job] !== "true") failures.push(`${job}: mandatory for full Windows CI`);
    if (selection.windows !== "false") failures.push("windows: overlaps full Windows CI");
  }
  if (selection.scoped !== "true" && selection.scoped !== "false")
    failures.push("scoped: invalid selection");
  if (selection.scoped === "true")
    for (const job of ["safety", "signing"])
      if (selection[job] !== "true") failures.push(`${job}: mandatory for scoped PRs`);
  for (const job of ["select", "fast", ...REGRESSION_JOBS]) {
    const required = job === "select" || job === "fast" || selection[job] === "true";
    const result = results[job]?.result;
    if (
      (required && result !== "success") ||
      (!required && result !== "skipped" && result !== "success")
    )
      failures.push(`${job}: ${result ?? "missing"}`);
    if (
      job !== "select" &&
      job !== "fast" &&
      selection[job] !== "true" &&
      selection[job] !== "false"
    )
      failures.push(`${job}: invalid selection`);
  }
  return failures;
}

export function nativeMatrix(windows: boolean): string {
  const include = [{ runner: "macos-15", architecture: "arm64", target: "macOS arm64" }];
  if (windows)
    include.push({ runner: "windows-latest", architecture: "x64", target: "Windows x64" });
  return JSON.stringify({ include });
}
