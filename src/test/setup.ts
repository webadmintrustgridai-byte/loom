import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";
import "@testing-library/jest-dom/vitest";

// Guarantee every test file writes ONLY to an isolated OS temp directory so workspace data/ is never polluted.
const testDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "trustgrid-vitest-"));
const defaultTestEnvPaths: Record<string, string> = {
  DATABASE_FILE: path.join(testDataRoot, "videos-db.json"),
  SUBMISSIONS_DATABASE_FILE: path.join(testDataRoot, "submissions-db.json"),
  USERS_DATABASE_FILE: path.join(testDataRoot, "users-db.json"),
  NOTIFICATIONS_DATABASE_FILE: path.join(testDataRoot, "notifications-db.json"),
  AUDIT_LOGS_DATABASE_FILE: path.join(testDataRoot, "audit-logs-db.json"),
  DAILY_REPORTS_DATABASE_FILE: path.join(testDataRoot, "daily-reports-db.json"),
  ENTERPRISE_DATABASE_FILE: path.join(testDataRoot, "enterprise-db.json"),
  CMS_ENTITIES_DB_FILE: path.join(testDataRoot, "cms-entities-db.json"),
  AVATARS_DATABASE_FILE: path.join(testDataRoot, "avatars-db.json"),
  ANALYTICS_REPORTS_FILE: path.join(testDataRoot, "analytics-reports-db.json"),
  VIDEO_STORAGE_DIR: path.join(testDataRoot, "storage", "videos"),
};

for (const [envKey, targetPath] of Object.entries(defaultTestEnvPaths)) {
  if (!process.env[envKey]) {
    process.env[envKey] = targetPath;
  }
}

afterAll(() => {
  try {
    fs.rmSync(testDataRoot, { recursive: true, force: true });
  } catch {
    // Ignore OS temp cleanup lock errors
  }
});

if (typeof window !== "undefined") {
  Object.defineProperty(window, "scrollTo", {
    writable: true,
    value: () => {},
  });

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }),
  });
}
