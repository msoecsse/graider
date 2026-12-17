import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { nativeJobsForTests } from "./native-tests.js";
import {
  fullSelection,
  nativeMatrix,
  parseChanges,
  selectChanges,
  type Selection
} from "./selection.js";
import { canTraceWindowsImpact, runtimeSpecifiers, windowsImpact } from "./windows-selection.js";

interface Event {
  number?: number;
  pull_request?: { base: { ref: string; sha: string }; head: { ref: string; sha: string } };
  inputs?: { full_regression?: boolean | string };
}

const eventName = process.env.GITHUB_EVENT_NAME;
const ref = process.env.GITHUB_REF ?? "";
const head = process.env.GITHUB_SHA ?? "";
const DEVELOPMENT_BRANCH = "remote-course-v2";
const MAX_DIFF_BYTES = 67_108_864;
const git = (...args: string[]): string =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: MAX_DIFF_BYTES });
const shaPattern = /^[a-f0-9]{40}$/;
const isReleaseBranch = (branch: string): boolean =>
  branch === "master" || branch.startsWith("release/");

function comparisonBase(event: Event): string {
  if (!shaPattern.test(head) || git("rev-parse", "HEAD").trim() !== head)
    throw new Error("Checkout does not match the workflow SHA");
  git("diff", "--quiet", "HEAD", "--");

  if (eventName === "pull_request") {
    const pr = event.pull_request;
    if (
      !pr ||
      !Number.isSafeInteger(event.number) ||
      ref !== `refs/pull/${String(event.number)}/merge` ||
      !shaPattern.test(pr.base.sha) ||
      !shaPattern.test(pr.head.sha) ||
      git("show", "-s", "--format=%P", head).trim() !== `${pr.base.sha} ${pr.head.sha}`
    )
      throw new Error("PR merge parents do not match the event base and head");
    return pr.base.sha;
  }

  const base = process.env.CI_BASE_SHA ?? "";
  if (!shaPattern.test(base) || /^0+$/.test(base)) throw new Error("Missing comparison SHA");
  git("merge-base", "--is-ancestor", base, head);
  return base;
}

function hasUntraceableImport(node: ts.Node): boolean {
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const target = node.arguments[0];
    if (!target || !ts.isStringLiteralLike(target)) return true;
  }
  return ts.forEachChild(node, hasUntraceableImport) ?? false;
}

function transitiveImporters(changed: string[]): {
  importerSets: Map<string, Set<string>>;
  dependencies: Map<string, string[]>;
  opaqueTests: string[];
  cliTests: string[];
} {
  const files = git(
    "ls-files",
    "-z",
    "ui/src",
    "ui/electron",
    "ui/scripts",
    "src",
    "tests",
    "scripts"
  )
    .split("\0")
    .filter((file) => /\.(tsx?|[cm]?js|css)$/.test(file));
  const trackedFiles = new Set(files);
  const reverse = new Map<string, string[]>();
  const dependencies = new Map<string, string[]>();
  const opaqueTests: string[] = [];
  const sourceChanged = changed.some((file) => !/\.test\.tsx?$/.test(file));
  const options: ts.CompilerOptions = {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    jsx: ts.JsxEmit.Preserve
  };
  const cache = ts.createModuleResolutionCache(process.cwd(), (file) => file, options);
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const css = file.endsWith(".css");
    const syntax = css ? undefined : ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
    if (
      syntax &&
      /^(src\/|tests\/|ui\/(src|electron|scripts)\/)/.test(file) &&
      source.includes("import") &&
      hasUntraceableImport(syntax)
    ) {
      if (/\.test\.tsx?$/.test(file) && !file.startsWith("ui/src/")) {
        // Include opaque test consumers when the change can affect production imports.
        if (sourceChanged) opaqueTests.push(file);
      } else {
        const domain = file.startsWith("ui/src/") ? "renderer" : "backend";
        throw new Error(`Untraceable ${domain} import: ${file}`);
      }
    }

    const imports = css
      ? [...source.matchAll(/@import\s+(?:url\(\s*)?(?:["']([^"']+)["']|([^\s;)]+))/g)].map(
          (match) => match[1] ?? match[2] ?? ""
        )
      : ts.preProcessFile(source, true, true).importedFiles.map((imported) => imported.fileName);
    const runtime = syntax ? runtimeSpecifiers(syntax) : new Set(imports);
    // Electron bridge entry points are read by the build through literal import.meta.url paths.
    const entries = source.matchAll(/new URL\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url/g);
    for (const [, entry] of entries) {
      if (entry) {
        imports.push(entry);
        runtime.add(entry);
      }
    }
    for (const imported of imports) {
      if (imported.startsWith(".") || css) {
        const resolved = ts.resolveModuleName(imported, path.resolve(file), options, ts.sys, cache)
          .resolvedModule?.resolvedFileName;
        const dependency = resolved
          ? path.relative(process.cwd(), resolved).split(path.sep).join("/")
          : path.posix.normalize(path.posix.join(path.posix.dirname(file), imported));
        const importers = reverse.get(dependency);
        if (importers) importers.push(file);
        else reverse.set(dependency, [file]);
        if (trackedFiles.has(dependency) && runtime.has(imported)) {
          const importsFromFile = dependencies.get(file);
          if (importsFromFile) importsFromFile.push(dependency);
          else dependencies.set(file, [dependency]);
        }
      }
    }
  }
  const importerSets = new Map<string, Set<string>>();
  for (const source of changed) {
    const impacted = new Set([source]);
    for (const file of impacted)
      for (const importer of reverse.get(file) ?? []) impacted.add(importer);
    impacted.delete(source);
    importerSets.set(source, impacted);
  }
  return {
    importerSets,
    dependencies,
    opaqueTests,
    cliTests: files.filter((file) => /^tests\/cli\/.*\.test\.ts$/.test(file))
  };
}

function determineSelection(event: Event): Selection {
  const pr = event.pull_request;
  const scopedPullRequest =
    eventName === "pull_request" &&
    pr?.base.ref === DEVELOPMENT_BRANCH &&
    !isReleaseBranch(pr.head.ref);
  const manualInput = event.inputs?.full_regression;
  const fullDispatch =
    eventName === "workflow_dispatch" && manualInput !== false && manualInput !== "false";
  if (
    (eventName !== "push" && eventName !== "workflow_dispatch" && !scopedPullRequest) ||
    isReleaseBranch(ref.replace(/^refs\/heads\//, "")) ||
    fullDispatch
  )
    return fullSelection("Comprehensive release, non-development PR or explicit regression");

  const base = comparisonBase(event);
  const changes = parseChanges(
    git("diff", "--no-renames", "--name-status", "-z", base, head, "--")
  );
  let selection = selectChanges(changes, [], scopedPullRequest);
  const trackedChanges = changes
    .map((change) => change.path)
    .filter((file) => !/^(docs\/.*\.md|[^/]+\.md)$/.test(file));
  const development = eventName !== "pull_request" || scopedPullRequest;
  const canCheckWindows =
    development &&
    trackedChanges.length > 0 &&
    trackedChanges.every(canTraceWindowsImpact) &&
    changes.every(({ status }) => status !== "D");
  if (
    canCheckWindows ||
    (selection.scoped && trackedChanges.length > 0) ||
    selection.related.length > 0
  ) {
    const { importerSets, dependencies, opaqueTests, cliTests } =
      transitiveImporters(trackedChanges);
    const importers = [...new Set([...importerSets.values()].flatMap((files) => [...files]))];
    selection = selectChanges(changes, importers, scopedPullRequest);
    if (selection.scoped) {
      const uncovered = [...importerSets].find(
        ([source, consumers]) =>
          !/\.test\.tsx?$/.test(source) &&
          ![...consumers].some((file) => /\.test\.tsx?$/.test(file) || file.startsWith("src/cli/"))
      );
      if (uncovered) return fullSelection(`No identifiable tests for source: ${uncovered[0]}`);
      selection.related = [...new Set([...selection.related, ...opaqueTests])];
      if (opaqueTests.length > 0) selection.reasons.push("Included tests with computed imports");
      const nativeTests = selection.jobs.root
        ? [...selection.related, ...cliTests]
        : selection.related;
      for (const job of nativeJobsForTests(nativeTests)) {
        selection.jobs[job] = true;
        selection.reasons.push(`Affected tests are in the ${job} native suite`);
      }
      selection.nativeRelated = nativeTests;
    } else {
      for (const file of opaqueTests) {
        const project = file.startsWith("ui/") ? "ui" : "root";
        if (!selection.jobs[project]) {
          selection.jobs[project] = true;
          selection.reasons.push(`Computed test imports require ${project} regression`);
        }
      }
    }
    if (canCheckWindows) {
      const impact = windowsImpact(trackedChanges, importerSets, dependencies);
      if (impact) {
        selection.windowsFull = false;
        selection.windowsRelated = impact.tests;
        selection.jobs.windows = impact.tests.length > 0;
        selection.reasons.push(impact.reason);
      } else {
        selection.windowsFull = true;
        selection.scoped = false;
        for (const job of ["apply", "grading", "safety", "signing", "migration"] as const)
          selection.jobs[job] = true;
        selection.reasons.push("Incomplete Windows impact evidence requires full native coverage");
      }
    }
  }
  selection.reasons.unshift(`Comparison: ${base}..${head}`);
  return selection;
}

let selection: Selection;
try {
  selection = determineSelection(
    JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8")) as Event
  );
} catch (error) {
  selection = fullSelection(
    `Change detection failed: ${error instanceof Error ? error.message : "unknown error"}`
  );
}
writeFileSync("ci-selection.json", JSON.stringify(selection));
const output = process.env.GITHUB_OUTPUT;
if (output) {
  appendFileSync(output, `scoped=${String(selection.scoped)}\n`);
  appendFileSync(output, `windows_full=${String(selection.windowsFull)}\n`);
  appendFileSync(output, `native_matrix=${nativeMatrix(selection.windowsFull)}\n`);
  for (const [job, enabled] of Object.entries(selection.jobs))
    appendFileSync(output, `${job}=${String(enabled)}\n`);
}
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `## CI selection\n\nSelected: ${
      Object.entries(selection.jobs)
        .filter(([, enabled]) => enabled)
        .map(([job]) => job)
        .join(", ") || "fast feedback only"
    }\n\n${selection.reasons.map((reason) => `- ${reason.replaceAll("\n", " ")}`).join("\n")}\n`
  );
console.log(JSON.stringify(selection, null, 2));
