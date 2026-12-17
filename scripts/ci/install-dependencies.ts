import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const STDERR_TAIL_LENGTH = 32_768;
const DUGITE_RETRY_DELAY_MS = 1_000;
const DUGITE_INSTALL_PATH = /^npm (?:error|ERR!) path .*[/\\]node_modules[/\\]dugite\s*$/imu;
const TRANSIENT_ARCHIVE_ERROR =
  /^npm (?:error|ERR!) Got (?:502|503|504) trying to download archive, aborting\.\.\.\s*$/imu;

interface InstallResult {
  exitCode: number;
  stderr: string;
}

async function install(npmCli: string, args: string[]): Promise<InstallResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npmCli, "ci", ...args], {
      stdio: ["inherit", "pipe", "pipe"]
    });
    let stderr = "";

    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      process.stderr.write(chunk);
      stderr = (stderr + chunk).slice(-STDERR_TAIL_LENGTH);
    });
    child.once("error", reject);
    child.once("close", (exitCode) => {
      resolve({ exitCode: exitCode ?? 1, stderr });
    });
  });
}

const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run CI dependency setup through npm.");

const args = process.argv.slice(2);
let result = await install(npmCli, args);
if (
  result.exitCode !== 0 &&
  DUGITE_INSTALL_PATH.test(result.stderr) &&
  TRANSIENT_ARCHIVE_ERROR.test(result.stderr)
) {
  console.error("Dugite archive download returned a transient server error. Retrying npm ci once.");
  await delay(DUGITE_RETRY_DELAY_MS);
  result = await install(npmCli, args);
}
process.exitCode = result.exitCode;
