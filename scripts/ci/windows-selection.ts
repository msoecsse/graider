import { readFileSync } from "node:fs";
import ts from "typescript";

const testFile = /^(?:tests\/(?!live\/)|ui\/(?:src|electron)\/).*\.test\.tsx?$/u;
const sourceFile = /^(?:src|scripts|ui\/(?:src|electron|scripts))\/.*\.(?:tsx?|[cm]?js|css)$/u;
const nativeModule =
  /^(?:(?:node:)?(?:fs|path|child_process|os|worker_threads)|electron|electron-builder|dugite|cross-spawn|execa|glob|fast-glob)(?:\/|$)/u;
const nativeDirectory = /^(?:src\/git|tests\/cli|ui\/(?:electron|scripts))\//u;
const windowsBehavior = /\b(?:win32|WIN32|Windows_NT|process\.platform)\b/u;
const packagingFile =
  /^(?:ui\/(?:electron-builder[^/]*\.[cm]?js|scripts\/(?:package-(?:win|git-proof)|[^/]*packaged-dugite)[^/]*\.[cm]?js)|\.github\/workflows\/(?:windows-(?:installer-test|preview-build)|bundled-git-proof)\.yml)$/u;
const packagingTests = [
  "ui/electron/packagingConfig.test.ts",
  "ui/electron/packagingTar.test.ts",
  "ui/electron/windowsInstallerConfig.test.ts"
];

interface Impact {
  tests: string[];
  reason: string;
}

export function runtimeSpecifiers(source: ts.SourceFile): Set<string> {
  const imports = new Set<string>();
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const namedOnlyTypes =
        bindings !== undefined &&
        ts.isNamedImports(bindings) &&
        bindings.elements.length > 0 &&
        bindings.elements.every((element) => element.isTypeOnly);
      if (clause?.phaseModifier !== ts.SyntaxKind.TypeKeyword && (clause?.name || !namedOnlyTypes))
        addLiteral(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      const namedOnlyTypes =
        clause !== undefined &&
        ts.isNamedExports(clause) &&
        clause.elements.length > 0 &&
        clause.elements.every((element) => element.isTypeOnly);
      if (!node.isTypeOnly && !namedOnlyTypes) addLiteral(node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      addLiteral(node.moduleReference.expression);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      addLiteral(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }
  function addLiteral(node: ts.Node | undefined): void {
    if (node && ts.isStringLiteralLike(node)) imports.add(node.text);
  }
  visit(source);
  return imports;
}

export function canTraceWindowsImpact(file: string): boolean {
  return sourceFile.test(file) || testFile.test(file) || packagingFile.test(file);
}

export function windowsImpact(
  changes: string[],
  importers: ReadonlyMap<string, ReadonlySet<string>>,
  dependencies: ReadonlyMap<string, readonly string[]>
): Impact | undefined {
  const affected = new Set<string>();
  const evidence = new Set<string>();
  const directEvidence = new Map<string, boolean>();
  for (const file of changes) {
    if (packagingFile.test(file)) {
      packagingTests.forEach((test) => affected.add(test));
      evidence.add(file);
    } else {
      const tests = [file, ...(importers.get(file) ?? [])].filter((path) => testFile.test(path));
      if (tests.length === 0) return undefined;
      const boundary = nativeDependency(file, dependencies, directEvidence);
      if (boundary) {
        tests.forEach((test) => affected.add(test));
        evidence.add(boundary);
      } else {
        for (const test of tests) {
          const testBoundary = nativeDependency(test, dependencies, directEvidence);
          if (testBoundary) {
            affected.add(test);
            evidence.add(testBoundary);
          }
        }
      }
    }
  }
  return {
    tests: [...affected].sort(),
    reason:
      evidence.size > 0
        ? `Windows-sensitive changes or test consumers: ${[...evidence].join(", ")}`
        : "Verified changed files and their test consumers have no Windows-specific boundary"
  };
}

function nativeDependency(
  entry: string,
  dependencies: ReadonlyMap<string, readonly string[]>,
  directEvidence: Map<string, boolean>
): string | undefined {
  const renderer = entry.startsWith("ui/src/");
  const pending = new Set([entry]);
  for (const file of pending) {
    // Renderer code can import IPC types. Production renderer trust tests enforce
    // that it reaches privileged services through preload.
    if (!renderer || !file.startsWith("ui/electron/")) {
      let native = directEvidence.get(file);
      if (native === undefined) {
        native = nativeDirectory.test(file) || readsNativeBoundary(file);
        directEvidence.set(file, native);
      }
      if (native) return file;
      for (const dependency of dependencies.get(file) ?? []) pending.add(dependency);
    }
  }
  return undefined;
}

function readsNativeBoundary(file: string): boolean {
  if (!sourceFile.test(file) && !testFile.test(file) && !file.startsWith("tests/")) return false;
  const source = readFileSync(file, "utf8");
  return (
    windowsBehavior.test(source) ||
    [...runtimeSpecifiers(ts.createSourceFile(file, source, ts.ScriptTarget.Latest))].some(
      (specifier) => nativeModule.test(specifier)
    )
  );
}
