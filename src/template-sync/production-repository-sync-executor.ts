import type { ManifestRepositoryRecord } from "../manifest/manifest-models.js";
import {
  withProductionTemplateSyncWorkspace,
  type ProductionTemplateSyncWorkspaceInput
} from "./production-template-sync-workspace.js";
import {
  syncTemplateUpdate,
  type InitializedTemplateSyncAnchors,
  type TemplateSyncResult
} from "./template-sync.js";
import { getTemplateSyncFailure } from "./template-sync-failure.js";
import { receiptError, type TemplateSyncReceiptOperation } from "./template-sync-receipt.js";

export const runProductionRepositoryTemplateSync = async (
  repository: ManifestRepositoryRecord,
  targetTemplateCommitSha: string,
  workspace: Omit<
    ProductionTemplateSyncWorkspaceInput,
    "templateCommitSha" | "studentDefaultBranch"
  > & { receipt?: TemplateSyncReceiptOperation }
): Promise<{ result: TemplateSyncResult; anchors?: InitializedTemplateSyncAnchors }> => {
  if (workspace.receipt === undefined) {
    const error = receiptError(
      "durable local receipt storage is required before production mutation."
    );
    return { result: { status: "failure", error, failure: error.templateSyncFailure } };
  }
  const receipt = workspace.receipt;
  if (repository.repository.templateRepository === undefined) {
    const error = new Error("Template synchronization requires template repository identity.");
    return { result: { status: "failure", error } };
  }

  const templateRepository = repository.repository.templateRepository;
  let anchors: InitializedTemplateSyncAnchors | undefined;
  let result: TemplateSyncResult;
  try {
    result = await withProductionTemplateSyncWorkspace(
      { ...workspace, templateCommitSha: targetTemplateCommitSha },
      async ({ gateway, pullRequests, studentDefaultBranch }) =>
        await syncTemplateUpdate({
          receipt,
          templateRepository: {
            owner: templateRepository.split("/")[0] ?? repository.repository.owner,
            name: templateRepository.split("/").pop() ?? "template"
          },
          studentRepository: {
            owner: repository.repository.owner,
            name: repository.repository.name,
            defaultBranch: studentDefaultBranch
          },
          currentTemplateCommitSha: targetTemplateCommitSha,
          anchors: {
            ...(repository.repository.templateCommitSha === undefined
              ? {}
              : { templateCommitSha: repository.repository.templateCommitSha }),
            ...(repository.repository.studentDefaultBranchCommitSha === undefined
              ? {}
              : {
                  studentDefaultBranchCommitSha: repository.repository.studentDefaultBranchCommitSha
                }),
            templateSyncBaselineStatus:
              repository.repository.templateSyncBaselineStatus ?? "baseline_required"
          },
          gateway,
          pullRequests,
          updateAnchors: (updated) => {
            anchors = updated;
            return Promise.resolve();
          }
        })
    );
  } catch (error: unknown) {
    const failure = getTemplateSyncFailure(error);
    result = {
      status: "failure",
      error,
      ...(failure === undefined ? {} : { failure })
    };
  }
  return anchors === undefined ? { result } : { result, anchors };
};
