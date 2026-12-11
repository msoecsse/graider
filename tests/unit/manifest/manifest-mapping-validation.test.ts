import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import {
  loadManifest,
  parseManifest,
  rawManifestSchema
} from "../../../src/manifest/manifest-loader.js";
import { normalizeManifestRepositories } from "../../../src/manifest/repository-targets.js";

const MANIFEST_PATH = "manifest.yml";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const legacy = () =>
  rawManifestSchema.parse(
    parse(fs.readFileSync("tests/fixtures/manifest/valid-manifest/manifest.yml", "utf8")) as unknown
  );

const grouped = () => ({
  schema_version: 2,
  repository_mode: "group",
  targets: [
    {
      target_id: "team-1",
      mode: "group",
      group_id: "team-1",
      repository_name: "lab-team-1",
      html_url: "https://github.com/example/lab-team-1",
      clone_url: "https://github.com/example/lab-team-1.git",
      section_ids: ["001", "002"],
      student_ids: ["ada", "bea"],
      github_usernames: ["ada-gh", "bea-gh"],
      diagnostics: []
    }
  ],
  student_mappings: ["ada", "bea"].map((student) => ({
    student_id: student,
    github_username: `${student}-gh`,
    target_id: "team-1",
    repository_name: "lab-team-1",
    html_url: "https://github.com/example/lab-team-1",
    clone_url: "https://github.com/example/lab-team-1.git"
  })),
  diagnostics: []
});

const first = <T>(items: T[]): T => {
  const item = items[0];
  if (item === undefined) throw new Error("Fixture must have an item.");
  return item;
};

const expectInvalid = (value: unknown, code: string): void => {
  const result = parseManifest(stringify(value), MANIFEST_PATH);
  expect(result.status).toBe("failure");
  expect(result.manifest).toBeUndefined();
  expect(result.errors).toEqual([expect.objectContaining({ code })]);
};

describe("manifest student mapping validation", () => {
  it.each(["student ID", "GitHub username", "GitHub username casing"])(
    "rejects ambiguous v1 %s before normalization can choose a repository",
    (identity) => {
      const value = legacy();
      const original = first(value.repositories);
      value.repositories.push({
        ...original,
        student_id: identity === "student ID" ? original.student_id : "another-student",
        github_username:
          identity === "student ID"
            ? "other-gh"
            : identity === "GitHub username casing"
              ? original.github_username.toUpperCase()
              : original.github_username,
        repository: {
          ...original.repository,
          name: "wrong-repo",
          full_name: "example-org/wrong-repo"
        }
      });
      expectInvalid(value, "invalid_manifest_repository_record");
    }
  );

  const contradictions: [string, (value: ReturnType<typeof grouped>) => void][] = [
    [
      "unknown target",
      (v) => {
        first(v.student_mappings).target_id = "missing";
      }
    ],
    [
      "duplicate target",
      (v) => {
        v.targets.push({ ...first(v.targets) });
      }
    ],
    [
      "duplicate mapping",
      (v) => {
        v.student_mappings.push({ ...first(v.student_mappings) });
      }
    ],
    [
      "wrong repository",
      (v) => {
        first(v.student_mappings).repository_name = "wrong-repo";
      }
    ],
    [
      "wrong HTML repository URL",
      (v) => {
        first(v.student_mappings).html_url = "https://github.com/other/wrong";
      }
    ],
    [
      "wrong clone repository URL",
      (v) => {
        first(v.student_mappings).clone_url = "https://github.com/other/wrong.git";
      }
    ],
    [
      "student outside target",
      (v) => {
        first(v.student_mappings).student_id = "outsider";
      }
    ],
    [
      "wrong GitHub account",
      (v) => {
        first(v.student_mappings).github_username = "other-gh";
      }
    ],
    [
      "swapped member accounts",
      (v) => {
        first(v.targets).github_usernames.reverse();
      }
    ],
    [
      "missing member account",
      (v) => {
        first(v.targets).github_usernames.pop();
      }
    ],
    [
      "duplicate target student",
      (v) => {
        first(v.targets).student_ids[1] = "ada";
      }
    ],
    [
      "duplicate account with different casing",
      (v) => {
        first(v.targets).github_usernames[1] = "ADA-GH";
      }
    ],
    [
      "student in multiple targets",
      (v) => {
        v.targets.push({ ...first(v.targets), target_id: "team-2", repository_name: "lab-team-2" });
      }
    ],
    [
      "individual target with multiple students",
      (v) => {
        v.repository_mode = "individual";
        first(v.targets).mode = "individual";
      }
    ],
    [
      "mode contradicting assignment mode",
      (v) => {
        v.repository_mode = "individual";
      }
    ],
    [
      "blank student identity",
      (v) => {
        first(v.student_mappings).student_id = " ";
        first(v.targets).student_ids[0] = " ";
      }
    ],
    [
      "blank GitHub identity",
      (v) => {
        first(v.student_mappings).github_username = " ";
        first(v.targets).github_usernames[0] = " ";
      }
    ],
    [
      "blank repository identity",
      (v) => {
        first(v.student_mappings).repository_name = " ";
        first(v.targets).repository_name = " ";
      }
    ]
  ];
  it.each(contradictions)("rejects v2 %s without inventing a mapping", (_name, change) => {
    const value = grouped();
    change(value);
    expectInvalid(value, "invalid_manifest");
  });

  it("preserves a shared group repository with multiple sections and paired identities", () => {
    const value = grouped();
    const loaded = parseManifest(stringify(value), MANIFEST_PATH);
    expect(loaded.status).toBe("loaded");
    if (loaded.status !== "loaded") throw new Error("Expected group manifest.");
    const normalized = normalizeManifestRepositories(loaded.manifest);
    expect(normalized.targets).toHaveLength(1);
    expect(
      normalized.studentMappings.map((mapping) => [
        mapping.studentId,
        mapping.githubUsername,
        mapping.repositoryName
      ])
    ).toEqual([
      ["ada", "ada-gh", "lab-team-1"],
      ["bea", "bea-gh", "lab-team-1"]
    ]);
  });

  it.each(["active", "dropped", "hold"] as const)(
    "preserves legitimate v1 %s records and historical permissions",
    (status) => {
      const value = legacy();
      first(value.repositories).roster_status = status;
      const loaded = parseManifest(stringify(value), MANIFEST_PATH);
      expect(loaded.status).toBe("loaded");
      expect(loaded.manifest?.repositories[0]).toMatchObject({
        studentId: first(value.repositories).student_id,
        rosterStatus: status,
        permissions: {
          student: { username: first(value.repositories).permissions.student?.username }
        }
      });
    }
  );

  it("preserves one-student individual targets with optional repository URLs absent", () => {
    const value = grouped();
    const loaded = parseManifest(
      stringify({
        ...value,
        repository_mode: "individual",
        targets: [
          {
            target_id: "ada",
            mode: "individual",
            repository_name: "existing-repository",
            student_ids: ["ada"],
            github_usernames: ["ada-gh"],
            section_ids: ["001"],
            diagnostics: []
          }
        ],
        student_mappings: [
          {
            student_id: "ada",
            github_username: "ada-gh",
            target_id: "ada",
            repository_name: "existing-repository"
          }
        ]
      }),
      MANIFEST_PATH
    );
    expect(loaded.status).toBe("loaded");
    expect(loaded.manifest?.studentMappings).toEqual([
      {
        studentId: "ada",
        githubUsername: "ada-gh",
        targetId: "ada",
        repositoryName: "existing-repository"
      }
    ]);
  });

  it("preserves GitHub username and repository casing without changing stable student IDs", () => {
    const value = grouped();
    first(value.student_mappings).github_username = "ADA-GH";
    first(value.student_mappings).repository_name = "LAB-TEAM-1";
    expect(parseManifest(stringify(value), MANIFEST_PATH).status).toBe("loaded");
    first(value.student_mappings).student_id = "ADA";
    expectInvalid(value, "invalid_manifest");
  });

  it("allows omitted optional URLs and does not synthesize missing student mappings", () => {
    const value = grouped();
    const yaml = stringify({
      ...value,
      student_mappings: [
        {
          student_id: "ada",
          github_username: "ada-gh",
          target_id: "team-1",
          repository_name: "lab-team-1"
        }
      ]
    });
    const loaded = parseManifest(yaml, MANIFEST_PATH);
    expect(loaded.status).toBe("loaded");
    expect(loaded.manifest?.studentMappings).toEqual([
      {
        studentId: "ada",
        githubUsername: "ada-gh",
        targetId: "team-1",
        repositoryName: "lab-team-1"
      }
    ]);
  });

  it("keeps an empty partial group result empty", () => {
    expect(
      parseManifest(stringify({ ...grouped(), targets: [], student_mappings: [] }), MANIFEST_PATH)
        .manifest?.studentMappings
    ).toEqual([]);
  });

  it("preserves incomplete historical group membership without inventing operational identity", () => {
    const value = grouped();
    first(value.targets).github_usernames.pop();
    value.student_mappings = [];
    const loaded = parseManifest(stringify(value), MANIFEST_PATH);
    expect(loaded.status).toBe("loaded");
    expect(loaded.manifest?.targets?.[0]?.studentIds).toEqual(["ada", "bea"]);
    expect(loaded.manifest?.targets?.[0]?.githubUsernames).toEqual(["ada-gh"]);
    expect(loaded.manifest?.studentMappings).toEqual([]);
  });

  it("uses the same rejection for files and in-memory parsing", () => {
    const value = grouped();
    first(value.student_mappings).repository_name = "wrong-repo";
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-mapping-validation-"));
    roots.push(root);
    const file = path.join(root, MANIFEST_PATH);
    fs.writeFileSync(file, stringify(value));
    expect(loadManifest(file, { required: true })).toEqual(parseManifest(stringify(value), file));
    expect(loadManifest(file).status).toBe("failure");
  });
});
