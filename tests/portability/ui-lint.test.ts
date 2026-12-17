import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const ESLINT_ERROR = 2;
const lint = new ESLint();
const UI_TYPED_RULE = "@typescript-eslint/await-thenable";

const rendererSource = "ui/src/dashboard/DashboardDataContext.tsx";
const rendererTest = "ui/src/dashboard/DashboardPage.test.tsx";
const electronSource = "ui/electron/dashboardRunner.ts";
const electronTest = "ui/electron/assignmentApplyRunner.test.ts";

describe("UI TypeScript lint coverage", () => {
  it.each([
    [rendererSource, "./ui/tsconfig.json"],
    [rendererTest, "./ui/tsconfig.json"],
    [electronSource, "./ui/tsconfig.node.json"],
    [electronTest, "./ui/tsconfig.node.json"]
  ])("uses a TypeScript project and error-level rules for %s", async (file, project) => {
    const config = await lint.calculateConfigForFile(file);
    expect(config?.languageOptions.parserOptions).toMatchObject({ project });
    expect(config?.rules?.[UI_TYPED_RULE]).toEqual(expect.arrayContaining([ESLINT_ERROR]));
  });

  it("enforces the renderer and Electron runtime boundaries in production source", async () => {
    const [renderer, electron] = await Promise.all([
      lint.calculateConfigForFile(rendererSource),
      lint.calculateConfigForFile(electronSource)
    ]);
    expect(renderer?.rules?.["no-restricted-imports"]).toEqual(
      expect.arrayContaining([ESLINT_ERROR])
    );
    expect(renderer?.rules?.["no-restricted-globals"]).toEqual(
      expect.arrayContaining([ESLINT_ERROR])
    );
    expect(electron?.rules?.["no-restricted-globals"]).toEqual(
      expect.arrayContaining([ESLINT_ERROR])
    );
  });
});
