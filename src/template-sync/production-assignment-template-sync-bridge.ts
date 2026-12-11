import {
  syncAssignmentTemplate,
  type AssignmentTemplateSyncInput,
  type AssignmentTemplateSyncResult
} from "./assignment-template-sync.js";
import { runProductionRepositoryTemplateSync } from "./production-repository-sync-executor.js";
import { resolveStudentCloneUrl } from "./repository-clone-url.js";
import type { TemplateSyncResult } from "./template-sync.js";
import { createTemplateSyncOperationError } from "./template-sync-failure.js";
import { receiptError } from "./template-sync-receipt.js";

type RepositoryExecutor = typeof runProductionRepositoryTemplateSync;

export interface ProductionAssignmentTemplateSyncBridgeInput extends Omit<
  AssignmentTemplateSyncInput,
  "runRepositorySync"
> {
  token: string;
  templateCloneUrl: string;
  executor?: RepositoryExecutor;
  /** Reuses the authenticated template observation made by target resolution. */
  resolvedTemplateRepositoryId?: () => number | undefined;
  workspace: Omit<
    Parameters<RepositoryExecutor>[2],
    "token" | "templateCloneUrl" | "studentCloneUrl"
  >;
}

export const runProductionAssignmentTemplateSync = async (
  input: ProductionAssignmentTemplateSyncBridgeInput
): Promise<AssignmentTemplateSyncResult> => {
  const executor = input.executor ?? runProductionRepositoryTemplateSync;
  return await syncAssignmentTemplate({
    ...input,
    runRepositorySync: async (repository, targetTemplateCommitSha, receipts) => {
      const student = resolveStudentCloneUrl(repository.repository);
      if (student.status === "failure") {
        const error = createTemplateSyncOperationError(
          "invalid_repository",
          "Student repository identity is invalid.",
          new Error(student.message)
        );
        return {
          result: {
            status: "failure",
            error,
            failure: error.templateSyncFailure
          } as TemplateSyncResult
        };
      }
      const saved = repository.repository;
      const observed = await input.workspace.githubClient.getRepository(saved.owner, saved.name);
      const expectedFullName = `${saved.owner}/${saved.name}`.toLowerCase();
      if (
        observed === null ||
        observed.archived ||
        !Number.isSafeInteger(observed.id) ||
        observed.id <= 0 ||
        (saved.id !== undefined && observed.id !== saved.id) ||
        observed.owner.toLowerCase() !== saved.owner.toLowerCase() ||
        observed.name.toLowerCase() !== saved.name.toLowerCase() ||
        observed.fullName.toLowerCase() !== expectedFullName ||
        saved.fullName.toLowerCase() !== expectedFullName
      ) {
        throw createTemplateSyncOperationError(
          "invalid_repository",
          "Student repository identity could not be verified. Check repository access and assignment mappings before retrying.",
          new Error("The current repository does not match the saved synchronization target.")
        );
      }
      if (input.executor === undefined && receipts === undefined)
        throw receiptError("durable local receipt storage is required before production mutation.");
      const templateId = input.resolvedTemplateRepositoryId?.();
      if (
        input.executor === undefined &&
        (!Number.isSafeInteger(templateId) || (templateId ?? 0) <= 0)
      )
        throw receiptError("the authenticated template repository identity is unavailable.");
      return await executor(repository, targetTemplateCommitSha, {
        ...input.workspace,
        token: input.token,
        templateCloneUrl: input.templateCloneUrl,
        studentCloneUrl: student.cloneUrl,
        ...(receipts === undefined
          ? {}
          : {
              receipt: receipts.repository(
                repository,
                targetTemplateCommitSha,
                observed.id,
                templateId
              )
            })
      });
    }
  });
};
