// @vitest-environment node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePath, resolveConfig } from "vite";
import { expect, it } from "vitest";

const uiRoot = fileURLToPath(new URL("..", import.meta.url));

it("keeps the Vite development server on loopback with explicit filesystem roots", async () => {
  const config = await resolveConfig(
    { root: uiRoot, configFile: path.join(uiRoot, "vite.config.ts") },
    "serve"
  );

  expect(config.server.host).toBe("127.0.0.1");
  expect(config.server.strictPort).toBe(true);
  expect(config.server.fs.strict).toBe(true);
  expect(config.server.fs.allow).toEqual([
    normalizePath(path.resolve(uiRoot)),
    normalizePath(path.resolve(uiRoot, "../src/diagnostics")),
    normalizePath(path.resolve(uiRoot, "../src/io")),
    normalizePath(path.resolve(uiRoot, "../src/roster"))
  ]);
});
