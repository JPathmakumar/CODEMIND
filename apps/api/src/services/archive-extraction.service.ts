
import yauzl from "yauzl";
import path from "node:path";
import fs from "node:fs";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { isWorkspaceCredentialPath } from "../utils/ide-workspace-sync.js";

const MAX_ENTRIES = 100000;
const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MB per file
const MAX_TOTAL_SIZE = 2 * 1024 * 1024 * 1024; // 2 GB extracted
const MAX_COMPRESSION_RATIO = 100;

const EXCLUDED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".cache",
]);

export interface ExtractionResult {
  extractedFiles: number;
  skippedFiles: number;
  totalBytes: number;
  rootDirectory: string;
}

export interface ExtractionProgress {
  processedEntries: number;
  totalEntries: number;
  extractedFiles: number;
  skippedFiles: number;
  extractedBytes: number;
}

type ArchiveInput = Buffer | string;

function shouldSkipFile(relativePath: string): boolean {
  const segments = relativePath.split(/[\\/]/);

  if (
    segments.some((segment) =>
      EXCLUDED_DIRECTORIES.has(segment.toLowerCase())
    )
  ) {
    return true;
  }

  if (isWorkspaceCredentialPath(relativePath)) {
    return true;
  }

  return false;
}

function isSafeArchivePath(fileName: string): boolean {
  if (
    !fileName ||
    fileName.includes("\0") ||
    fileName.includes("\\") ||
    fileName.startsWith("/") ||
    /^[a-zA-Z]:/.test(fileName)
  ) {
    return false;
  }

  const segments = fileName.split("/");

  return segments.every(
    (segment) => segment !== ".." && segment !== "."
  );
}

function isSymbolicLink(mode: number): boolean {
  return (mode & 0o170000) === 0o120000;
}

function openArchive(input: ArchiveInput): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    const options = {
      lazyEntries: true,
      decodeStrings: true,
      validateEntrySizes: true,
      strictFileNames: true,
    };
    const callback = (error: Error | null, zipFile?: yauzl.ZipFile) => {
      if (error || !zipFile) {
        reject(error || new Error("Invalid ZIP archive."));
        return;
      }
      resolve(zipFile);
    };
    if (typeof input === "string") yauzl.open(input, options, callback);
    else yauzl.fromBuffer(input, options, callback);
  });
}

export async function extractRepositoryArchive(
  input: ArchiveInput,
  destination: string,
  options: { stripRootDirectory?: boolean; onProgress?: (progress: ExtractionProgress) => void } = {},
): Promise<ExtractionResult> {
  if (Buffer.isBuffer(input) && input.length === 0) {
    throw new Error("Cannot extract an empty archive.");
  }

  const destinationPath = path.resolve(destination);

  await fs.promises.mkdir(destinationPath, {
    recursive: true,
  });

  const zipFile = await openArchive(input);

  let extractedFiles = 0;
  let skippedFiles = 0;
  let totalBytes = 0;
  let totalEntries = 0;

  const extractedPaths = new Set<string>();

  return new Promise((resolve, reject) => {
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      zipFile.close();

      void fs.promises.rm(destinationPath, {
        recursive: true,
        force: true,
      }).finally(() => reject(error));
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      zipFile.close();

      resolve({
        extractedFiles,
        skippedFiles,
        totalBytes,
        rootDirectory: destinationPath,
      });
    };

    zipFile.on("error", fail);

    zipFile.on("entry", (entry) => {
      if (settled) return;

      void processEntry(entry).catch((error: unknown) => {
        fail(
          error instanceof Error
            ? error
            : new Error("Archive extraction failed.")
        );
      });
    });

    zipFile.on("end", finish);

    async function processEntry(
      entry: yauzl.Entry
    ): Promise<void> {
      if (settled) return;

      totalEntries++;

      if (totalEntries > MAX_ENTRIES) throw new Error("Archive contains more than the 100,000-entry extraction limit.");

      const rawName = entry.fileName;

      if (!isSafeArchivePath(rawName)) {
        throw new Error("Archive contains an unsafe file path.");
      }

      const archivePath = options.stripRootDirectory
        ? rawName.slice(rawName.indexOf("/") + 1)
        : rawName;
      const relativePath = archivePath.replace(/\/$/, "");

      if (!relativePath) {
        options.onProgress?.({
          processedEntries: totalEntries,
          totalEntries: zipFile.entryCount,
          extractedFiles,
          skippedFiles,
          extractedBytes: totalBytes,
        });
        zipFile.readEntry();
        return;
      }

      const mode = (entry.externalFileAttributes >>> 16) & 0xffff;

      if (isSymbolicLink(mode)) {
        skippedFiles++;
        options.onProgress?.({
          processedEntries: totalEntries,
          totalEntries: zipFile.entryCount,
          extractedFiles,
          skippedFiles,
          extractedBytes: totalBytes,
        });
        zipFile.readEntry();
        return;
      }

      if (shouldSkipFile(relativePath)) {
        skippedFiles++;
        options.onProgress?.({
          processedEntries: totalEntries,
          totalEntries: zipFile.entryCount,
          extractedFiles,
          skippedFiles,
          extractedBytes: totalBytes,
        });
        zipFile.readEntry();
        return;
      }

      const targetPath = path.resolve(
        destinationPath,
        ...relativePath.split("/")
      );

      if (
        targetPath !== destinationPath &&
        !targetPath.startsWith(destinationPath + path.sep)
      ) {
        throw new Error("Archive path escapes extraction directory.");
      }

      const isDirectory = rawName.endsWith("/");

      if (isDirectory) {
        await fs.promises.mkdir(targetPath, {
          recursive: true,
        });

        options.onProgress?.({
          processedEntries: totalEntries,
          totalEntries: zipFile.entryCount,
          extractedFiles,
          skippedFiles,
          extractedBytes: totalBytes,
        });
        zipFile.readEntry();
        return;
      }

      if (entry.uncompressedSize > MAX_FILE_SIZE) {
        throw new Error("An archive file exceeds the 100 MB per-file extraction limit.");
      }

      if (entry.uncompressedSize > 0 && entry.compressedSize === 0) {
        throw new Error("Invalid compressed archive entry.");
      }

      if (
        entry.compressedSize > 0 &&
        entry.uncompressedSize / entry.compressedSize >
          MAX_COMPRESSION_RATIO
      ) {
        throw new Error("Archive compression ratio is too high.");
      }

      if (totalBytes + entry.uncompressedSize > MAX_TOTAL_SIZE) {
        throw new Error("Extracted repository exceeds the 2 GB extraction limit.");
      }

      if (extractedPaths.has(targetPath)) {
        throw new Error("Archive contains duplicate file paths.");
      }

      extractedPaths.add(targetPath);

      await fs.promises.mkdir(path.dirname(targetPath), {
        recursive: true,
      });

      const readStream = await new Promise<Readable>(
  (resolveStream, rejectStream) => {
    zipFile.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        rejectStream(error || new Error("Unable to read archive entry."));
        return;
      }

      resolveStream(stream as Readable);
    });
  }
);
      const writeStream = createWriteStream(targetPath, {
        flags: "wx",
        mode: 0o600,
      });

      let fileBytes = 0;

      const onData = (chunk: Buffer) => {
        fileBytes += chunk.length;

        if (fileBytes > MAX_FILE_SIZE) {
          readStream.destroy(
            new Error("Extracted file exceeds the 100 MB per-file limit.")
          );
          return;
        }

        if (fileBytes > entry.uncompressedSize) {
          readStream.destroy(
            new Error("Archive entry exceeded its declared size.")
          );
        }
      };

      readStream.on("data", onData);

      try {
        await pipeline(readStream, writeStream);

        if (fileBytes !== entry.uncompressedSize) {
          throw new Error("Archive entry size does not match.");
        }

        totalBytes += fileBytes;
        extractedFiles++;
        options.onProgress?.({
          processedEntries: totalEntries,
          totalEntries: zipFile.entryCount,
          extractedFiles,
          skippedFiles,
          extractedBytes: totalBytes,
        });
      } catch (error) {
        await fs.promises.rm(targetPath, { force: true });
        throw error;
      } finally {
        readStream.off("data", onData);
      }

      zipFile.readEntry();
    }

    zipFile.readEntry();
  });
}
