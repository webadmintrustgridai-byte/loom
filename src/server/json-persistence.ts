import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function getDefaultDataFilePath(fileName: string): string {
  const dataDir =
    process.env["VERCEL"] === "1"
      ? path.join(os.tmpdir(), "loom-studio")
      : path.join(process.cwd(), "data");
  return path.join(dataDir, fileName);
}

/**
 * Returns the file modification timestamp in milliseconds, or null when missing.
 */
export function getFileMtimeMs(filePath: string): number | null {
  try {
    return fs.existsSync(filePath) ? fs.statSync(filePath).mtimeMs : null;
  } catch {
    return null;
  }
}

/**
 * Persists JSON to disk using a unique temp file with safe direct-write fallback on Windows lock contention.
 */
export function writeJsonFileSync(filePath: string, data: unknown, label: string): number | null {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const payload = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
  try {
    fs.writeFileSync(tmp, payload, "utf-8");
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      fs.writeFileSync(filePath, payload, "utf-8");
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (fallbackErr) {
      console.error(`Failed to persist ${label}:`, fallbackErr);
    }
  }
  return getFileMtimeMs(filePath);
}
