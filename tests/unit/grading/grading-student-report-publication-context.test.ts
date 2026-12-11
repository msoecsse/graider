import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { updateGradingStudentRepository } from "../../../src/grading/grading-student-repository-update.js";
import { markGradingStudentCompleteContext } from "../../../src/grading/grading-student-complete-context.js";
import { loadGradingState, saveGradingState } from "../../../src/grading/grading-state.js";
import { FakeGitHubClient } from "../../../src/github/fake-github-client.js";
import * as evidenceContext from "../../../src/grading/grading-student-evidence-context.js";
import { describe, expect, it, vi } from "vitest";
import type { ConfigLoadResult } from "../../../src/config/config-models.js";
import {
  GRADING_STATE_SCHEMA_VERSION,
  type GradingState
} from "../../../src/grading/grading-state.js";
import {
  checkGradingStudentReportPublicationEligibility,
  markPreparedGradingStudentReportPublished,
  publishRenderedGradingStudentReport,
  prepareGradingStudentReportPublicationContext,
  renderPreparedGradingStudentReport,
  retrieveManagedEvidenceForGradingStudentReport,
  revalidatePreparedGradingStudentReportPublication,
  type GradingStudentReportPublicationContextDependencies
} from "../../../src/grading/grading-student-report-publication-context.js";
import type { ManifestLoadResult } from "../../../src/manifest/manifest-loader.js";
import { parseManifest, rawManifestSchema } from "../../../src/manifest/manifest-loader.js";
import { parse, stringify } from "yaml";

const COMMIT_SHA_LENGTH = 40;
const SHA = "a".repeat(COMMIT_SHA_LENGTH);
const request = {
  courseFolderPath: "/trusted/course",
  termCode: "27s1",
  assignmentSlug: "lab1",
  studentId: "ada",
  repositoryRoot: "/trusted/local/ada",
  currentSubmissionCommitSha: SHA
};

const gradingState = (status: GradingState["status"] = "complete"): GradingState => ({
  schemaVersion: GRADING_STATE_SCHEMA_VERSION,
  studentId: "ada",
  submissionCommitSha: SHA,
  status,
  appliedComments: [
    {
      id: "comment-1",
      text: "Frozen feedback",
      deduction: -2,
      rubricCategoryId: "correctness",
      sourceLocation: { file: "src/Main.java", startLine: 1, endLine: 1 }
    }
  ],
  manualAdjustments: []
});

const config = {
  status: "success",
  config: {
    course: {
      course: { code: "SE2030", title: "Software Design", repository: "course-admin" },
      github: { organization: "trusted-org" },
      reports: {
        formats: ["html"],
        student_publish: {
          enabled: true,
          mode: "graider-generated",
          destination_file: "grading/final.html"
        }
      },
      grading: { enabled: true, mode: "preset", preset: "java-junit-checkstyle" }
    },
    assignment: {
      assignment: { slug: "lab1", title: "Lab One", type: "individual", status: "active" },
      sections: ["001"],
      template: { repository: "template", branch: "main" },
      grading: {
        enabled: true,
        mode: "preset",
        preset: "java-junit-checkstyle",
        required_files: ["src/Main.java"],
        rubric: [{ id: "correctness", name: "Correctness", points: 10 }]
      }
    },
    summary: { termCode: "27s1", assignmentSlug: "lab1", repoRoot: "/trusted/course" }
  },
  diagnostics: []
} as unknown as ConfigLoadResult;

const manifest = {
  status: "loaded",
  manifest: {
    schemaVersion: 1,
    assignment: { termCode: "27s1", assignmentSlug: "lab1" },
    repositories: [
      {
        studentId: "ada",
        githubUsername: "ada-gh",
        section: "001",
        rosterStatus: "active",
        repository: {
          owner: "trusted-org",
          name: "lab1-ada",
          fullName: "trusted-org/lab1-ada",
          createdFromTemplate: false
        },
        permissions: {},
        actions: { enabled: true },
        lifecycle: {
          repositoryArchived: false,
          studentAccessRemoved: false,
          status: "active"
        },
        warnings: [],
        errors: []
      }
    ]
  }
} as unknown as ManifestLoadResult;

const dependencies = (
  state: GradingState = gradingState()
): GradingStudentReportPublicationContextDependencies => ({
  resolveSubmission: vi.fn().mockReturnValue({
    status: "success",
    value: { studentId: "ada", submissionCommitSha: SHA }
  }),
  loadState: vi.fn().mockReturnValue({ status: "success", value: state }),
  saveState: vi.fn().mockReturnValue({ status: "success", value: undefined }),
  loadConfig: vi.fn().mockReturnValue(config),
  loadAssignmentManifest: vi.fn().mockReturnValue(manifest),
  buildSource: vi.fn().mockReturnValue({
    status: "success",
    value: {
      sections: [
        {
          status: "found",
          file: "src/Main.java",
          sourceText: "class Main {}",
          sourceLineCount: 1,
          combinedStartLine: 1,
          combinedEndLine: 1,
          insertionLine: 1
        }
      ],
      combinedText: "class Main {}",
      syntheticCombinedLines: []
    }
  })
});

const prepare = (overrides: Partial<GradingStudentReportPublicationContextDependencies> = {}) => {
  const result = prepareGradingStudentReportPublicationContext(request, {
    ...dependencies(),
    ...overrides
  });
  expect(result.status).toBe("success");
  if (result.status !== "success") throw new Error(result.status);
  return result.value;
};

describe("grading student report publication context", () => {
  it("refuses contradictory persisted student repositories before preparing publication", () => {
    const value = rawManifestSchema.parse(
      parse(
        fs.readFileSync("tests/fixtures/manifest/valid-manifest/manifest.yml", "utf8")
      ) as unknown
    );
    value.assignment.assignment_slug = "lab1";
    const record = value.repositories[0];
    if (record === undefined) throw new Error("Expected student record.");
    record.student_id = "ada";
    record.github_username = "ada-gh";
    value.repositories.push({
      ...record,
      repository: {
        ...record.repository,
        name: "incorrect-repository",
        full_name: "example-org/incorrect-repository"
      }
    });
    const deps = dependencies();
    const result = prepareGradingStudentReportPublicationContext(request, {
      ...deps,
      loadAssignmentManifest: () => parseManifest(stringify(value), "manifest.yml")
    });
    expect(result).toEqual({ status: "repository_unavailable" });
    expect(deps.saveState).not.toHaveBeenCalled();
  });

  it("checks persisted complete/published eligibility before repository access is needed", () => {
    expect(
      checkGradingStudentReportPublicationEligibility(request, dependencies(gradingState()))
    ).toEqual({ status: "success" });
    expect(
      checkGradingStudentReportPublicationEligibility(
        request,
        dependencies(gradingState("in_progress"))
      )
    ).toEqual({ status: "grading_not_complete", studentId: "ada" });
  });

  it("loads persisted complete state, trusted config/repository/source, and renders Slice 44 HTML", () => {
    const deps = dependencies();
    const prepared = prepareGradingStudentReportPublicationContext(request, deps);
    expect(prepared.status).toBe("success");
    if (prepared.status !== "success") throw new Error(prepared.status);

    expect(deps.resolveSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ currentSubmissionCommitSha: SHA }),
      expect.anything()
    );
    expect(deps.buildSource).toHaveBeenCalledWith({
      repositoryRoot: "/trusted/local/ada",
      deferDocumentReading: true,
      requiredFiles: ["src/Main.java"]
    });
    expect(prepared.value).toMatchObject({
      studentId: "ada",
      submissionCommitSha: SHA,
      reportPath: "grading/final.html",
      repository: { owner: "trusted-org", repo: "lab1-ada" },
      managedEvidenceEligible: true
    });

    const rendered = renderPreparedGradingStudentReport(prepared.value, {});
    expect(rendered.status).toBe("success");
    if (rendered.status !== "success") throw new Error(rendered.code);
    expect(rendered.html).toContain("8 / 10 points");
    expect(rendered.html).toContain("Frozen feedback");
    expect(rendered.html).toContain("class Main {}");
  });

  it.each(["not_started", "in_progress"] as const)(
    "rejects persisted %s state without completing it",
    (status) => {
      const result = prepareGradingStudentReportPublicationContext(
        request,
        dependencies(gradingState(status))
      );
      expect(result).toEqual({ status: "grading_not_complete", studentId: "ada" });
    }
  );

  it("requires persisted state and preserves submission_changed", () => {
    const missing = prepareGradingStudentReportPublicationContext(request, {
      ...dependencies(),
      loadState: vi.fn().mockReturnValue({ status: "missing" })
    });
    expect(missing).toEqual({ status: "grading_state_missing", studentId: "ada" });

    const changed = prepareGradingStudentReportPublicationContext(request, {
      ...dependencies(),
      resolveSubmission: vi.fn().mockReturnValue({ status: "submission_changed", studentId: "ada" })
    });
    expect(changed).toEqual({ status: "submission_changed", studentId: "ada" });
  });

  it("treats report-state changes as stale while ignoring editor-only view changes", () => {
    const prepared = prepare();
    const viewOnly = {
      ...gradingState(),
      viewState: { scrollTop: 20, cursor: { file: "src/Main.java", line: 1, column: 1 } }
    };
    expect(
      revalidatePreparedGradingStudentReportPublication(prepared, SHA, {
        ...dependencies(viewOnly),
        loadState: vi.fn().mockReturnValue({ status: "success", value: viewOnly })
      })
    ).toEqual({ status: "success" });

    const changed = { ...gradingState(), appliedComments: [] };
    expect(
      revalidatePreparedGradingStudentReportPublication(prepared, SHA, {
        ...dependencies(changed),
        loadState: vi.fn().mockReturnValue({ status: "success", value: changed })
      })
    ).toEqual({ status: "publication_stale", studentId: "ada" });
  });

  it("uses markPublished only after revalidation and reports persistence failure honestly", () => {
    const prepared = prepare();
    const saveState = vi.fn().mockReturnValue({
      status: "failure",
      code: "grading_state_write_failed",
      message: "private path"
    });
    const result = markPreparedGradingStudentReportPublished(prepared, SHA, {
      ...dependencies(),
      saveState
    });

    expect(result).toEqual({ status: "publication_state_record_failed", studentId: "ada" });
    expect(saveState).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "published", submissionCommitSha: SHA })
    );
  });

  it("persists the canonical complete to published transition without changing its anchor", () => {
    const prepared = prepare();
    const saveState = vi.fn().mockReturnValue({ status: "success", value: undefined });

    expect(
      markPreparedGradingStudentReportPublished(prepared, SHA, {
        ...dependencies(),
        saveState
      })
    ).toEqual({ status: "success", studentId: "ada", gradingStatus: "published" });
    expect(saveState).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "published", submissionCommitSha: SHA })
    );
  });

  it("allows an already published state to republish without rewriting local state", () => {
    const current = gradingState("published");
    const saveState = vi.fn();
    const prepared = prepare({
      loadState: vi.fn().mockReturnValue({ status: "success", value: current })
    });

    expect(
      markPreparedGradingStudentReportPublished(prepared, SHA, {
        ...dependencies(current),
        loadState: vi.fn().mockReturnValue({ status: "success", value: current }),
        saveState
      })
    ).toEqual({ status: "success", studentId: "ada", gradingStatus: "published" });
    expect(saveState).not.toHaveBeenCalled();
  });

  it("renders the same completed grading content before and after publication acknowledgment", () => {
    const complete = prepare();
    const published = prepare({ ...dependencies(gradingState("published")) });
    const before = renderPreparedGradingStudentReport(complete, {});
    const after = renderPreparedGradingStudentReport(published, {});
    expect(before.status).toBe("success");
    expect(after).toEqual(before);
    expect(complete.state.status).toBe("complete");
    expect(published.state.status).toBe("published");
    expect(complete.stateBasis).not.toBe(published.stateBasis);
  });

  it("forwards the exact supplied client to managed evidence retrieval", async () => {
    const prepared = prepare();
    const client = new FakeGitHubClient();
    const retrieve = vi
      .spyOn(evidenceContext, "retrievePreparedGradingStudentEvidence")
      .mockResolvedValue({ status: "not_applicable", reason: "managed_preset_not_enabled" });
    await expect(retrieveManagedEvidenceForGradingStudentReport(prepared, client)).resolves.toEqual(
      { status: "not_applicable", reason: "managed_preset_not_enabled" }
    );
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(prepared, client);
    expect(retrieve.mock.calls[0]?.[1]).toBe(client);
  });

  it("regenerates and republishes revised feedback repeatedly at an authorized updated SHA", async () => {
    const newSha = "b".repeat(COMMIT_SHA_LENGTH);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-recovery-publication-"));
    let state: GradingState;
    try {
      const stateRequest = {
        courseRoot: root,
        termCode: "27s1",
        assignmentSlug: "lab1",
        studentId: "ada"
      };
      saveGradingState(stateRequest, gradingState("published"));
      expect(
        await updateGradingStudentRepository(
          stateRequest,
          {
            resolveHead: () => Promise.resolve(newSha),
            readRevisionFile: () => Promise.resolve("unchanged source"),
            listTree: () => Promise.resolve([]),
            pullUpstream: vi.fn().mockResolvedValue({ kind: "updated" })
          },
          { expectedRepositoryRemote: () => "https://github.com/trusted-org/lab1-ada.git" }
        )
      ).toEqual({ status: "success" });
      const recovered = loadGradingState(stateRequest);
      if (recovered.status !== "success") throw new Error(recovered.status);
      state = recovered.value;
      expect(state.repositoryUpdates?.[0]).toMatchObject({ previousSha: SHA, newSha });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
    let remoteHtml = "Previous feedback";
    const client = {
      getRepository: vi.fn().mockResolvedValue({ defaultBranch: "main" }),
      getRepositoryFileContent: vi.fn(() => Promise.resolve(remoteHtml)),
      writeRepositoryFile: vi.fn((input: { content: string }) => {
        remoteHtml = input.content;
        return Promise.resolve({ path: "grading/final.html", commitSha: newSha });
      })
    };
    for (const text of ["Corrections reviewed", "Additional revised feedback"]) {
      state = {
        ...state,
        appliedComments: state.appliedComments.map((comment) => ({ ...comment, text }))
      };
      const deps = {
        ...dependencies(state),
        resolveSubmission: vi.fn().mockReturnValue({
          status: "success",
          value: { studentId: "ada", submissionCommitSha: newSha }
        })
      };
      const prepared = prepareGradingStudentReportPublicationContext(
        { ...request, currentSubmissionCommitSha: newSha },
        deps
      );
      expect(prepared.status).toBe("success");
      if (prepared.status !== "success") throw new Error(prepared.status);
      const rendered = renderPreparedGradingStudentReport(prepared.value, {});
      if (rendered.status !== "success") throw new Error(rendered.status);
      expect(rendered.html).toContain(text);
      expect(
        await publishRenderedGradingStudentReport(prepared.value, rendered.html, client, () =>
          Promise.resolve(
            revalidatePreparedGradingStudentReportPublication(prepared.value, newSha, deps)
              .status === "success"
          )
        )
      ).toEqual({ status: "published", writePerformed: true });
      expect(markPreparedGradingStudentReportPublished(prepared.value, newSha, deps).status).toBe(
        "success"
      );
    }
    expect(client.writeRepositoryFile).toHaveBeenCalledTimes(2);
    expect(remoteHtml).toContain("Additional revised feedback");
  });

  it("uses the supplied client and publishes only the trusted repository/path", async () => {
    const prepared = prepare();
    const writeRepositoryFile = vi.fn().mockResolvedValue({ path: prepared.reportPath });
    const client = {
      getRepository: vi.fn().mockResolvedValue({ defaultBranch: "main" }),
      getRepositoryFileContent: vi.fn().mockResolvedValue(null),
      writeRepositoryFile
    };

    await expect(
      publishRenderedGradingStudentReport(prepared, "<!doctype html><p>trusted</p>", client, () =>
        Promise.resolve(true)
      )
    ).resolves.toEqual({ status: "published", writePerformed: true });
    expect(writeRepositoryFile).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "trusted-org",
        repo: "lab1-ada",
        path: "grading/final.html"
      })
    );
  });
});

it.each(["not_started", "in_progress", "complete", "published"] as const)(
  "previews current %s state with the final renderer without saving or publishing",
  (status) => {
    const state = gradingState(status);
    const deps = dependencies(state);
    const previewRequest = { ...request, mode: "preview" as const };
    const prepared = prepareGradingStudentReportPublicationContext(previewRequest, deps);
    expect(prepared.status).toBe("success");
    if (prepared.status !== "success") throw new Error(prepared.status);
    const rendered = renderPreparedGradingStudentReport(prepared.value, {});
    expect(rendered.status).toBe("success");
    if (rendered.status !== "success") throw new Error(rendered.status);
    expect(rendered.html).toContain("Frozen feedback");
    expect(rendered.html).toContain("Main.java");
    expect(rendered.html).toContain("Correctness");
    expect(rendered.html).toContain(`data-grading-status="${status}"`);
    vi.mocked(deps.loadState).mockReturnValue({
      status: "success",
      value: {
        ...state,
        appliedComments: state.appliedComments.map((comment) => ({
          ...comment,
          text: "Later feedback"
        }))
      }
    });
    const later = prepareGradingStudentReportPublicationContext(previewRequest, deps);
    if (later.status !== "success") throw new Error(later.status);
    const laterRendered = renderPreparedGradingStudentReport(later.value, {});
    expect(laterRendered.status).toBe("success");
    if (laterRendered.status !== "success") throw new Error(laterRendered.status);
    expect(laterRendered.html).toContain("Later feedback");
    expect(deps.saveState).not.toHaveBeenCalled();
    expect(state.status).toBe(status);
    if (status === "not_started" || status === "in_progress")
      expect(prepareGradingStudentReportPublicationContext(request, deps)).toEqual({
        status: "grading_not_complete",
        studentId: "ada"
      });
  }
);

it("previews an unstarted submission without creating a grading state file", () => {
  const deps = dependencies();
  vi.mocked(deps.loadState).mockReturnValue({ status: "missing" });
  const prepared = prepareGradingStudentReportPublicationContext(
    { ...request, mode: "preview" },
    deps
  );
  expect(prepared.status).toBe("success");
  expect(deps.saveState).not.toHaveBeenCalled();
  expect(prepareGradingStudentReportPublicationContext(request, deps)).toEqual({
    status: "grading_state_missing",
    studentId: "ada"
  });
});

it("rejects publication when the final zero override changes during an active operation", () => {
  const prepared = prepare();
  expect(
    revalidatePreparedGradingStudentReportPublication(prepared, SHA, {
      ...dependencies(),
      loadState: vi
        .fn()
        .mockReturnValue({ status: "success", value: { ...gradingState(), finalScoreOverride: 0 } })
    })
  ).toEqual({ status: "publication_stale", studentId: "ada" });
});

it("invalidates an already prepared zero report after explicit undo without writing a replacement report", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graider-zero-report-"));
  try {
    const localRequest = { ...request, courseFolderPath: root };
    const stateRequest = { ...localRequest, courseRoot: root };
    const zero = { ...gradingState(), finalScoreOverride: 0 as const };
    expect(saveGradingState(stateRequest, zero).status).toBe("success");
    const deps = { ...dependencies(zero), loadState: () => loadGradingState(stateRequest) };
    const prepared = prepareGradingStudentReportPublicationContext(localRequest, deps);
    if (prepared.status !== "success") throw new Error(prepared.status);
    expect(
      markGradingStudentCompleteContext({ ...localRequest, undoZeroAndComplete: true }).status
    ).toBe("success");
    expect(revalidatePreparedGradingStudentReportPublication(prepared.value, SHA, deps)).toEqual({
      status: "publication_stale",
      studentId: "ada"
    });
    expect(markPreparedGradingStudentReportPublished(prepared.value, SHA, deps).status).toBe(
      "publication_stale"
    );
    expect(deps.saveState).not.toHaveBeenCalled();
    expect(prepareGradingStudentReportPublicationContext(localRequest, deps).status).toBe(
      "grading_not_complete"
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
