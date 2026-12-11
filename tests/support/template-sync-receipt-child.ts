import { readFileSync, writeFileSync } from "node:fs";
import { attempt, setup, type Fixture } from "./template-sync-receipt-fixture.js";

const CRASH_EXIT_CODE = 86;
const [fixturePath, boundary] = process.argv.slice(2);
if (fixturePath === undefined) throw new Error("Synthetic fixture path required.");
const fixture =
  boundary === "setup" ? await setup() : (JSON.parse(readFileSync(fixturePath, "utf8")) as Fixture);
if (boundary === "setup") {
  writeFileSync(fixturePath, JSON.stringify(fixture));
  process.stdout.write(JSON.stringify(fixture));
} else {
  const crash = (): never => process.exit(CRASH_EXIT_CODE);
  const commands: string[][] = [];
  const result = await attempt(fixture, boundary === "checkpoint_failed", fixture.target, {
    commands,
    ...(boundary === "prepared" ? { onPrepared: crash } : {}),
    ...(boundary === "pushed" ? { afterPush: crash } : {}),
    ...(boundary === "checkpointed" ? { afterCheckpoint: crash } : {})
  });
  if (boundary === "run") process.stdout.write(JSON.stringify({ status: result.status }));
  if (boundary === "checkpoint_failed" || boundary === "observed_run")
    process.stdout.write(JSON.stringify({ status: result.status, commands }));
}
