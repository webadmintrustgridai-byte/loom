import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Every server module keeps its records in a JSON file and re-reads the file when its
 * revision changes. When a Postgres database is configured (see durable-store.ts), these
 * files are only a per-process cache in front of the database.
 */

export class PersistenceError extends Error {
  constructor(label: string, cause: unknown) {
    super(`Could not save ${label}.`, { cause });
    this.name = "PersistenceError";
  }
}

export function getDatabaseUrl(): string | null {
  return process.env["DATABASE_URL"]?.trim() || process.env["POSTGRES_URL"]?.trim() || null;
}

function isSupabaseCacheEnabled(): boolean {
  if (
    process.env["NODE_ENV"] === "test" &&
    process.env["LOOM_ENABLE_SUPABASE_STORAGE_IN_TEST"] !== "true"
  ) {
    return false;
  }
  const url = process.env["SUPABASE_URL"]?.trim();
  const key = (
    process.env["SUPABASE_SERVICE_ROLE_KEY"] || process.env["SUPABASE_SECRET_KEY"]
  )?.trim();
  return Boolean(url && key);
}

export function isServerlessRuntime(): boolean {
  return process.env["VERCEL"] === "1" || Boolean(process.env["AWS_LAMBDA_FUNCTION_NAME"]);
}

export function getDataDir(): string {
  // A database-backed process must never mix its cache with files left by another process.
  if (getDatabaseUrl() || isSupabaseCacheEnabled()) {
    return path.join(os.tmpdir(), "loom-studio-cache", String(process.pid));
  }
  // Serverless deployments have a read-only bundle directory; only the temp directory is writable.
  if (isServerlessRuntime()) return path.join(os.tmpdir(), "loom-studio");
  return path.join(process.cwd(), "data");
}

export function getDefaultDataFilePath(fileName: string): string {
  return path.join(getDataDir(), fileName);
}

// Two writes can land in the same millisecond, so mtime alone cannot signal an outside change.
const externalRevisions = new Map<string, number>();

/** Revision marker for a data file, or null when it does not exist. Only compare for equality. */
export function getFileMtimeMs(filePath: string): number | null {
  try {
    const mtime = fs.existsSync(filePath) ? fs.statSync(filePath).mtimeMs : null;
    return mtime === null ? null : mtime + (externalRevisions.get(filePath) ?? 0);
  } catch {
    return null;
  }
}

type PersistListener = (filePath: string, data: unknown) => void;
let persistListener: PersistListener | null = null;

export function setPersistListener(listener: PersistListener | null): void {
  persistListener = listener;
}

function writeFileAtomically(filePath: string, data: unknown, label: string): void {
  const payload = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tmp, payload, "utf-8");
    try {
      fs.renameSync(tmp, filePath);
    } catch {
      // Windows refuses to replace a file another process has open; write it in place instead.
      fs.writeFileSync(filePath, payload, "utf-8");
      fs.rmSync(tmp, { force: true });
    }
  } catch (cause) {
    fs.rmSync(tmp, { force: true });
    console.error(`[persistence] Failed to save ${label}:`, cause);
    throw new PersistenceError(label, cause);
  }
}

/** Saves a collection. Throws PersistenceError, so callers never report success for lost data. */
export function writeJsonFileSync(filePath: string, data: unknown, label: string): number | null {
  writeFileAtomically(filePath, data, label);
  persistListener?.(filePath, data);
  return getFileMtimeMs(filePath);
}

/** Replaces a cached collection with newer database contents without queueing it as a change. */
export function replaceCachedJsonFile(filePath: string, data: unknown, label: string): void {
  writeFileAtomically(filePath, data, label);
  externalRevisions.set(filePath, (externalRevisions.get(filePath) ?? 0) + 1);
}

/**
 * Reads a collection. A damaged file is moved aside instead of being treated as empty, because
 * the next save would otherwise overwrite every record that could still be recovered from it.
 */
export function readJsonFileSync(filePath: string, label: string): unknown {
  if (!fs.existsSync(filePath)) return undefined;
  const raw = fs.readFileSync(filePath, "utf-8");
  if (!raw.trim()) return undefined;
  try {
    return JSON.parse(raw);
  } catch (error) {
    const backup = `${filePath}.corrupt-${Date.now()}`;
    fs.copyFileSync(filePath, backup);
    console.error(`[persistence] ${label} is not valid JSON; kept a copy at ${backup}.`, error);
    return undefined;
  }
}
