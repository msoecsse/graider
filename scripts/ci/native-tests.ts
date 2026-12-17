import { readFileSync } from "node:fs";
import { parse } from "yaml";

export const SCOPED_NATIVE_JOBS = ["apply", "grading", "safety", "migration"] as const;
export type ScopedNativeJob = (typeof SCOPED_NATIVE_JOBS)[number];

interface TestCommand {
  options: string[];
  filters: string[];
}
interface NativeStep {
  name?: string;
  run?: string;
  "working-directory"?: string;
  env?: Record<string, string>;
}
interface NativeTestGroup {
  project: "root" | "ui";
  command: TestCommand;
  environment: Record<string, string>;
}

const VITEST_PREFIX = "vitest run ";
const WRAPPER =
  /^node --import tsx (?:\.\.\/)?scripts\/ci\/focused\.ts (--native(?:-script)?) (.+)$/u;

export function parseNativeArguments(args: string[]): TestCommand {
  const options = args.filter((argument) => argument.startsWith("-"));
  const filters = args.filter((argument) => !argument.startsWith("-"));
  if (
    filters.length === 0 ||
    filters.some((filter) => !/^(?:electron|src|tests)\/[a-z\d/_.-]+$/iu.test(filter)) ||
    options.some((option) => !/^--(?:maxWorkers=\d+|silent=false)$/u.test(option))
  )
    throw new Error("Unrecognized native Vitest arguments");
  return { options, filters };
}

export function readNativeScript(packageFile: string | URL, script: string): TestCommand {
  const manifest = JSON.parse(readFileSync(packageFile, "utf8")) as {
    scripts?: Record<string, string>;
  };
  const command = manifest.scripts?.[script];
  if (!command?.startsWith(VITEST_PREFIX))
    throw new Error(`Unrecognized native Vitest script: ${script}`);
  return parseNativeArguments(command.slice(VITEST_PREFIX.length).split(/\s+/u));
}

export function matchingNativeTests(
  tests: string[],
  project: NativeTestGroup["project"],
  filters: string[]
): string[] {
  return tests
    .filter((file) => file.startsWith("ui/") === (project === "ui"))
    .map((file) => (project === "ui" ? file.slice("ui/".length) : file))
    .filter((file) => filters.some((filter) => file.includes(filter)));
}

function readGroups(job: ScopedNativeJob, steps: NativeStep[]): NativeTestGroup[] {
  const groups: NativeTestGroup[] = [];
  for (const step of steps) {
    if (step.run?.includes("scripts/ci/focused.ts --native")) {
      const [, mode, args] = WRAPPER.exec(step.run) ?? [];
      const directory = step["working-directory"];
      if (!args || (directory !== undefined && directory !== "ui"))
        throw new Error("Unrecognized native CI test step");
      const project = directory === "ui" ? "ui" : "root";
      const command =
        mode === "--native-script"
          ? readNativeScript(
              new URL(
                project === "ui" ? "../../ui/package.json" : "../../package.json",
                import.meta.url
              ),
              args
            )
          : parseNativeArguments(args.split(/\s+/u));
      groups.push({ project, command, environment: step.env ?? {} });
    } else if (
      /(?:vitest run|npm run test:)/u.test(step.run ?? "") &&
      !(job === "safety" && step.name === "Mandatory native credential and IPC mutation checks") &&
      !(job === "migration" && step.run === "npm run test:migration")
    ) {
      throw new Error(`Unclassified native test step in ${job}`);
    }
  }
  if (groups.length === 0) throw new Error("Missing native test steps");
  return groups;
}

export function nativeTestGroups(): Record<ScopedNativeJob, NativeTestGroup[]> {
  const workflow = parse(
    readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")
  ) as {
    jobs: Record<ScopedNativeJob, { steps: NativeStep[] }>;
  };
  return Object.fromEntries(
    SCOPED_NATIVE_JOBS.map((job) => [job, readGroups(job, workflow.jobs[job].steps)])
  ) as Record<ScopedNativeJob, NativeTestGroup[]>;
}

export function nativeJobsForTests(tests: string[]): ScopedNativeJob[] {
  const groups = nativeTestGroups();
  return SCOPED_NATIVE_JOBS.filter((job) =>
    groups[job].some(
      ({ project, command }) => matchingNativeTests(tests, project, command.filters).length > 0
    )
  );
}
