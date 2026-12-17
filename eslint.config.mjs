import { builtinModules } from "node:module";
import js from "@eslint/js";
import tseslint from "typescript-eslint";

const rendererFiles = "ui/src/**/*.{ts,tsx}";
const electronFiles = "ui/electron/**/*.ts";
const uiTypeScriptFiles = [rendererFiles, electronFiles];
const rendererRuntimeMessage = "Access native and GitHub services through the preload API.";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "coverage/**",
      "ui/dist/**",
      "ui/dist-electron/**",
      "ui/dist-graider-cli/**",
      "ui/dist-release/**",
      "ui/release/**",
      "release/**",
      "ui/node_modules/**"
    ]
  },

  {
    ...js.configs.recommended,
    ignores: uiTypeScriptFiles
  },

  {
    files: ["src/**/*.ts", "tests/**/*.ts", "scripts/**/*.ts", "vitest.config.ts"],
    extends: [...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    rules: {
      "@typescript-eslint/consistent-type-definitions": ["error", "interface"],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-magic-numbers": [
        "error",
        {
          ignore: [0, 1, 2, 3, 4, 5],
          ignoreEnums: true,
          ignoreReadonlyClassProperties: true
        }
      ]
    }
  },

  {
    files: uiTypeScriptFiles,
    extends: [tseslint.configs.base],
    languageOptions: {
      parserOptions: { tsconfigRootDir: import.meta.dirname }
    },
    rules: {
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/no-array-delete": "error",
      "@typescript-eslint/no-for-in-array": "error",
      "@typescript-eslint/no-implied-eval": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error"
    }
  },

  {
    files: [rendererFiles],
    languageOptions: {
      parserOptions: { project: "./ui/tsconfig.json" }
    }
  },

  {
    files: [electronFiles],
    languageOptions: {
      parserOptions: { project: "./ui/tsconfig.node.json" }
    }
  },

  {
    files: [rendererFiles],
    ignores: ["ui/src/**/*.test.{ts,tsx}", "ui/src/test/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...builtinModules, "electron", "dugite"].map((name) => ({
            name,
            message: rendererRuntimeMessage
          })),
          patterns: [{ group: ["node:*", "@octokit/*"], message: rendererRuntimeMessage }]
        }
      ],
      "no-restricted-globals": [
        "error",
        {
          globals: ["Buffer", "process", "require", "module", "exports", "__dirname", "__filename"],
          checkGlobalObject: true
        }
      ]
    }
  },

  {
    files: [electronFiles],
    ignores: ["ui/electron/**/*.test.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          globals: ["window", "document", "localStorage", "sessionStorage"],
          checkGlobalObject: true
        }
      ]
    }
  },

  {
    files: ["*.js", "*.mjs", "*.cjs", "eslint.config.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
    rules: {}
  },

  {
    files: [
      "ui/scripts/package-win.cjs",
      "ui/scripts/package-win-installer-test.cjs",
      "ui/scripts/package-git-proof.cjs",
      "ui/scripts/run-packaged-dugite-proof.cjs",
      "ui/scripts/verify-packaged-dugite.cjs"
    ],
    languageOptions: {
      sourceType: "commonjs",
      globals: {
        __dirname: "readonly",
        Buffer: "readonly",
        process: "readonly",
        URL: "readonly"
      }
    }
  },

  {
    files: ["tools/ui-snapshots/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: { process: "readonly", console: "readonly", setTimeout: "readonly" }
    }
  },

  {
    files: ["tools/ui-snapshots/*.mjs"],
    languageOptions: {
      globals: { process: "readonly", console: "readonly" }
    }
  }
);
