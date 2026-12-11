import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { z } from "zod";
import type { Manifest, ManifestRepositoryRecord } from "../manifest/manifest-models.js";
import { loadManifest } from "../manifest/manifest-loader.js";
import { renderManifestYaml } from "../manifest/manifest-renderer.js";
import { createTemplateSyncOperationError } from "./template-sync-failure.js";

const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_DIRECTORY_MODE = 0o700;
const OTHER_USER_PERMISSIONS = 0o077;
const WRITER_GENERATION_WIDTH = 12;
const MAX_RECEIPT_BYTES = 32768;
const LAST_GENERATION_OFFSET = -1;
const sha = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u);
const locator = z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u);
const identifier = z.number().int().positive();
const anchors = z
  .object({
    templateCommitSha: z.string().optional(),
    studentDefaultBranchCommitSha: z.string().optional(),
    templateSyncBaselineStatus: z.enum(["initialized", "baseline_required"]).optional()
  })
  .strict();
const bindingSchema = z
  .object({
    assignment: z
      .object({ courseCode: z.string(), termCode: z.string(), assignmentSlug: z.string() })
      .strict(),
    studentId: z.string(),
    repository: locator,
    repositoryId: identifier,
    templateRepository: locator,
    templateRepositoryId: identifier,
    templateBranch: z.string().min(1),
    target: sha,
    savedAnchors: anchors
  })
  .strict();
const receiptSchema = z
  .object({
    version: z.literal(1),
    operationId: z.uuid(),
    binding: bindingSchema,
    kind: z.enum(["default", "conflict"]),
    branch: z.string().min(1),
    defaultBranch: z.string().min(1),
    templateBase: sha,
    studentBaseline: sha,
    expectedHead: sha,
    parent: sha,
    intendedCommit: sha
  })
  .strict();
export type TemplateSyncReceipt = z.infer<typeof receiptSchema>;
export type TemplateSyncReceiptProof = Omit<
  TemplateSyncReceipt,
  "version" | "operationId" | "binding"
>;
export interface TemplateSyncReceiptOperation {
  read(): TemplateSyncReceipt | null;
  prepare(proof: TemplateSyncReceiptProof): void;
  assertWritable(): void;
  confirm(): void;
  completeConflict(): void;
}

export const receiptError = (detail: string) =>
  createTemplateSyncOperationError(
    "invalid_repository",
    `Template sync recovery requires attention: ${detail} Preserve the local receipt and reconcile the exact repository, ref and commit before retrying.`,
    new Error("Template synchronization receipt validation failed.")
  );
const digest = (bytes: string): string => createHash("sha256").update(bytes).digest("hex");

const syncDirectory = (directory: string): void => {
  // As in migrationPublicationStore: Windows cannot fsync directory handles.
  if (process.platform !== "win32") {
    const descriptor = fs.openSync(directory, "r");
    try {
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
  }
};

/** Same-directory durable publication; exclusive publication elects a single owner. */
export const writeTemplateSyncFile = (file: string, bytes: string, exclusive = false): void => {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const descriptor = fs.openSync(temporary, "wx", PRIVATE_FILE_MODE);
    try {
      fs.writeFileSync(descriptor, bytes, "utf8");
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    if (exclusive) fs.linkSync(temporary, file);
    else fs.renameSync(temporary, file);
    syncDirectory(path.dirname(file));
  } finally {
    fs.rmSync(temporary, { force: true });
  }
};

const readRegular = (file: string): string => {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_RECEIPT_BYTES)
    throw receiptError("the local record is not a bounded regular file.");
  if (process.platform !== "win32" && (stat.mode & OTHER_USER_PERMISSIONS) !== 0)
    throw receiptError("the local record is accessible to other users.");
  return fs.readFileSync(file, "utf8");
};
const exists = (file: string): boolean => {
  try {
    fs.lstatSync(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
};
const leaseSchema = z
  .object({ version: z.literal(1), pid: identifier, host: z.string(), nonce: z.uuid() })
  .strict();
const readLease = (file: string) => {
  try {
    return leaseSchema.parse(JSON.parse(readRegular(file)));
  } catch (error) {
    throw createTemplateSyncOperationError(
      "invalid_repository",
      "Template sync writer evidence is invalid or unsafe. Preserve the local journal and manually reconcile its ownership before retrying; no new update was pushed.",
      error
    );
  }
};
const registrySchema = z
  .object({
    version: z.literal(1),
    operationId: z.uuid(),
    state: z.enum(["prepared", "finalized"])
  })
  .strict();

/** Local, backend-owned write-ahead journal. Never imported from student Git content. */
export class TemplateSyncReceiptSession {
  private readonly directory: string;
  private readonly lease: string;
  private readonly nonce = randomUUID();
  private expectedBytes: string;
  private closed = false;
  private readonly confirmed = new Map<string, TemplateSyncReceipt>();
  private readonly assignment: Manifest["assignment"];
  private readonly templateBranch: string;

  constructor(
    private readonly manifestPath: string,
    manifest: Manifest,
    storageRoot: string
  ) {
    this.assignment = { ...manifest.assignment };
    if (manifest.template === undefined) throw receiptError("the template is missing.");
    this.templateBranch = manifest.template.branch;
    const manifestStat = fs.lstatSync(manifestPath);
    if (!manifestStat.isFile() || manifestStat.isSymbolicLink() || manifestStat.nlink !== 1)
      throw receiptError("the manifest is not a regular independent file.");
    this.expectedBytes = fs.readFileSync(manifestPath, "utf8");
    const loaded = loadManifest(manifestPath, { required: true });
    if (
      loaded.status !== "loaded" ||
      renderManifestYaml(loaded.manifest) !== renderManifestYaml(manifest)
    )
      throw receiptError("the manifest changed before the operation started.");
    const parent = fs.realpathSync.native(path.dirname(manifestPath));
    if (exists(path.join(parent, `.${path.basename(manifestPath)}.template-sync`)))
      throw receiptError(
        "a journal exists at the former manifest-adjacent location. Preserve it for manual reconciliation before using application receipt storage."
      );
    const rootStat = fs.lstatSync(storageRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink())
      throw receiptError("the application storage root is unsafe.");
    const applicationRoot = fs.realpathSync.native(storageRoot);
    const receiptsRoot = path.join(applicationRoot, "template-sync-receipts");
    this.directory = path.join(
      receiptsRoot,
      digest(path.join(parent, path.basename(manifestPath)))
    );
    for (const directory of [receiptsRoot, this.directory]) {
      if (!exists(directory)) {
        fs.mkdirSync(directory, { mode: PRIVATE_DIRECTORY_MODE });
        syncDirectory(path.dirname(directory));
      }
      const stat = fs.lstatSync(directory);
      if (
        !stat.isDirectory() ||
        stat.isSymbolicLink() ||
        (process.platform !== "win32" && (stat.mode & OTHER_USER_PERMISSIONS) !== 0)
      )
        throw receiptError("the local receipt directory is unsafe.");
    }
    const generations = this.generations();
    const previous = generations.at(LAST_GENERATION_OFFSET);
    if (previous !== undefined) {
      const owner = readLease(path.join(this.directory, previous));
      if (owner.host !== hostname()) throw receiptError("the journal belongs to another host.");
      const released = path.join(this.directory, `${previous}.done`);
      if (exists(released)) {
        if (readRegular(released) !== owner.nonce)
          throw receiptError("the writer release is invalid.");
      } else {
        let alive = true;
        try {
          process.kill(owner.pid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") alive = false;
        }
        if (alive)
          throw receiptError("another writer may still be running. Close it before recovery.");
      }
    }
    const generation = generations.length + 1;
    this.lease = `writer-${String(generation).padStart(WRITER_GENERATION_WIDTH, "0")}.json`;
    writeTemplateSyncFile(
      path.join(this.directory, this.lease),
      JSON.stringify({
        version: 1,
        pid: process.pid,
        host: hostname(),
        nonce: this.nonce
      }),
      true
    );
  }

  private generations(): string[] {
    return fs
      .readdirSync(this.directory)
      .filter((name) => /^writer-\d{12}\.json$/u.test(name))
      .sort();
  }

  assertWritable(): void {
    if (
      this.closed ||
      this.generations().at(LAST_GENERATION_OFFSET) !== this.lease ||
      readLease(path.join(this.directory, this.lease)).nonce !== this.nonce ||
      fs.readFileSync(this.manifestPath, "utf8") !== this.expectedBytes
    )
      throw receiptError(
        "a stale writer or changed manifest was detected; refresh the assignment."
      );
  }

  repository(
    record: ManifestRepositoryRecord,
    target: string,
    observedId?: number,
    templateId?: number
  ): TemplateSyncReceiptOperation {
    const saved = record.repository;
    if (
      !Number.isSafeInteger(templateId) ||
      (templateId ?? 0) <= 0 ||
      !Number.isSafeInteger(observedId ?? saved.id) ||
      (observedId ?? saved.id ?? 0) <= 0 ||
      (saved.id !== undefined && observedId !== undefined && saved.id !== observedId)
    )
      throw receiptError(
        "authenticated immutable repository identities are missing or inconsistent."
      );
    const binding = bindingSchema.parse({
      assignment: {
        courseCode: this.assignment.courseCode,
        termCode: this.assignment.termCode,
        assignmentSlug: this.assignment.assignmentSlug
      },
      studentId: record.studentId,
      repository: saved.fullName.toLowerCase(),
      repositoryId: observedId ?? saved.id,
      templateRepository: saved.templateRepository?.toLowerCase(),
      ...(templateId === undefined ? {} : { templateRepositoryId: templateId }),
      templateBranch: this.templateBranch,
      target,
      savedAnchors: {
        ...(saved.templateCommitSha === undefined
          ? {}
          : { templateCommitSha: saved.templateCommitSha }),
        ...(saved.studentDefaultBranchCommitSha === undefined
          ? {}
          : { studentDefaultBranchCommitSha: saved.studentDefaultBranchCommitSha }),
        ...(saved.templateSyncBaselineStatus === undefined
          ? {}
          : { templateSyncBaselineStatus: saved.templateSyncBaselineStatus })
      }
    });
    const file = path.join(this.directory, `${digest(record.studentId)}.receipt.json`);
    const registry = `${file}.operation`;
    const read = (): TemplateSyncReceipt | null => {
      this.assertWritable();
      const duplicate = fs
        .readdirSync(this.directory)
        .some(
          (name) =>
            name.startsWith(`${digest(record.studentId)}.`) &&
            name.endsWith(".receipt.json") &&
            name !== path.basename(file)
        );
      if (duplicate) throw receiptError("multiple local receipts name the affected repository.");
      if (!exists(file) && !exists(registry)) return null;
      try {
        if (!exists(registry))
          throw receiptError("the receipt has no trusted local operation reservation.");
        const reservation = registrySchema.parse(JSON.parse(readRegular(registry)));
        if (!exists(file)) {
          if (reservation.state === "finalized") return null;
          throw receiptError(
            "a prepared operation is missing its receipt; automatic replay is unsafe."
          );
        }
        const envelope = z
          .object({ payload: z.string(), checksum: sha })
          .strict()
          .parse(JSON.parse(readRegular(file)));
        if (digest(envelope.payload) !== envelope.checksum)
          throw receiptError("the receipt checksum is invalid.");
        const receipt = receiptSchema.parse(JSON.parse(envelope.payload));
        if (receipt.operationId !== reservation.operationId)
          throw receiptError("the receipt operation identity does not match its reservation.");
        const { savedAnchors: oldAnchors, ...oldBinding } = receipt.binding;
        const { savedAnchors: currentAnchors, ...currentBinding } = binding;
        const advanced =
          receipt.kind === "default" &&
          currentAnchors.templateCommitSha === binding.target &&
          currentAnchors.studentDefaultBranchCommitSha === receipt.intendedCommit &&
          currentAnchors.templateSyncBaselineStatus === "initialized";
        const initializedPrior =
          oldAnchors.templateSyncBaselineStatus !== "initialized" &&
          oldAnchors.studentDefaultBranchCommitSha === undefined &&
          (oldAnchors.templateCommitSha === undefined ||
            oldAnchors.templateCommitSha === receipt.templateBase) &&
          currentAnchors.templateSyncBaselineStatus === "initialized" &&
          currentAnchors.templateCommitSha === receipt.templateBase &&
          currentAnchors.studentDefaultBranchCommitSha === receipt.studentBaseline;
        if (
          JSON.stringify(oldBinding) !== JSON.stringify(currentBinding) ||
          (!advanced &&
            !initializedPrior &&
            JSON.stringify(oldAnchors) !== JSON.stringify(currentAnchors))
        )
          throw receiptError(
            "receipt identity, target or prior anchors do not match this operation."
          );
        return receipt;
      } catch (error) {
        throw receiptError(
          error instanceof Error && error.message.startsWith("Template sync")
            ? error.message
            : "the receipt is malformed or corrupt."
        );
      }
    };
    return {
      read,
      assertWritable: () => {
        this.assertWritable();
      },
      confirm: () => {
        const receipt = read();
        if (receipt === null || receipt.kind !== "default")
          throw receiptError("the prepared default-branch receipt is missing.");
        this.confirmed.set(file, receipt);
      },
      prepare: (proof) => {
        this.assertWritable();
        if (read() !== null)
          throw receiptError("another operation already has an unfinished receipt.");
        if (
          proof.templateBase !== (binding.savedAnchors.templateCommitSha ?? proof.templateBase) ||
          proof.studentBaseline !==
            (binding.savedAnchors.studentDefaultBranchCommitSha ?? proof.studentBaseline) ||
          (proof.kind === "default" &&
            (proof.parent !== proof.expectedHead || proof.branch !== proof.defaultBranch))
        )
          throw receiptError(
            "the prepared proof differs from the original synchronization anchors or ref."
          );
        const receipt = receiptSchema.parse({
          version: 1,
          operationId: randomUUID(),
          binding,
          ...proof
        });
        const payload = JSON.stringify(receipt);
        try {
          writeTemplateSyncFile(
            registry,
            JSON.stringify({ version: 1, operationId: receipt.operationId, state: "prepared" })
          );
          writeTemplateSyncFile(file, JSON.stringify({ payload, checksum: digest(payload) }), true);
        } catch (error) {
          throw createTemplateSyncOperationError(
            "invalid_repository",
            "Unable to durably save the template synchronization receipt. No push was attempted. Check local storage and manifest permissions; preserve pending operation files before retrying.",
            error
          );
        }
      },
      completeConflict: () => {
        const receipt = read();
        if (receipt?.kind !== "conflict") throw receiptError("the conflict receipt is missing.");
        writeTemplateSyncFile(
          registry,
          JSON.stringify({ version: 1, operationId: receipt.operationId, state: "finalized" })
        );
        fs.unlinkSync(file);
        syncDirectory(this.directory);
      }
    };
  }

  async checkpoint(
    manifest: Manifest,
    persist: (manifest: Manifest) => Promise<void>
  ): Promise<void> {
    this.assertWritable();
    await persist(manifest);
    this.expectedBytes = fs.readFileSync(this.manifestPath, "utf8");
    const loaded = loadManifest(this.manifestPath, { required: true });
    if (
      loaded.status !== "loaded" ||
      renderManifestYaml(loaded.manifest) !== renderManifestYaml(manifest)
    )
      throw receiptError("the checkpoint did not persist the expected anchors.");
    this.assertWritable();
    for (const [file, receipt] of this.confirmed) {
      const record = manifest.repositories.find(
        (candidate) => candidate.studentId === receipt.binding.studentId
      );
      if (
        record !== undefined &&
        record.repository.templateCommitSha === receipt.binding.target &&
        record.repository.studentDefaultBranchCommitSha === receipt.intendedCommit
      ) {
        writeTemplateSyncFile(
          `${file}.operation`,
          JSON.stringify({ version: 1, operationId: receipt.operationId, state: "finalized" })
        );
        fs.unlinkSync(file);
        syncDirectory(this.directory);
      }
    }
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      writeTemplateSyncFile(path.join(this.directory, `${this.lease}.done`), this.nonce, true);
    }
  }
}
