import { parseTemplateRepository } from "../config/github-config-validation.js";
import type { GitHubClient } from "../github/github-client.js";
import { GitHubClientError } from "../github/github-errors.js";
import type { ManifestRepositoryIdentity } from "../manifest/manifest-models.js";
import type { InitializedTemplateSyncAnchors } from "../template-sync/template-sync.js";

const HTTP_OK = 200;
const LAST_HISTORY_COMMIT_INDEX = -1;
export const MAX_BASELINE_HISTORY_COMMITS = 200;
const EXACT_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

interface CommitTree {
  sha: string;
  tree: string;
  parents: string[];
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

const isSha = (value: unknown): value is string =>
  typeof value === "string" && EXACT_SHA.test(value);

const unresolved = (): never => {
  throw new GitHubClientError(
    "api_error",
    "The original template baseline could not be verified safely. The baseline remains required; review the original template and repository history."
  );
};

/** Read-only recovery. Full Git tree identities include every path, blob and mode,
 * as in template-sync's historical tree comparison. Only the original student
 * root can be an Apply creation anchor; later workflow/student commits cannot.
 */
export const recoverRepositoryBaseline = async (
  client: GitHubClient,
  repository: ManifestRepositoryIdentity
): Promise<InitializedTemplateSyncAnchors> => {
  if (!repository.createdFromTemplate || repository.templateRepository === undefined)
    return unresolved();
  const template = parseTemplateRepository(repository.owner, repository.templateRepository);
  const getCommit = client.getMigrationCommit?.bind(client);
  if (
    template.status !== "success" ||
    template.repository.owner.toLowerCase() !== repository.owner.toLowerCase() ||
    getCommit === undefined
  )
    return unresolved();
  const observed = await client.getRepository(repository.owner, repository.name);
  if (
    observed === null ||
    observed.archived ||
    observed.fullName.toLowerCase() !== repository.fullName.toLowerCase() ||
    observed.owner.toLowerCase() !== repository.owner.toLowerCase() ||
    observed.name.toLowerCase() !== repository.name.toLowerCase() ||
    (repository.id !== undefined && observed.id !== repository.id)
  )
    return unresolved();

  const signal = new AbortController().signal;
  const readCommit = async (owner: string, name: string, sha: string): Promise<CommitTree> => {
    if (!isSha(sha)) return unresolved();
    const response = await getCommit(owner, name, sha, signal);
    const data = asRecord(response.data);
    const tree = asRecord(data.tree).sha;
    const parents = Array.isArray(data.parents)
      ? data.parents.map((parent: unknown) => asRecord(parent).sha)
      : undefined;
    if (
      response.status !== HTTP_OK ||
      data.sha !== sha ||
      !isSha(tree) ||
      parents === undefined ||
      !parents.every(isSha)
    )
      return unresolved();
    return { sha, tree, parents };
  };
  const readHistory = async (owner: string, name: string, head: string | undefined) => {
    if (head === undefined) return unresolved();
    const commits: CommitTree[] = [];
    const seen = new Set<string>();
    let sha: string | undefined = head;
    for (let index = 0; sha !== undefined && index < MAX_BASELINE_HISTORY_COMMITS; index += 1) {
      if (seen.has(sha)) return unresolved();
      seen.add(sha);
      const commit = await readCommit(owner, name, sha);
      commits.push(commit);
      sha = commit.parents[0];
    }
    // An incomplete history cannot establish an original root or unique match.
    if (sha !== undefined) return unresolved();
    return commits;
  };

  const history = await readHistory(
    repository.owner,
    repository.name,
    await client.getDefaultBranchCommitSha(repository.owner, repository.name)
  );
  const original = history.at(LAST_HISTORY_COMMIT_INDEX);
  if (original === undefined || original.parents.length !== 0) return unresolved();

  const { owner, repo } = template.repository;
  const templateHistory =
    repository.templateCommitSha === undefined
      ? await readHistory(owner, repo, await client.getDefaultBranchCommitSha(owner, repo))
      : [await readCommit(owner, repo, repository.templateCommitSha)];
  const matches = templateHistory.filter((commit) => commit.tree === original.tree);
  const match = matches[0];
  if (matches.length !== 1 || match === undefined) return unresolved();
  return {
    templateCommitSha: match.sha,
    studentDefaultBranchCommitSha: original.sha,
    templateSyncBaselineStatus: "initialized"
  };
};
