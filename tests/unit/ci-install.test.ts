import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const INSTALL_SCRIPT = path.resolve("scripts/ci/install-dependencies.ts");
const WINDOWS_DUGITE_PATH = String.raw`npm error path D:\a\graider\graider\node_modules\dugite`;
const MACOS_DUGITE_PATH = "npm ERR! path /private/tmp/graider ci/node_modules/dugite";
const WINDOWS_GATEWAY_ERROR = "npm error Got 504 trying to download archive, aborting...";
const MACOS_GATEWAY_ERROR = "npm ERR! Got 503 trying to download archive, aborting...";
const NON_TRANSIENT_ARCHIVE_ERROR = "npm error Got 404 trying to download archive, aborting...";
const SECOND_INSTALL_FAILURE = 2;

interface Response {
  status: number;
  stderr?: string;
}

function simulateInstall(responses: Response[], args: string[] = []) {
  const directory = mkdtempSync(path.join(tmpdir(), "graider-ci-install-"));
  const npmCli = path.join(directory, "fake-npm.cjs");
  const trace = path.join(directory, "calls.json");

  try {
    writeFileSync(
      npmCli,
      `
const fs = require("node:fs");
const { GRAIDER_INSTALL_TEST_TRACE, GRAIDER_INSTALL_TEST_RESPONSES } = process.env;
const calls = fs.existsSync(GRAIDER_INSTALL_TEST_TRACE)
  ? JSON.parse(fs.readFileSync(GRAIDER_INSTALL_TEST_TRACE, "utf8"))
  : [];
const response = JSON.parse(GRAIDER_INSTALL_TEST_RESPONSES)[calls.length];
calls.push(process.argv.slice(2));
fs.writeFileSync(GRAIDER_INSTALL_TEST_TRACE, JSON.stringify(calls));
if (response.stderr) process.stderr.write(response.stderr);
process.exitCode = response.status;
`
    );
    const result = spawnSync(process.execPath, [INSTALL_SCRIPT, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        npm_execpath: npmCli,
        GRAIDER_INSTALL_TEST_TRACE: trace,
        GRAIDER_INSTALL_TEST_RESPONSES: JSON.stringify(responses)
      }
    });
    return {
      status: result.status,
      stderr: result.stderr,
      calls: JSON.parse(readFileSync(trace, "utf8")) as string[][]
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("CI dependency installation", () => {
  it("runs a successful root clean install once", () => {
    const result = simulateInstall([{ status: 0 }]);
    expect(result).toMatchObject({ status: 0, stderr: "", calls: [["ci"]] });
  });

  it("retries the same UI clean install after a transient Windows Dugite archive error", () => {
    const result = simulateInstall(
      [
        { status: 1, stderr: `${WINDOWS_DUGITE_PATH}\r\n${WINDOWS_GATEWAY_ERROR}\r\n` },
        { status: 0 }
      ],
      ["--prefix", "ui"]
    );
    expect(result.status).toBe(0);
    expect(result.calls).toEqual([
      ["ci", "--prefix", "ui"],
      ["ci", "--prefix", "ui"]
    ]);
    expect(result.stderr).toContain(WINDOWS_GATEWAY_ERROR);
    expect(result.stderr).toContain("Retrying npm ci once.");
  });

  it("preserves the failed exit code after one retry on macOS", () => {
    const stderr = `${MACOS_DUGITE_PATH}\n${MACOS_GATEWAY_ERROR}\n`;
    const result = simulateInstall([
      { status: 1, stderr },
      { status: SECOND_INSTALL_FAILURE, stderr }
    ]);
    expect(result.calls).toEqual([["ci"], ["ci"]]);
    expect(result.status).toBe(SECOND_INSTALL_FAILURE);
  });

  it.each([
    [WINDOWS_DUGITE_PATH, NON_TRANSIENT_ARCHIVE_ERROR],
    ["npm error path /tmp/graider/node_modules/another-package", WINDOWS_GATEWAY_ERROR],
    [WINDOWS_DUGITE_PATH, "npm error downloaded archive checksum mismatch"]
  ])("keeps other setup failures fatal without retry", (packagePath, message) => {
    const result = simulateInstall([{ status: 1, stderr: `${packagePath}\n${message}\n` }]);
    expect(result.calls).toEqual([["ci"]]);
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain("Retrying npm ci once.");
  });
});
