// @vitest-environment node
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

interface ArchiveExtractionOptions {
  readonly cwd: string;
  readonly strip: number;
}

const uiRequire = createRequire(path.join(process.cwd(), "package.json"));

it("archives and extracts app files and streams native headers using the resolved packaging libraries", async () => {
  const builderRequire = createRequire(uiRequire.resolve("app-builder-lib/package.json"));
  const rebuildRequire = createRequire(builderRequire.resolve("@electron/rebuild"));
  const gypRequire = createRequire(rebuildRequire.resolve("node-gyp/package.json"));
  const builderTar = builderRequire("tar") as {
    create(
      options: { file: string; cwd: string; portable: boolean; prefix: string },
      files: string[]
    ): Promise<void>;
    extract(options: ArchiveExtractionOptions & { file: string }): Promise<void>;
  };
  const gypTar = gypRequire("tar") as {
    extract(
      options: ArchiveExtractionOptions & {
        input: AsyncIterable<Uint8Array>;
        filter: (entryPath: string) => boolean;
      }
    ): Promise<void>;
  };
  const root = await mkdtemp(path.join(tmpdir(), "graider packaging tar-"));
  try {
    const source = path.join(root, "source");
    const unpacked = path.join(root, "unpacked");
    const headers = path.join(root, "headers");
    const archive = path.join(root, "fixture.tar");
    await Promise.all([mkdir(source), mkdir(unpacked), mkdir(headers)]);
    await writeFile(path.join(source, "fixture.h"), "#define FIXTURE_VERSION 1\n");
    await writeFile(path.join(source, "README.txt"), "Synthetic package fixture.\n");
    await builderTar.create({ file: archive, cwd: source, portable: true, prefix: "package" }, [
      "."
    ]);

    await builderTar.extract({ file: archive, cwd: unpacked, strip: 1 });
    expect(await readFile(path.join(unpacked, "README.txt"), "utf8")).toBe(
      "Synthetic package fixture.\n"
    );

    const input = createReadStream(archive);
    try {
      await gypTar.extract({
        input,
        cwd: headers,
        strip: 1,
        filter: (entryPath) => entryPath.endsWith(".h")
      });
    } finally {
      input.destroy();
    }
    expect(await readFile(path.join(headers, "fixture.h"), "utf8")).toBe(
      "#define FIXTURE_VERSION 1\n"
    );
    await expect(readFile(path.join(headers, "README.txt"), "utf8")).rejects.toMatchObject({
      code: "ENOENT"
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
