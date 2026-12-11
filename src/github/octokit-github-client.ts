import { measureApplyHttpRequest, withNullableGitHubRead } from "./apply-performance.js";
import { Buffer } from "node:buffer";
import { inflateRawSync } from "node:zlib";

import { Octokit } from "@octokit/rest";

import { GitHubClient, type GitHubOrganizationResponse } from "./github-client.js";
import { GitHubClientError } from "./github-errors.js";
import { withGitHubRetry } from "./github-retry.js";
import { parseYaml } from "../io/stable-yaml.js";
import { hasWorkflowDispatchTrigger } from "../workflows/workflow-dispatch-validation.js";
import {
  ConditionalWriteRepositoryFileInput,
  ConditionalWriteRepositoryFileResult,
  GitHubRepositoryFileReadResult,
  AddCollaboratorInput,
  AddTeamPermissionInput,
  CreateFromTemplateInput,
  CreateRepositoryInput,
  DispatchWorkflowInput,
  DownloadArtifactArchiveInput,
  DownloadArtifactInput,
  DownloadedArtifact,
  GitHubActionsState,
  GitHubActionsArtifact,
  GitHubCollaboratorResult,
  GitHubFileWriteResult,
  GitHubPermission,
  GitHubPermissionState,
  GitHubPullRequest,
  GitHubRepository,
  GitHubRepositoryBranch,
  GitHubTeam,
  GitHubTemplateRepository,
  GitHubUser,
  GitHubWorkflow,
  GitHubWorkflowRun,
  GitHubWorkflowRunForCommit,
  GitHubWorkflowRunConclusion,
  GitHubWorkflowRunStatus,
  ListWorkflowRunsInput,
  ListWorkflowRunArtifactsInput,
  ListWorkflowRunsForCommitInput,
  RemoveCollaboratorInput,
  WriteRepositoryFileInput,
  CreatePullRequestInput
} from "./github-models.js";

const HTTP_STATUS_UNAUTHORIZED = 401;
const HTTP_STATUS_CREATED = 201;
const HTTP_STATUS_FOUND = 302;
const HTTP_STATUS_FORBIDDEN = 403;
const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_CONFLICT = 409;
const HTTP_STATUS_UNPROCESSABLE_ENTITY = 422;
const HTTP_STATUS_TOO_MANY_REQUESTS = 429;
const HTTP_STATUS_SERVER_ERROR_MIN = 500;
const DEFAULT_BRANCH_FALLBACK = "main";
const ROOT_CONTENT_PATH = "";
const FIRST_PAGE_LIMIT = 1;
const REPOSITORY_TEAMS_PAGE_SIZE = 100;
const SINGLE_TEAM_MATCH_COUNT = 1;
const UNKNOWN_COMMIT_SHA = "unknown";
const UNKNOWN_ID = 0;
const EMPTY_LENGTH = 0;
const SINGLE_BYTE_STEP = 1;
const DECIMAL_RADIX = 10;
const ZIP_LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const ZIP_CENTRAL_DIRECTORY_FILE_HEADER_SIGNATURE = 0x02014b50;
const ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const ZIP_DEFLATE_COMPRESSION = 8;
const ZIP_STORED_COMPRESSION = 0;
const ZIP_GENERAL_PURPOSE_DATA_DESCRIPTOR_FLAG = 0x08;
const ZIP_MIN_LOCAL_FILE_HEADER_BYTES = 30;
const ZIP_MIN_CENTRAL_DIRECTORY_FILE_HEADER_BYTES = 46;
const ZIP_MIN_END_OF_CENTRAL_DIRECTORY_BYTES = 22;
const ZIP_MAX_COMMENT_BYTES = 65_535;
const ZIP_COMPRESSION_METHOD_OFFSET = 8;
const ZIP_GENERAL_PURPOSE_FLAG_OFFSET = 6;
const ZIP_COMPRESSED_SIZE_OFFSET = 18;
const ZIP_FILE_NAME_LENGTH_OFFSET = 26;
const ZIP_EXTRA_FIELD_LENGTH_OFFSET = 28;
const ZIP_LOCAL_FILE_NAME_OFFSET = 30;
const ZIP_CENTRAL_COMPRESSION_METHOD_OFFSET = 10;
const ZIP_CENTRAL_COMPRESSED_SIZE_OFFSET = 20;
const ZIP_CENTRAL_FILE_NAME_LENGTH_OFFSET = 28;
const ZIP_CENTRAL_EXTRA_FIELD_LENGTH_OFFSET = 30;
const ZIP_CENTRAL_FILE_COMMENT_LENGTH_OFFSET = 32;
const ZIP_CENTRAL_LOCAL_HEADER_OFFSET = 42;
const ZIP_CENTRAL_FILE_NAME_OFFSET = 46;
const ZIP_END_CENTRAL_DIRECTORY_ENTRY_COUNT_OFFSET = 10;
const ZIP_END_CENTRAL_DIRECTORY_SIZE_OFFSET = 12;
const ZIP_END_CENTRAL_DIRECTORY_OFFSET = 16;
const ZIP_END_CENTRAL_DIRECTORY_COMMENT_LENGTH_OFFSET = 20;
const BASE64_ENCODING = "base64";
const UTF8_ENCODING = "utf8";
const WINDOWS_PATH_SEPARATOR_PATTERN = /\\/g;
const PARSE_SUCCESS_RESPONSE_BODY_DISABLED = false;
const LOCATION_HEADER = "location";
const LOCATION_HEADER_ALTERNATE = "Location";
const GET_METHOD = "GET";
const MAX_SAFE_API_MESSAGE_LENGTH = 120;
const GITHUB_REST_API_VERSION = "2026-03-10";

const fetchWithGitHubApiVersion = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
): ReturnType<typeof fetch> => {
  const headers = new Headers(init?.headers);
  headers.set("X-GitHub-Api-Version", GITHUB_REST_API_VERSION);

  return measureApplyHttpRequest(
    init?.method === undefined || init.method === "GET" || init.method === "HEAD",
    () => fetch(input, { ...init, headers })
  );
};

type OctokitParameters = Record<string, unknown>;

export interface OctokitResponseLike {
  data: unknown;
  headers?: Record<string, string>;
  status?: number;
}

export type OctokitMethodLike = (parameters?: OctokitParameters) => Promise<OctokitResponseLike>;

type CreatePullRequestMethodLike = (
  parameters: CreatePullRequestInput
) => Promise<OctokitResponseLike>;

export interface OctokitRestClientLike {
  rest: {
    actions: {
      createWorkflowDispatch: OctokitMethodLike;
      downloadArtifact: OctokitMethodLike;
      getGithubActionsPermissionsRepository: OctokitMethodLike;
      getWorkflow: OctokitMethodLike;
      listWorkflowRunArtifacts: OctokitMethodLike;
      listWorkflowRuns: OctokitMethodLike;
      listWorkflowRunsForRepo: OctokitMethodLike;
      setGithubActionsPermissionsRepository: OctokitMethodLike;
    };
    repos: {
      addCollaborator: OctokitMethodLike;
      createOrUpdateFileContents: OctokitMethodLike;
      createInOrg: OctokitMethodLike;
      createUsingTemplate: OctokitMethodLike;
      get: OctokitMethodLike;
      getBranch: OctokitMethodLike;
      getCollaboratorPermissionLevel: OctokitMethodLike;
      getContent: OctokitMethodLike;
      listBranches: unknown;
      listCommits: OctokitMethodLike;
      removeCollaborator: OctokitMethodLike;
      update: OctokitMethodLike;
      replaceAllTopics?: OctokitMethodLike;
    };
    pulls: { create: CreatePullRequestMethodLike; list: OctokitMethodLike };
    git: { deleteRef: OctokitMethodLike };
    teams: {
      addOrUpdateRepoPermissionsInOrg: OctokitMethodLike;
      checkPermissionsForRepoInOrg: OctokitMethodLike;
      getByName: OctokitMethodLike;
    };
    users: {
      getAuthenticated: OctokitMethodLike;
      getByUsername: OctokitMethodLike;
    };
  };
  paginate: (method: unknown, parameters?: OctokitParameters) => Promise<unknown[]>;
  request: OctokitMethodLike;
}

export interface OctokitGitHubClientOptions {
  token?: string;
  octokit?: OctokitRestClientLike;
}

interface ReadableStreamReaderLike {
  read: () => Promise<{ done: boolean; value?: unknown }>;
  releaseLock?: () => void;
}

interface ReadableStreamLike {
  getReader: () => ReadableStreamReaderLike;
}

interface BlobLike {
  arrayBuffer: () => Promise<ArrayBuffer>;
}

type AsyncIterableLike = AsyncIterable<unknown>;

interface AsyncIterableCandidate {
  [Symbol.asyncIterator]?: unknown;
}

const AUTHENTICATED_USER_TIMEOUT_MS = 30_000;

export class OctokitGitHubClient implements GitHubClient {
  private readonly octokit: OctokitRestClientLike;
  private readonly token: string | undefined;

  constructor(options: OctokitGitHubClientOptions = {}) {
    this.token = normalizeToken(options.token);
    this.octokit =
      options.octokit ??
      (new Octokit({
        auth: this.token,
        // Adapter errors are normalized and returned to callers. Octokit's request logger
        // labels nullable 404s as errors and can print untrusted request metadata.
        log: {
          debug: () => {},
          info: () => {},
          error: () => {},
          warn: () => {
            console.warn("GitHub API compatibility warning; check the supported API version.");
          }
        },
        request: {
          fetch: fetchWithGitHubApiVersion
        }
      }) as unknown as OctokitRestClientLike);
  }

  private async organizationResponse(
    route: string,
    parameters: OctokitParameters,
    signal: AbortSignal,
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET"
  ): Promise<GitHubOrganizationResponse> {
    let response: OctokitResponseLike;
    try {
      response = await this.octokit.request({
        method,
        url: route,
        ...parameters,
        request: { signal, redirect: "error" }
      });
    } catch (error) {
      // Preserve provider status/header evidence for the trusted OAuth classifier, never IPC.
      if (
        !error ||
        typeof error !== "object" ||
        !("response" in error) ||
        !error.response ||
        typeof error.response !== "object"
      )
        throw new Error("GitHub organization request unavailable.", { cause: error });
      response = error.response as OctokitResponseLike;
    }
    const status = response.status;
    if (typeof status !== "number" || !Number.isInteger(status))
      throw new Error("GitHub organization response unavailable.");
    return { status, headers: response.headers ?? {}, data: response.data };
  }

  async getOrganizationScopeResponse(signal: AbortSignal): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse("/user", {}, signal);
  }

  async getManagedBranchRulesPage(
    repositoryNodeId: string,
    branch: string,
    cursor: string | null,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    const query = `query ManagedBranchPolicy($repositoryId: ID!, $qualifiedName: String!, $cursor: String) {
      node(id: $repositoryId) { ... on Repository {
        databaseId owner { ... on Organization { databaseId } }
        defaultBranchRef { name prefix }
        ref(qualifiedName: $qualifiedName) { id name prefix branchProtectionRule { id } }
        branchProtectionRules(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { id pattern repository { databaseId }
            allowsForcePushes allowsDeletions isAdminEnforced blocksCreations
            requiresApprovingReviews requiredApprovingReviewCount requiresCodeOwnerReviews
            requiresStatusChecks requiresStrictStatusChecks requiredStatusCheckContexts
            requiresCommitSignatures requiresLinearHistory requiresConversationResolution
            requiresDeployments requiredDeploymentEnvironments requireLastPushApproval
            restrictsPushes lockBranch lockAllowsFetchAndMerge dismissesStaleReviews restrictsReviewDismissals
            bypassForcePushAllowances(first: 1) { totalCount }
            pushAllowances(first: 1) { totalCount }
            branchProtectionRuleConflicts(first: 100) {
              pageInfo { hasNextPage endCursor }
              nodes { branchProtectionRule { id } conflictingBranchProtectionRule { id } ref { name prefix } }
            }
          }
        }
      } }
    }`;
    return this.organizationResponse(
      "/graphql",
      {
        query,
        variables: { repositoryId: repositoryNodeId, qualifiedName: `refs/heads/${branch}`, cursor }
      },
      signal,
      "POST"
    );
  }

  async getManagedBranchProtection(
    owner: string,
    repo: string,
    branch: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/repos/{owner}/{repo}/branches/{branch}/protection",
      { owner, repo, branch },
      signal
    );
  }

  async listManagedBranchRulesetsPage(
    owner: string,
    repo: string,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/repos/{owner}/{repo}/rulesets",
      { owner, repo, page, per_page: perPage, includes_parents: true },
      signal
    );
  }

  async listManagedEffectiveBranchRulesPage(
    owner: string,
    repo: string,
    branch: string,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/repos/{owner}/{repo}/rules/branches/{branch}",
      { owner, repo, branch, page, per_page: perPage },
      signal
    );
  }

  async createManagedBranchRule(
    repositoryNodeId: string,
    branch: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    this.requireManagedTeamToken();
    const input = {
      repositoryId: repositoryNodeId,
      pattern: branch,
      allowsForcePushes: false,
      allowsDeletions: false,
      isAdminEnforced: true,
      requiresApprovingReviews: false,
      requiredApprovingReviewCount: 0,
      requiresCodeOwnerReviews: false,
      requiresStatusChecks: false,
      requiresStrictStatusChecks: false,
      requiredStatusCheckContexts: [],
      requiresCommitSignatures: false,
      requiresLinearHistory: false,
      requiresConversationResolution: false,
      requiresDeployments: false,
      requiredDeploymentEnvironments: [],
      requireLastPushApproval: false,
      restrictsPushes: false,
      lockBranch: false
    };
    return this.organizationResponse(
      "/graphql",
      {
        query:
          "mutation CreateManagedBranchPolicy($input: CreateBranchProtectionRuleInput!) { createBranchProtectionRule(input: $input) { branchProtectionRule { id } } }",
        variables: { input }
      },
      signal,
      "POST"
    );
  }

  async tightenManagedBranchRule(
    ruleId: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    this.requireManagedTeamToken();
    // Deliberately partial: never serialize/reconstruct an administrator's full rule.
    return this.organizationResponse(
      "/graphql",
      {
        query:
          "mutation TightenManagedBranchPolicy($input: UpdateBranchProtectionRuleInput!) { updateBranchProtectionRule(input: $input) { branchProtectionRule { id } } }",
        variables: {
          input: {
            branchProtectionRuleId: ruleId,
            allowsForcePushes: false,
            allowsDeletions: false,
            isAdminEnforced: true
          }
        }
      },
      signal,
      "POST"
    );
  }

  async listManagedOrganizationTeamsPage(
    org: string,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse("/orgs/{org}/teams", { org, page, per_page: perPage }, signal);
  }

  async getManagedTeam(
    organizationId: number,
    teamId: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/organizations/{org_id}/team/{team_id}",
      { org_id: organizationId, team_id: teamId },
      signal
    );
  }

  async listManagedTeamMembersPage(
    organizationId: number,
    teamId: number,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/organizations/{org_id}/team/{team_id}/members",
      { org_id: organizationId, team_id: teamId, page, per_page: perPage, role: "all" },
      signal
    );
  }

  async createManagedTeam(
    org: string,
    name: string,
    description: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    this.requireManagedTeamToken();
    // No generic write retry: the reconciler must observe state after ambiguous outcomes.
    return this.organizationResponse(
      "/orgs/{org}/teams",
      { org, name, description, privacy: "closed" },
      signal,
      "POST"
    );
  }

  async setManagedTeamMembership(
    organizationId: number,
    teamId: number,
    username: string,
    present: boolean,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    this.requireManagedTeamToken();
    return this.organizationResponse(
      "/organizations/{org_id}/team/{team_id}/memberships/{username}",
      { org_id: organizationId, team_id: teamId, username, ...(present ? { role: "member" } : {}) },
      signal,
      present ? "PUT" : "DELETE"
    );
  }

  private requireManagedTeamToken(): void {
    if (!this.token)
      throw new GitHubClientError("auth_missing", "An authenticated GitHub session is required.");
  }

  async listCourseRepositoryTeamsPage(
    owner: string,
    repo: string,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/repos/{owner}/{repo}/teams",
      { owner, repo, page, per_page: perPage },
      signal
    );
  }

  async setCourseRepositoryTeamPermission(
    organizationId: number,
    teamId: number,
    owner: string,
    repo: string,
    permission: "admin" | "push" | "pull" | "none",
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    this.requireManagedTeamToken();
    return this.organizationResponse(
      "/organizations/{org_id}/team/{team_id}/repos/{owner}/{repo}",
      {
        org_id: organizationId,
        team_id: teamId,
        owner,
        repo,
        ...(permission === "none" ? {} : { permission })
      },
      signal,
      permission === "none" ? "DELETE" : "PUT"
    );
  }

  async getCourseFallbackPermissionPage(
    repositoryNodeId: string,
    login: string,
    cursor: string | null,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    const query = `query CourseFallbackSources($repositoryId: ID!, $login: String!, $cursor: String) {
      node(id: $repositoryId) { ... on Repository {
        databaseId owner { login ... on Organization { databaseId } }
        collaborators(first: 100, after: $cursor, query: $login, affiliation: DIRECT) {
          pageInfo { hasNextPage endCursor }
          edges { node { databaseId login } permissionSources {
            permission roleName organization { databaseId }
            source { __typename ... on Repository { databaseId } }
          } }
        }
      } }
    }`;
    return this.organizationResponse(
      "/graphql",
      { query, variables: { repositoryId: repositoryNodeId, login, cursor } },
      signal,
      "POST"
    );
  }

  async setCourseFallbackPermission(
    owner: string,
    repo: string,
    login: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    this.requireManagedTeamToken();
    return this.organizationResponse(
      "/repos/{owner}/{repo}/collaborators/{username}",
      { owner, repo, username: login, permission: "admin" },
      signal,
      "PUT"
    );
  }

  async listOrganizationMembersPage(
    org: string,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/orgs/{org}/members",
      { org, page, per_page: perPage, filter: "all", role: "all" },
      signal
    );
  }

  async listPendingOrganizationInvitationsPage(
    org: string,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/orgs/{org}/invitations",
      { org, page, per_page: perPage },
      signal
    );
  }

  async createOrganizationInvitation(
    org: string,
    githubUserId: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    if (!this.token)
      throw new GitHubClientError("auth_missing", "An authenticated GitHub session is required.");
    if (!Number.isSafeInteger(githubUserId) || githubUserId <= 0)
      throw new Error("Invalid GitHub user ID.");
    // No write retries: a transport failure may follow a committed invitation.
    return this.organizationResponse(
      "/orgs/{org}/invitations",
      { org, invitee_id: githubUserId, role: "direct_member" },
      signal,
      "POST"
    );
  }

  async listOrganizationMembershipsPage(
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse("/user/memberships/orgs", { page, per_page: perPage }, signal);
  }

  async getOrganizationMembership(
    login: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse("/user/memberships/orgs/{org}", { org: login }, signal);
  }

  async listCourseRepositoriesPage(
    org: string,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/orgs/{org}/repos",
      { org, page, per_page: perPage, type: "all" },
      signal
    );
  }

  async searchCourseMetadataPage(
    org: string,
    page: number,
    perPage: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(
      "/search/code",
      { q: `org:${org} filename:course.yml path:/`, page, per_page: perPage },
      signal
    );
  }

  async getCourseRepositoryById(
    repositoryId: number,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    return this.organizationResponse(`/repositories/${String(repositoryId)}`, {}, signal);
  }

  async getCourseRepository(
    owner: string,
    repo: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    const response = await this.organizationResponse(
      "/repos/{owner}/{repo}",
      { owner, repo },
      signal
    );
    const MOVED_PERMANENTLY = 301;
    if (response.status === MOVED_PERMANENTLY) {
      const location = response.headers.location ?? response.headers.Location;
      const immutableRoute = location?.match(
        /^https:\/\/api\.github\.com(\/repositories\/[1-9][0-9]*)$/u
      )?.[1];
      if (immutableRoute !== undefined)
        return this.organizationResponse(immutableRoute, {}, signal);
    }
    return response;
  }

  async getCourseMetadataPath(
    owner: string,
    repo: string,
    metadataPath: string,
    ref: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    if (!/^(?:course\.yml|terms|terms\/[A-Za-z0-9._-]+(?:\/term\.yml)?)$/u.test(metadataPath))
      throw new Error("Only course and term metadata paths are permitted.");
    return this.organizationResponse(
      "/repos/{owner}/{repo}/contents/{path}",
      { owner, repo, path: metadataPath, ref },
      signal
    );
  }

  async getMigrationCommit(
    owner: string,
    repo: string,
    commitSha: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commitSha))
      throw new Error("An exact commit SHA is required.");
    return this.organizationResponse(
      "/repos/{owner}/{repo}/git/commits/{commit_sha}",
      { owner, repo, commit_sha: commitSha },
      signal
    );
  }

  async getMigrationTree(
    owner: string,
    repo: string,
    commitSha: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commitSha))
      throw new Error("An exact commit SHA is required.");
    return this.organizationResponse(
      "/repos/{owner}/{repo}/git/trees/{tree_sha}",
      { owner, repo, tree_sha: commitSha, recursive: "1" },
      signal
    );
  }

  async getMigrationBlob(
    owner: string,
    repo: string,
    blobSha: string,
    signal: AbortSignal
  ): Promise<GitHubOrganizationResponse> {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(blobSha))
      throw new Error("An exact blob SHA is required.");
    return this.organizationResponse(
      "/repos/{owner}/{repo}/git/blobs/{file_sha}",
      { owner, repo, file_sha: blobSha },
      signal
    );
  }

  async getAuthenticatedUser(options?: { readonly signal: AbortSignal }): Promise<GitHubUser> {
    const data = await this.run(() =>
      options === undefined
        ? this.octokit.rest.users.getAuthenticated()
        : this.octokit.rest.users.getAuthenticated({
            request: { signal: options.signal, timeout: AUTHENTICATED_USER_TIMEOUT_MS }
          })
    );
    return mapUser(data);
  }

  async getRepository(owner: string, repo: string): Promise<GitHubRepository | null> {
    const data = await this.runNullable(() => this.octokit.rest.repos.get({ owner, repo }));

    return data === null ? null : mapRepository(data);
  }

  async getRepositoryBranch(
    owner: string,
    repo: string,
    branch: string
  ): Promise<GitHubRepositoryBranch | null> {
    const data = await this.runNullable(() =>
      this.octokit.rest.repos.getBranch({ owner, repo, branch })
    );
    if (data === null) return null;
    const record = asRecord(data);
    return {
      name: asString(record.name) ?? branch,
      commitSha: asString(asRecord(record.commit).sha) ?? UNKNOWN_COMMIT_SHA
    };
  }

  async getTemplateRepository(
    owner: string,
    repo: string
  ): Promise<GitHubTemplateRepository | null> {
    const repoData = await this.runNullable(() => this.octokit.rest.repos.get({ owner, repo }));
    if (repoData === null) return null;
    const repository = mapRepository(repoData);
    const repoRecord = asRecord(repoData);
    const branches = await this.listBranchNames(owner, repo);
    const files = await this.listRootFiles(owner, repo);
    const latestCommitSha = await this.getLatestCommitSha(owner, repo, repository.defaultBranch);

    return {
      ...repository,
      branches,
      files,
      isTemplate: asBoolean(repoRecord.is_template) ?? false,
      latestCommitSha
    };
  }

  async getDefaultBranchCommitSha(owner: string, repo: string): Promise<string | undefined> {
    // Omitting sha asks GitHub for its current default branch on every request.
    // Avoid a redundant repository read and a branch-name race between requests.
    return this.getCommitSha(owner, repo);
  }

  async createRepositoryFromTemplate(input: CreateFromTemplateInput): Promise<GitHubRepository> {
    const data = await this.run(() =>
      this.octokit.rest.repos.createUsingTemplate({
        description: input.description,
        include_all_branches: false,
        name: input.name,
        owner: input.owner,
        private: input.private,
        template_owner: input.templateOwner,
        template_repo: input.templateRepo
      })
    );

    return mapRepository(data);
  }

  async createRepository(input: CreateRepositoryInput): Promise<GitHubRepository> {
    const data = await this.run(() =>
      this.octokit.rest.repos.createInOrg({
        org: input.owner,
        name: input.name,
        private: input.private,
        auto_init: input.autoInitialize ?? false,
        ...(input.description === undefined ? {} : { description: input.description })
      })
    );

    return mapRepository(data);
  }

  async getUser(username: string): Promise<GitHubUser | null> {
    const data = await this.runNullable(() => this.octokit.rest.users.getByUsername({ username }));

    return data === null ? null : mapUser(data);
  }

  async setCourseRepositoryTopic(owner: string, repo: string): Promise<void> {
    const replace = this.octokit.rest.repos.replaceAllTopics;
    if (!replace) throw new Error("Repository topic configuration is unavailable.");
    const repository = asRecord(await this.run(() => this.octokit.rest.repos.get({ owner, repo })));
    const topics = repository.topics;
    if (
      !Array.isArray(topics) ||
      !topics.every((topic): topic is string => typeof topic === "string")
    )
      throw new Error("Repository topics could not be verified.");
    if (!topics.includes("graider-course"))
      await this.run(() => replace({ owner, repo, names: [...topics, "graider-course"] }));
  }

  async getTeam(org: string, teamSlug: string): Promise<GitHubTeam | null> {
    const data = await this.runNullable(() =>
      this.octokit.rest.teams.getByName({ org, team_slug: teamSlug })
    );

    if (data === null) {
      return null;
    }

    const record = asRecord(data);
    const id = asNumber(record.id);
    return {
      name: asString(record.name) ?? teamSlug,
      org,
      slug: asString(record.slug) ?? teamSlug,
      description: asString(record.description) ?? null,
      ...(id === undefined ? {} : { id })
    };
  }

  async getCollaboratorPermission(
    owner: string,
    repo: string,
    username: string
  ): Promise<GitHubPermissionState> {
    const data = await this.runNullable(() =>
      this.octokit.rest.repos.getCollaboratorPermissionLevel({
        owner,
        repo,
        username
      })
    );

    if (data === null) {
      return noPermission();
    }

    const record = asRecord(data);
    return {
      pendingInvite: false,
      permission: toPermission(asString(record.permission))
    };
  }

  async addCollaborator(input: AddCollaboratorInput): Promise<GitHubCollaboratorResult> {
    const response = await this.runResponse(() =>
      this.octokit.rest.repos.addCollaborator({
        owner: input.owner,
        permission: input.permission,
        repo: input.repo,
        username: input.username
      })
    );

    return {
      pendingInvite: response.status === HTTP_STATUS_CREATED,
      permission: input.permission,
      username: input.username
    };
  }

  async removeCollaborator(input: RemoveCollaboratorInput): Promise<void> {
    await this.run(() =>
      this.octokit.rest.repos.removeCollaborator({
        owner: input.owner,
        repo: input.repo,
        username: input.username
      })
    );
  }

  async getTeamPermission(
    owner: string,
    repo: string,
    teamSlug: string
  ): Promise<GitHubPermissionState> {
    return this.atEndpoint("GET", "/repos/{owner}/{repo}/teams", async () => {
      // The team access-check endpoint can return 204 without a permission level.
      // Only a complete repository-team listing proves the exact team's grant.
      const teams = await this.runPaginated("GET /repos/{owner}/{repo}/teams", {
        owner,
        repo,
        per_page: REPOSITORY_TEAMS_PAGE_SIZE
      });
      const unverifiable = (): GitHubClientError =>
        new GitHubClientError("api_error", "GitHub did not return a verifiable team permission.");
      if (!Array.isArray(teams) || teams.some((team) => !asString(asRecord(team).slug)))
        throw unverifiable();
      const matches = teams.map(asRecord).filter((team) => team.slug === teamSlug);
      if (matches.length === EMPTY_LENGTH) return noPermission();
      if (matches.length !== SINGLE_TEAM_MATCH_COUNT) throw unverifiable();
      const permission = toPermission(asString(matches.at(0)?.permission));
      if (permission === "none") throw unverifiable();
      return { pendingInvite: false, permission };
    });
  }

  async addTeamPermission(input: AddTeamPermissionInput): Promise<void> {
    await this.run(() =>
      this.octokit.rest.teams.addOrUpdateRepoPermissionsInOrg({
        org: input.owner,
        owner: input.owner,
        permission: input.permission,
        repo: input.repo,
        team_slug: input.teamSlug
      })
    );
  }

  async getActionsState(owner: string, repo: string): Promise<GitHubActionsState> {
    const data = await this.atEndpoint("GET", "/repos/{owner}/{repo}/actions/permissions", () =>
      this.run(() =>
        this.octokit.rest.actions.getGithubActionsPermissionsRepository({
          owner,
          repo
        })
      )
    );
    const record = asRecord(data);
    const enabled = asBoolean(record.enabled);
    if (enabled === undefined)
      throw new GitHubClientError(
        "api_error",
        "GitHub did not return a verifiable Actions enabled state.",
        {
          endpoint: "/repos/{owner}/{repo}/actions/permissions",
          requestMethod: "GET"
        }
      );
    return enabled ? "enabled" : "disabled";
  }

  async enableActions(owner: string, repo: string): Promise<void> {
    await this.atEndpoint("PUT", "/repos/{owner}/{repo}/actions/permissions", () =>
      this.run(() =>
        this.octokit.rest.actions.setGithubActionsPermissionsRepository({
          allowed_actions: "all",
          enabled: true,
          owner,
          repo
        })
      )
    );
  }

  async readRepositoryFile(
    owner: string,
    repo: string,
    filePath: string,
    ref: string
  ): Promise<GitHubRepositoryFileReadResult> {
    this.ensureAuthenticated();
    try {
      const { data } = await this.octokit.rest.repos.getContent({
        owner,
        repo,
        path: filePath,
        ref
      });
      if (Array.isArray(data)) return { status: "unsupported" };
      const record = asRecord(data);
      const content = asString(record.content);
      const blobSha = asString(record.sha);
      if (
        content === undefined ||
        blobSha === undefined ||
        (record.encoding !== undefined && record.encoding !== BASE64_ENCODING)
      ) {
        return { status: "unsupported" };
      }
      return {
        status: "found",
        file: {
          content: Buffer.from(content, BASE64_ENCODING).toString(UTF8_ENCODING),
          blobSha
        }
      };
    } catch (error) {
      if (getErrorStatus(error) === HTTP_STATUS_NOT_FOUND) return { status: "missing" };
      throw normalizeOctokitError(error);
    }
  }

  async conditionalWriteRepositoryFile(
    input: ConditionalWriteRepositoryFileInput
  ): Promise<ConditionalWriteRepositoryFileResult> {
    this.ensureAuthenticated();
    // Caller state is authoritative. This operation must never preflight or retry an upsert.
    try {
      const { data } = await this.octokit.rest.repos.createOrUpdateFileContents({
        owner: input.owner,
        repo: input.repo,
        path: input.path,
        branch: input.branch,
        message: input.message,
        content: Buffer.from(input.content, UTF8_ENCODING).toString(BASE64_ENCODING),
        ...(input.expectedBlobSha === null ? {} : { sha: input.expectedBlobSha })
      });
      const record = asRecord(data);
      const commit = asRecord(record.commit);
      return {
        status: "written",
        path: asString(asRecord(record.content).path) ?? input.path,
        commitSha: asString(commit.sha) ?? UNKNOWN_COMMIT_SHA,
        commitUrl: safeCommitUrl(commit.html_url)
      };
    } catch (error) {
      const status = error instanceof GitHubClientError ? error.statusCode : getErrorStatus(error);
      if (status === HTTP_STATUS_CONFLICT || status === HTTP_STATUS_UNPROCESSABLE_ENTITY) {
        return { status: "conflict" };
      }
      throw normalizeOctokitError(error);
    }
  }

  async getRepositoryFileContent(
    owner: string,
    repo: string,
    filePath: string,
    ref?: string
  ): Promise<string | null> {
    const data = await this.atEndpoint("GET", "/repos/{owner}/{repo}/contents/{path}", () =>
      this.runNullable(() =>
        this.octokit.rest.repos.getContent({
          owner,
          path: filePath,
          ref,
          repo
        })
      )
    );

    if (data === null || Array.isArray(data)) {
      return null;
    }

    const record = asRecord(data);
    const content = asString(record.content);

    return content === undefined
      ? null
      : Buffer.from(content, BASE64_ENCODING).toString(UTF8_ENCODING);
  }

  async getWorkflow(
    owner: string,
    repo: string,
    workflowPath: string
  ): Promise<GitHubWorkflow | null> {
    const data = await this.atEndpoint(
      "GET",
      "/repos/{owner}/{repo}/actions/workflows/{workflow_id}",
      () =>
        this.runNullable(() =>
          this.octokit.rest.actions.getWorkflow({
            owner,
            repo,
            workflow_id: workflowPath
          })
        )
    );

    if (data === null) {
      return null;
    }

    const record = asRecord(data);
    const resolvedPath = asString(record.path) ?? `.github/workflows/${workflowPath}`;
    const content = await this.getRepositoryFileContent(owner, repo, resolvedPath);
    if (content === null)
      throw new GitHubClientError(
        "api_error",
        "Workflow metadata exists but its contents could not be read. Check the workflow file and repository access, then rerun Apply.",
        {
          statusCode: HTTP_STATUS_NOT_FOUND,
          endpoint: "/repos/{owner}/{repo}/contents/{path}",
          requestMethod: "GET"
        }
      );
    const parsed = parseYaml(content, resolvedPath);
    return {
      id: asNumber(record.id) ?? UNKNOWN_ID,
      name: asString(record.name) ?? workflowPath,
      path: asString(record.path) ?? workflowPath,
      supportsDispatch:
        asString(record.state) === "active" &&
        parsed.status === "success" &&
        hasWorkflowDispatchTrigger(parsed.value)
    };
  }

  async dispatchWorkflow(input: DispatchWorkflowInput): Promise<void> {
    await this.run(() =>
      this.octokit.rest.actions.createWorkflowDispatch({
        owner: input.owner,
        ref: input.ref,
        repo: input.repo,
        workflow_id: input.workflowPath,
        ...(input.inputs === undefined ? {} : { inputs: input.inputs })
      })
    );
  }

  async listWorkflowRuns(input: ListWorkflowRunsInput): Promise<GitHubWorkflowRun[]> {
    const response =
      input.workflowPath === undefined
        ? await this.run(() =>
            this.octokit.rest.actions.listWorkflowRunsForRepo({
              owner: input.owner,
              repo: input.repo,
              ...(input.limit === undefined ? {} : { per_page: input.limit })
            })
          )
        : await this.run(() =>
            this.octokit.rest.actions.listWorkflowRuns({
              owner: input.owner,
              repo: input.repo,
              workflow_id: input.workflowPath,
              ...(input.limit === undefined ? {} : { per_page: input.limit })
            })
          );
    const record = asRecord(response);
    const runs = asArray(record.workflow_runs);

    return runs.map((run) => mapWorkflowRun(run, input.workflowPath));
  }

  async listWorkflowRunsForCommit(
    input: ListWorkflowRunsForCommitInput
  ): Promise<GitHubWorkflowRunForCommit[]> {
    const parameters = {
      owner: input.owner,
      repo: input.repo,
      workflow_id: input.workflowPath,
      status: "completed",
      ...(input.headSha === undefined ? {} : { head_sha: input.headSha }),
      ...(input.limit === undefined ? {} : { per_page: input.limit })
    };
    const runs =
      input.limit === undefined
        ? await this.runPaginated(this.octokit.rest.actions.listWorkflowRuns, parameters)
        : asArray(
            asRecord(await this.run(() => this.octokit.rest.actions.listWorkflowRuns(parameters)))
              .workflow_runs
          );

    return runs.map((run) => mapWorkflowRunForCommit(run, input.workflowPath));
  }

  async listWorkflowRunArtifacts(
    input: ListWorkflowRunArtifactsInput
  ): Promise<GitHubActionsArtifact[]> {
    const artifacts = await this.runPaginated(this.octokit.rest.actions.listWorkflowRunArtifacts, {
      owner: input.owner,
      repo: input.repo,
      run_id: input.runId
    });

    return artifacts.map(mapActionsArtifact);
  }

  async downloadArtifactArchive(input: DownloadArtifactArchiveInput): Promise<Uint8Array> {
    const archiveResponse = await this.resolveArtifactDownloadResponse(
      await this.runResponse(() =>
        this.octokit.rest.actions.downloadArtifact({
          archive_format: "zip",
          artifact_id: input.artifactId,
          owner: input.owner,
          repo: input.repo,
          request: {
            parseSuccessResponseBody: PARSE_SUCCESS_RESPONSE_BODY_DISABLED
          }
        })
      )
    );

    return Uint8Array.from(await toBuffer(archiveResponse.data));
  }

  async downloadArtifact(input: DownloadArtifactInput): Promise<DownloadedArtifact | null> {
    const artifactsData = await this.run(() =>
      this.octokit.rest.actions.listWorkflowRunArtifacts({
        owner: input.owner,
        repo: input.repo,
        run_id: input.runId
      })
    );
    const artifactsRecord = asRecord(artifactsData);
    const artifacts = asArray(artifactsRecord.artifacts);
    const artifact = artifacts
      .map(asRecord)
      .find((candidate) => asString(candidate.name) === input.artifactName);

    if (artifact === undefined) {
      return null;
    }
    const artifactId = asNumber(artifact.id);
    if (artifactId === undefined) {
      return null;
    }
    const archiveResponse = await this.resolveArtifactDownloadResponse(
      await this.runResponse(() =>
        this.octokit.rest.actions.downloadArtifact({
          archive_format: "zip",
          artifact_id: artifactId,
          owner: input.owner,
          repo: input.repo,
          request: {
            parseSuccessResponseBody: PARSE_SUCCESS_RESPONSE_BODY_DISABLED
          }
        })
      )
    );
    const archiveBuffer = await toBuffer(archiveResponse.data);
    const files = extractZipTextFiles(archiveBuffer);

    if (Object.keys(files).length === EMPTY_LENGTH) {
      throw createArtifactDecodeError();
    }

    return {
      files,
      name: input.artifactName
    };
  }

  private async resolveArtifactDownloadResponse(
    response: OctokitResponseLike
  ): Promise<OctokitResponseLike> {
    if (response.status !== HTTP_STATUS_FOUND) {
      return response;
    }

    const location =
      response.headers?.[LOCATION_HEADER] ?? response.headers?.[LOCATION_HEADER_ALTERNATE];

    if (location === undefined || location.length === EMPTY_LENGTH) {
      throw createArtifactDecodeError();
    }

    return this.runResponse(() =>
      this.octokit.request({
        method: GET_METHOD,
        url: location,
        request: {
          parseSuccessResponseBody: PARSE_SUCCESS_RESPONSE_BODY_DISABLED
        }
      })
    );
  }

  async archiveRepository(owner: string, repo: string): Promise<void> {
    await this.run(() => this.octokit.rest.repos.update({ archived: true, owner, repo }));
  }

  async writeRepositoryFile(input: WriteRepositoryFileInput): Promise<GitHubFileWriteResult> {
    let existingSha: string | undefined;
    let contentsRead = false;
    return withGitHubRetry(async () => {
      if (!contentsRead) {
        existingSha = await this.getExistingFileSha(input);
        contentsRead = true;
      }
      // A lost PUT response may hide a committed write. Reuse the original
      // precondition so retries cannot adopt a later file version.
      return this.writeRepositoryFileOnce(input, existingSha);
    });
  }

  async findPullRequest(
    owner: string,
    repo: string,
    head: string,
    base: string
  ): Promise<GitHubPullRequest | null> {
    const data = await this.run<unknown[]>(() =>
      this.octokit.rest.pulls.list({ owner, repo, head: `${owner}:${head}`, base, state: "all" })
    );
    const first = Array.isArray(data) ? data[0] : undefined;
    return first === undefined ? null : mapPullRequest(first);
  }

  async createPullRequest(input: CreatePullRequestInput): Promise<GitHubPullRequest> {
    return mapPullRequest(await this.run(() => this.octokit.rest.pulls.create(input)));
  }

  async deleteRepositoryBranch(
    owner: string,
    repo: string,
    branch: string,
    defaultBranch: string
  ): Promise<void> {
    if (branch === defaultBranch) throw new Error("Refusing to delete the default branch.");
    await this.runNullable(() =>
      this.octokit.rest.git.deleteRef({ owner, repo, ref: `heads/${branch}` })
    );
  }

  private async writeRepositoryFileOnce(
    input: WriteRepositoryFileInput,
    existingSha: string | undefined
  ): Promise<GitHubFileWriteResult> {
    const response = await this.atEndpoint("PUT", "/repos/{owner}/{repo}/contents/{path}", () =>
      this.run(() =>
        this.octokit.rest.repos.createOrUpdateFileContents({
          branch: input.branch,
          content: Buffer.from(input.content, UTF8_ENCODING).toString(BASE64_ENCODING),
          message: input.message,
          owner: input.owner,
          path: input.path,
          repo: input.repo,
          ...(existingSha === undefined ? {} : { sha: existingSha })
        })
      )
    );
    const record = asRecord(response);
    const content = asRecord(record.content);
    const commit = asRecord(record.commit);

    return {
      commitSha: asString(commit.sha) ?? UNKNOWN_COMMIT_SHA,
      path: asString(content.path) ?? input.path
    };
  }

  private async listBranchNames(owner: string, repo: string): Promise<string[]> {
    const branches = await this.runPaginated(this.octokit.rest.repos.listBranches, { owner, repo });
    return branches
      .map(asRecord)
      .map((branch) => asString(branch.name))
      .filter((name): name is string => name !== undefined);
  }

  private async listRootFiles(owner: string, repo: string): Promise<string[]> {
    const data = await this.runNullable(() =>
      this.octokit.rest.repos.getContent({
        owner,
        path: ROOT_CONTENT_PATH,
        repo
      })
    );

    if (data === null) {
      return [];
    }

    return asArray(data)
      .map(asRecord)
      .map((file) => asString(file.name))
      .filter((name): name is string => name !== undefined);
  }

  private async getLatestCommitSha(owner: string, repo: string, branch: string): Promise<string> {
    return (await this.getCommitSha(owner, repo, branch)) ?? UNKNOWN_COMMIT_SHA;
  }

  private async getCommitSha(
    owner: string,
    repo: string,
    branch?: string
  ): Promise<string | undefined> {
    const data = await this.runNullable(() =>
      this.octokit.rest.repos.listCommits({
        owner,
        per_page: FIRST_PAGE_LIMIT,
        repo,
        ...(branch === undefined ? {} : { sha: branch })
      })
    );

    const commit = asArray(data).map(asRecord).at(0);
    return commit === undefined ? undefined : asString(commit.sha);
  }

  private async getExistingFileSha(input: WriteRepositoryFileInput): Promise<string | undefined> {
    const data = await this.atEndpoint("GET", "/repos/{owner}/{repo}/contents/{path}", () =>
      this.runNullable(() =>
        this.octokit.rest.repos.getContent({
          owner: input.owner,
          path: input.path,
          ref: input.branch,
          repo: input.repo
        })
      )
    );

    if (data === null || Array.isArray(data)) {
      return undefined;
    }

    return asString(asRecord(data).sha);
  }

  private async run<T>(operation: () => Promise<OctokitResponseLike>): Promise<T> {
    const response = await this.runResponse(operation);
    return response.data as T;
  }

  // Fixed route templates only: never copy request URLs, headers or bodies into diagnostics.
  private async atEndpoint<T>(
    requestMethod: "GET" | "PUT",
    endpoint: string,
    operation: () => Promise<T>
  ): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      const normalized = normalizeOctokitError(error);
      throw new GitHubClientError(normalized.kind, normalized.message, {
        ...(normalized.statusCode === undefined ? {} : { statusCode: normalized.statusCode }),
        ...(normalized.retryAfterSeconds === undefined
          ? {}
          : { retryAfterSeconds: normalized.retryAfterSeconds }),
        endpoint,
        requestMethod
      });
    }
  }

  private async runNullable<T>(operation: () => Promise<OctokitResponseLike>): Promise<T | null> {
    this.ensureAuthenticated();

    try {
      const response = await withNullableGitHubRead(operation);
      return response.data as T;
    } catch (error) {
      if (getErrorStatus(error) === HTTP_STATUS_NOT_FOUND) {
        return null;
      }

      throw normalizeOctokitError(error);
    }
  }

  private async runPaginated(method: unknown, parameters: OctokitParameters): Promise<unknown[]> {
    this.ensureAuthenticated();

    try {
      return await this.octokit.paginate(method, parameters);
    } catch (error) {
      throw normalizeOctokitError(error);
    }
  }

  private async runResponse(
    operation: () => Promise<OctokitResponseLike>
  ): Promise<OctokitResponseLike> {
    this.ensureAuthenticated();

    try {
      return await operation();
    } catch (error) {
      throw normalizeOctokitError(error);
    }
  }

  private ensureAuthenticated(): void {
    if (this.token === undefined) {
      throw new GitHubClientError("auth_missing", "GitHub token is not configured.");
    }
  }
}

function normalizeToken(token: string | undefined): string | undefined {
  const normalized = token?.trim();
  return normalized === undefined || normalized.length === EMPTY_LENGTH ? undefined : normalized;
}

function normalizeOctokitError(error: unknown): GitHubClientError {
  if (error instanceof GitHubClientError) {
    return error;
  }

  const status = getErrorStatus(error);
  const retryAfterSeconds = getRetryAfterSeconds(error);
  const apiMessage = getSafeApiMessage(error);
  const statusOptions = status === undefined ? {} : { statusCode: status };

  if (status === HTTP_STATUS_UNAUTHORIZED) {
    return new GitHubClientError(
      "auth_failed",
      formatHttpErrorMessage("GitHub authentication failed", status, apiMessage),
      statusOptions
    );
  }

  if (
    status === HTTP_STATUS_TOO_MANY_REQUESTS ||
    (status === HTTP_STATUS_FORBIDDEN && isRateLimitError(error))
  ) {
    const options = {
      ...statusOptions,
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds })
    };
    return new GitHubClientError(
      "rate_limited",
      formatHttpErrorMessage("GitHub rate limit was reached", status, apiMessage),
      options
    );
  }

  if (status === HTTP_STATUS_FORBIDDEN) {
    return new GitHubClientError(
      "permission_denied",
      formatHttpErrorMessage("GitHub permission was denied", status, apiMessage),
      statusOptions
    );
  }

  if (status !== undefined && status >= HTTP_STATUS_SERVER_ERROR_MIN) {
    return new GitHubClientError(
      "api_error",
      formatHttpErrorMessage("GitHub API request failed", status, apiMessage),
      statusOptions
    );
  }

  if (status !== undefined) {
    return new GitHubClientError(
      "api_error",
      formatHttpErrorMessage("GitHub API request failed", status, apiMessage),
      statusOptions
    );
  }

  return new GitHubClientError("network_error", "GitHub network request failed.");
}

function formatHttpErrorMessage(
  prefix: string,
  status: number,
  apiMessage: string | undefined
): string {
  return apiMessage === undefined
    ? `${prefix} (HTTP ${String(status)}).`
    : `${prefix} (HTTP ${String(status)}: ${apiMessage}).`;
}

function getSafeApiMessage(error: unknown): string | undefined {
  const record = asRecord(error);
  const responseMessage = asString(asRecord(asRecord(record.response).data).message);
  const normalized = responseMessage?.replace(/[\r\n]+/gu, " ").trim();

  return normalized === undefined ||
    normalized.length === EMPTY_LENGTH ||
    normalized.length > MAX_SAFE_API_MESSAGE_LENGTH
    ? undefined
    : normalized;
}

function createArtifactDecodeError(): GitHubClientError {
  return new GitHubClientError("api_error", "GitHub artifact download could not be decoded.");
}

function getErrorStatus(error: unknown): number | undefined {
  const record = asRecord(error);
  return asNumber(record.status);
}

function getRetryAfterSeconds(error: unknown): number | undefined {
  const headers = getErrorHeaders(error);
  const retryAfter = headers["retry-after"] ?? headers["Retry-After"];
  return typeof retryAfter === "string" ? Number.parseInt(retryAfter, DECIMAL_RADIX) : undefined;
}

function isRateLimitError(error: unknown): boolean {
  const headers = getErrorHeaders(error);
  const remaining = headers["x-ratelimit-remaining"] ?? headers["X-RateLimit-Remaining"];
  const message = asString(asRecord(error).message)?.toLowerCase() ?? "";

  return (
    remaining === "0" || headers["retry-after"] !== undefined || message.includes("rate limit")
  );
}

function getErrorHeaders(error: unknown): Record<string, string | undefined> {
  const response = asRecord(asRecord(error).response);
  const headers = asRecord(response.headers);
  const normalized: Record<string, string | undefined> = {};

  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      normalized[key] = value;
    }
  }

  return normalized;
}

function mapUser(value: unknown): GitHubUser {
  const record = asRecord(value);
  const id = asNumber(record.id);
  const name = asString(record.name);
  const displayName = name === undefined ? {} : { name };

  if (id === undefined) {
    return {
      ...displayName,
      username: asString(record.login) ?? ""
    };
  }

  return {
    id,
    ...displayName,
    username: asString(record.login) ?? ""
  };
}

function mapRepository(value: unknown): GitHubRepository {
  const record = asRecord(value);
  const ownerRecord = asRecord(record.owner);
  const owner = asString(ownerRecord.login) ?? "";
  const name = asString(record.name) ?? "";

  return {
    archived: asBoolean(record.archived) ?? false,
    defaultBranch: asString(record.default_branch) ?? DEFAULT_BRANCH_FALLBACK,
    fullName: asString(record.full_name) ?? `${owner}/${name}`,
    htmlUrl: asString(record.html_url) ?? "",
    id: asNumber(record.id) ?? UNKNOWN_ID,
    name,
    owner,
    private: asBoolean(record.private) ?? true
  };
}

function mapWorkflowRun(value: unknown, workflowPath: string | undefined): GitHubWorkflowRun {
  const record = asRecord(value);
  const runUrl = asString(record.html_url);
  const event = asString(record.event);
  const startedAt = asString(record.run_started_at);
  const runAttempt = asNumber(record.run_attempt);

  return {
    ...(runAttempt === undefined ? {} : { runAttempt }),
    conclusion: toWorkflowConclusion(record.conclusion),
    createdAt: asString(record.created_at) ?? "",
    headSha: asString(record.head_sha) ?? "",
    id: asNumber(record.id) ?? UNKNOWN_ID,
    status: toWorkflowStatus(record.status),
    updatedAt: asString(record.updated_at) ?? "",
    workflowPath: asString(record.path) ?? workflowPath ?? "",
    ...(runUrl === undefined ? {} : { runUrl }),
    ...(event === undefined ? {} : { event }),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(asString(record.status) === "completed"
      ? { completedAt: asString(record.updated_at) ?? "" }
      : {})
  };
}

function mapWorkflowRunForCommit(value: unknown, workflowPath: string): GitHubWorkflowRunForCommit {
  const record = asRecord(value);
  return {
    ...mapWorkflowRun(value, workflowPath),
    runAttempt: asNumber(record.run_attempt) ?? 1
  };
}

function mapActionsArtifact(value: unknown): GitHubActionsArtifact {
  const record = asRecord(value);
  return {
    id: asNumber(record.id) ?? UNKNOWN_ID,
    name: asString(record.name) ?? "",
    sizeInBytes: asNumber(record.size_in_bytes) ?? 0,
    expired: asBoolean(record.expired) ?? false,
    createdAt: asString(record.created_at) ?? "",
    updatedAt: asString(record.updated_at) ?? ""
  };
}

function toPermission(value: string | undefined): GitHubPermission {
  const allowed: GitHubPermission[] = ["none", "pull", "triage", "push", "maintain", "admin"];
  return value !== undefined && allowed.includes(value as GitHubPermission)
    ? (value as GitHubPermission)
    : "none";
}

function toWorkflowStatus(value: unknown): GitHubWorkflowRunStatus {
  const status = asString(value);
  if (status === "queued" || status === "in_progress" || status === "completed") {
    return status;
  }

  return "queued";
}

function toWorkflowConclusion(value: unknown): GitHubWorkflowRunConclusion {
  const conclusion = asString(value);
  if (
    conclusion === "success" ||
    conclusion === "failure" ||
    conclusion === "cancelled" ||
    conclusion === "skipped" ||
    conclusion === "neutral" ||
    conclusion === "timed_out" ||
    conclusion === "action_required"
  ) {
    return conclusion;
  }

  return null;
}

function noPermission(): GitHubPermissionState {
  return {
    pendingInvite: false,
    permission: "none"
  };
}

function extractZipTextFiles(buffer: Buffer): Record<string, string> {
  const centralDirectoryFiles = extractZipTextFilesFromCentralDirectory(buffer);

  if (Object.keys(centralDirectoryFiles).length !== EMPTY_LENGTH) {
    return centralDirectoryFiles;
  }

  return extractZipTextFilesFromLocalHeaders(buffer);
}

function extractZipTextFilesFromCentralDirectory(buffer: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  const directory = findZipCentralDirectory(buffer);

  if (directory === undefined) {
    return files;
  }

  const directoryEnd = Math.min(directory.offset + directory.size, buffer.length);

  for (
    let offset = directory.offset, remainingEntries = directory.entries, scanning = true;
    scanning &&
    remainingEntries > EMPTY_LENGTH &&
    offset + ZIP_MIN_CENTRAL_DIRECTORY_FILE_HEADER_BYTES <= directoryEnd;
    remainingEntries -= SINGLE_BYTE_STEP
  ) {
    const signature = buffer.readUInt32LE(offset);

    if (signature !== ZIP_CENTRAL_DIRECTORY_FILE_HEADER_SIGNATURE) {
      scanning = false;
    } else {
      const fileNameLength = buffer.readUInt16LE(offset + ZIP_CENTRAL_FILE_NAME_LENGTH_OFFSET);
      const extraFieldLength = buffer.readUInt16LE(offset + ZIP_CENTRAL_EXTRA_FIELD_LENGTH_OFFSET);
      const fileCommentLength = buffer.readUInt16LE(
        offset + ZIP_CENTRAL_FILE_COMMENT_LENGTH_OFFSET
      );
      const nameStart = offset + ZIP_CENTRAL_FILE_NAME_OFFSET;
      const nameEnd = nameStart + fileNameLength;
      const nextOffset = nameEnd + extraFieldLength + fileCommentLength;

      if (nextOffset > directoryEnd) {
        scanning = false;
      } else {
        const compressionMethod = buffer.readUInt16LE(
          offset + ZIP_CENTRAL_COMPRESSION_METHOD_OFFSET
        );
        const compressedSize = buffer.readUInt32LE(offset + ZIP_CENTRAL_COMPRESSED_SIZE_OFFSET);
        const localHeaderOffset = buffer.readUInt32LE(offset + ZIP_CENTRAL_LOCAL_HEADER_OFFSET);
        const name = normalizeZipEntryPath(
          buffer.subarray(nameStart, nameEnd).toString(UTF8_ENCODING)
        );
        const content = extractZipEntryContent(
          buffer,
          localHeaderOffset,
          compressedSize,
          compressionMethod
        );

        if (content !== undefined && name.length > EMPTY_LENGTH && !name.endsWith("/")) {
          files[name] = content.toString(UTF8_ENCODING);
        }

        offset = nextOffset;
      }
    }
  }

  return files;
}

function extractZipTextFilesFromLocalHeaders(buffer: Buffer): Record<string, string> {
  const files: Record<string, string> = {};

  for (
    let offset = 0, scanning = true;
    scanning && offset + ZIP_MIN_LOCAL_FILE_HEADER_BYTES <= buffer.length;
  ) {
    const signature = buffer.readUInt32LE(offset);

    if (signature !== ZIP_LOCAL_FILE_HEADER_SIGNATURE) {
      scanning = false;
    } else {
      const flags = buffer.readUInt16LE(offset + ZIP_GENERAL_PURPOSE_FLAG_OFFSET);
      const compressionMethod = buffer.readUInt16LE(offset + ZIP_COMPRESSION_METHOD_OFFSET);
      const compressedSize = buffer.readUInt32LE(offset + ZIP_COMPRESSED_SIZE_OFFSET);
      const fileNameLength = buffer.readUInt16LE(offset + ZIP_FILE_NAME_LENGTH_OFFSET);
      const extraFieldLength = buffer.readUInt16LE(offset + ZIP_EXTRA_FIELD_LENGTH_OFFSET);
      const nameStart = offset + ZIP_LOCAL_FILE_NAME_OFFSET;
      const nameEnd = nameStart + fileNameLength;
      const dataStart = nameEnd + extraFieldLength;
      const dataEnd = dataStart + compressedSize;

      if ((flags & ZIP_GENERAL_PURPOSE_DATA_DESCRIPTOR_FLAG) !== 0 || dataEnd > buffer.length) {
        scanning = false;
      } else {
        const name = normalizeZipEntryPath(
          buffer.subarray(nameStart, nameEnd).toString(UTF8_ENCODING)
        );
        const compressed = buffer.subarray(dataStart, dataEnd);
        const content =
          compressionMethod === ZIP_DEFLATE_COMPRESSION
            ? inflateRawSync(compressed)
            : compressionMethod === ZIP_STORED_COMPRESSION
              ? compressed
              : undefined;

        if (content !== undefined && name.length > EMPTY_LENGTH && !name.endsWith("/")) {
          files[name] = content.toString(UTF8_ENCODING);
        }

        offset = dataEnd;
      }
    }
  }

  return files;
}

function findZipCentralDirectory(
  buffer: Buffer
): { offset: number; size: number; entries: number } | undefined {
  const firstOffset = Math.max(
    EMPTY_LENGTH,
    buffer.length - ZIP_MIN_END_OF_CENTRAL_DIRECTORY_BYTES - ZIP_MAX_COMMENT_BYTES
  );
  let directory: { offset: number; size: number; entries: number } | undefined;

  for (
    let offset = buffer.length - ZIP_MIN_END_OF_CENTRAL_DIRECTORY_BYTES;
    directory === undefined && offset >= firstOffset;
    offset -= SINGLE_BYTE_STEP
  ) {
    const signature = buffer.readUInt32LE(offset);

    if (signature === ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE) {
      const commentLength = buffer.readUInt16LE(
        offset + ZIP_END_CENTRAL_DIRECTORY_COMMENT_LENGTH_OFFSET
      );
      const expectedEnd = offset + ZIP_MIN_END_OF_CENTRAL_DIRECTORY_BYTES + commentLength;

      if (expectedEnd <= buffer.length) {
        directory = {
          entries: buffer.readUInt16LE(offset + ZIP_END_CENTRAL_DIRECTORY_ENTRY_COUNT_OFFSET),
          offset: buffer.readUInt32LE(offset + ZIP_END_CENTRAL_DIRECTORY_OFFSET),
          size: buffer.readUInt32LE(offset + ZIP_END_CENTRAL_DIRECTORY_SIZE_OFFSET)
        };
      }
    }
  }

  return directory;
}

function extractZipEntryContent(
  buffer: Buffer,
  localHeaderOffset: number,
  compressedSize: number,
  compressionMethod: number
): Buffer | undefined {
  if (
    localHeaderOffset + ZIP_MIN_LOCAL_FILE_HEADER_BYTES > buffer.length ||
    buffer.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_FILE_HEADER_SIGNATURE
  ) {
    return undefined;
  }

  const fileNameLength = buffer.readUInt16LE(localHeaderOffset + ZIP_FILE_NAME_LENGTH_OFFSET);
  const extraFieldLength = buffer.readUInt16LE(localHeaderOffset + ZIP_EXTRA_FIELD_LENGTH_OFFSET);
  const dataStart =
    localHeaderOffset + ZIP_LOCAL_FILE_NAME_OFFSET + fileNameLength + extraFieldLength;
  const dataEnd = dataStart + compressedSize;

  if (dataEnd > buffer.length) {
    return undefined;
  }

  const compressed = buffer.subarray(dataStart, dataEnd);

  return compressionMethod === ZIP_DEFLATE_COMPRESSION
    ? inflateRawSync(compressed)
    : compressionMethod === ZIP_STORED_COMPRESSION
      ? compressed
      : undefined;
}

function normalizeZipEntryPath(filePath: string): string {
  return filePath.replace(WINDOWS_PATH_SEPARATOR_PATTERN, "/");
}

async function toBuffer(value: unknown): Promise<Buffer> {
  const directBuffer = toDirectBuffer(value);

  if (directBuffer !== undefined) {
    if (directBuffer.length === EMPTY_LENGTH) {
      throw createArtifactDecodeError();
    }

    return directBuffer;
  }

  if (isReadableStreamLike(value)) {
    return readStreamToBuffer(value);
  }

  if (isAsyncIterableLike(value)) {
    return readAsyncIterableToBuffer(value);
  }

  if (isBlobLike(value)) {
    const blobBuffer = Buffer.from(await value.arrayBuffer());

    if (blobBuffer.length === EMPTY_LENGTH) {
      throw createArtifactDecodeError();
    }

    return blobBuffer;
  }

  throw createArtifactDecodeError();
}

function toDirectBuffer(value: unknown): Buffer | undefined {
  if (Buffer.isBuffer(value)) {
    return value;
  }

  if (value instanceof ArrayBuffer) {
    return Buffer.from(value);
  }

  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }

  if (typeof value === "string") {
    return Buffer.from(value, UTF8_ENCODING);
  }

  return undefined;
}

async function readStreamToBuffer(stream: ReadableStreamLike): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];

  try {
    for (let reading = true; reading; ) {
      const result = await reader.read();

      if (result.done) {
        reading = false;
      } else {
        const chunk = toDirectBuffer(result.value);

        if (chunk !== undefined) {
          chunks.push(chunk);
        }
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  const buffer = Buffer.concat(chunks);

  if (buffer.length === EMPTY_LENGTH) {
    throw createArtifactDecodeError();
  }

  return buffer;
}

async function readAsyncIterableToBuffer(iterable: AsyncIterableLike): Promise<Buffer> {
  const chunks: Buffer[] = [];

  for await (const value of iterable) {
    const chunk = toDirectBuffer(value);

    if (chunk === undefined) {
      throw createArtifactDecodeError();
    }

    chunks.push(chunk);
  }

  const buffer = Buffer.concat(chunks);

  if (buffer.length === EMPTY_LENGTH) {
    throw createArtifactDecodeError();
  }

  return buffer;
}

function isReadableStreamLike(value: unknown): value is ReadableStreamLike {
  const candidate = asRecord(value);

  return typeof candidate.getReader === "function";
}

function isAsyncIterableLike(value: unknown): value is AsyncIterableLike {
  const candidate =
    typeof value === "object" && value !== null ? (value as AsyncIterableCandidate) : {};

  return typeof candidate[Symbol.asyncIterator] === "function";
}

function isBlobLike(value: unknown): value is BlobLike {
  const candidate = asRecord(value);

  return typeof candidate.arrayBuffer === "function";
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function mapPullRequest(value: unknown): GitHubPullRequest {
  const record = asRecord(value);
  return {
    number: asNumber(record.number) ?? UNKNOWN_ID,
    url: asString(record.html_url) ?? "",
    state: record.state === "open" ? "open" : "closed",
    merged: asBoolean(record.merged) ?? false
  };
}

function safeCommitUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "" ? value : null;
  } catch {
    return null;
  }
}
