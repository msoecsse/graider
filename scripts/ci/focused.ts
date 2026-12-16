import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { matchingNativeTests, parseNativeArguments, readNativeScript } from "./native-tests.js";
import type { Selection } from "./selection.js";

const VITEST = "node_modules/vitest/vitest.mjs";
const WORKER_LIMIT = "--maxWorkers=2";

function readSelection(): Selection {
  const selectionFile =
    process.env.CI_SELECTION_PATH ??
    (process.env.RUNNER_TEMP
      ? path.join(process.env.RUNNER_TEMP, "ci-selection", "ci-selection.json")
      : "ci-selection.json");
  return JSON.parse(readFileSync(selectionFile, "utf8")) as Selection;
}

function runVitest(cwd: string, arguments_: string[]): void {
  const result = spawnSync(process.execPath, [VITEST, ...arguments_], { cwd, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function runNative(mode: string, args: string[]): void {
  const [script] = args;
  if (mode === "--native-script" && (!script || args.length !== 1))
    throw new Error("Expected a single native npm script");
  const { options, filters } =
    mode === "--native-script" && script
      ? readNativeScript("package.json", script)
      : parseNativeArguments(args);
  const nativeMode = process.env.CI_SCOPED_NATIVE;
  if (nativeMode !== "true" && nativeMode !== "false")
    throw new Error("Missing native CI selection mode");
  const scoped = nativeMode === "true";
  const project = path.basename(process.cwd()) === "ui" ? "ui" : "root";
  const selection = scoped ? readSelection() : undefined;
  if (scoped && selection?.scoped !== true) throw new Error("Missing scoped CI selection");
  const inputs = selection
    ? matchingNativeTests(selection.nativeRelated, project, filters)
    : filters;
  if (inputs.length > 0) {
    console.log(`Running native Vitest files or filters: ${inputs.join(", ")}`);
    runVitest(".", ["run", ...options, ...inputs]);
  } else {
    console.log("No affected tests in this native step.");
  }
}

function runFocused(): void {
  const selection = readSelection();
  for (const ui of [false, true]) {
    const files = selection.related.filter((file) => file.startsWith("ui/") === ui);
    if (files.length > 0) {
      const cwd = ui ? "ui" : ".";
      const local = files.map((file) => (ui ? file.slice("ui/".length) : file));
      const tests = local.filter((file) => /\.test\.tsx?$/.test(file));
      const sources = local.filter((file) => !/\.test\.tsx?$/.test(file));
      for (const [inputs, args] of [
        [tests, ["run"]],
        [sources, ["related", "--run"]]
      ] as const) {
        if (inputs.length > 0) runVitest(cwd, [...args, WORKER_LIMIT, ...inputs]);
      }
    }
  }
}

const [, , mode, ...args] = process.argv;
if (mode === "--native" || mode === "--native-script") runNative(mode, args);
else runFocused();
