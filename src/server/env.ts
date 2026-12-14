import fs from "node:fs";
import path from "node:path";

let loaded = false;

/**
 * Loads server environment variables from local `.env` once at startup
 * without overriding already-set process environment values or polluting Vitest runs.
 */
export function ensureServerEnvLoaded(): void {
  if (loaded) return;
  loaded = true;
  if (process.env["VITEST"] === "true" || process.env["NODE_ENV"] === "test") return;

  try {
    const envPath = path.join(process.cwd(), ".env");
    if (!fs.existsSync(envPath)) return;
    const content = fs.readFileSync(envPath, "utf-8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore missing or unreadable .env in serverless environments
  }
}
