import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { AuditLogRecord } from "./types";
import { syncAuditLogToGoogleSheets } from "./sheets";
import { getDefaultDataFilePath, getFileMtimeMs, writeJsonFileSync } from "./json-persistence";

function getAuditDbPath(): string {
  return process.env["AUDIT_LOGS_DATABASE_FILE"] || getDefaultDataFilePath("audit-logs-db.json");
}

let cachedLogs: AuditLogRecord[] = [];
let loadedPath: string | null = null;
let loadedMtimeMs: number | null = null;

function ensureDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function loadLogs(): void {
  const dbPath = getAuditDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (loadedPath === dbPath && loadedMtimeMs === currentMtime) return;
  ensureDir(dbPath);
  try {
    if (fs.existsSync(dbPath)) {
      const raw = fs.readFileSync(dbPath, "utf-8");
      const parsed = JSON.parse(raw);
      cachedLogs = Array.isArray(parsed) ? (parsed as AuditLogRecord[]) : [];
    } else {
      cachedLogs = [];
    }
  } catch {
    cachedLogs = [];
  }
  loadedPath = dbPath;
  loadedMtimeMs = currentMtime;
}

function saveLogs(): void {
  const dbPath = getAuditDbPath();
  loadedPath = dbPath;
  loadedMtimeMs = writeJsonFileSync(dbPath, cachedLogs, "audit logs");
}

export function writeAuditLog(entry: {
  userId: string;
  userName: string;
  userEmail: string;
  userRole: string;
  ipAddress: string;
  action: string;
  result: "success" | "failure" | "denied";
  entityType: string;
  entityId: string;
  details: string;
}): AuditLogRecord {
  loadLogs();
  const record: AuditLogRecord = {
    id: `log-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    userId: entry.userId,
    userName: entry.userName,
    userEmail: entry.userEmail,
    userRole: entry.userRole,
    timestamp: new Date().toISOString(),
    ipAddress: entry.ipAddress || "127.0.0.1",
    action: entry.action,
    result: entry.result,
    entityType: entry.entityType,
    entityId: entry.entityId,
    details: entry.details,
  };

  cachedLogs.unshift(record);
  if (cachedLogs.length > 5000) {
    cachedLogs = cachedLogs.slice(0, 5000);
  }
  saveLogs();

  // Fire-and-forget Google Sheets sync so API responses remain fast
  void syncAuditLogToGoogleSheets(record).catch(() => {});

  return record;
}

export function queryAuditLogs(filters?: {
  search?: string | undefined;
  action?: string | undefined;
  result?: string | undefined;
  userId?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
  limit?: number | undefined;
}): AuditLogRecord[] {
  loadLogs();
  let rows = [...cachedLogs];

  if (filters?.search) {
    const q = filters.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.userName.toLowerCase().includes(q) ||
        r.userEmail.toLowerCase().includes(q) ||
        r.action.toLowerCase().includes(q) ||
        r.entityId.toLowerCase().includes(q) ||
        r.ipAddress.toLowerCase().includes(q) ||
        r.details.toLowerCase().includes(q),
    );
  }
  if (filters?.action && filters.action !== "all") {
    const a = filters.action.toLowerCase();
    rows = rows.filter((r) => r.action.toLowerCase().includes(a));
  }
  if (filters?.result && filters.result !== "all") {
    rows = rows.filter((r) => r.result === filters.result);
  }
  if (filters?.userId) {
    rows = rows.filter((r) => r.userId === filters.userId);
  }
  if (filters?.startDate) {
    const startMs = new Date(filters.startDate).getTime();
    if (!Number.isNaN(startMs)) {
      rows = rows.filter((r) => new Date(r.timestamp).getTime() >= startMs);
    }
  }
  if (filters?.endDate) {
    const endMs = new Date(filters.endDate).getTime() + 86_400_000;
    if (!Number.isNaN(endMs)) {
      rows = rows.filter((r) => new Date(r.timestamp).getTime() <= endMs);
    }
  }

  const limit = filters?.limit ?? 500;
  return rows.slice(0, limit);
}

export function formatAuditLogsCsv(logs: AuditLogRecord[]): string {
  const escapeCsv = (val: string) => `"${String(val || "").replace(/"/g, '""')}"`;
  const headers = [
    "Log ID",
    "Timestamp",
    "User ID",
    "User Name",
    "User Email",
    "Role",
    "IP Address",
    "Action",
    "Result",
    "Entity Type",
    "Entity ID",
    "Details",
  ].join(",");
  const rows = logs.map((l) =>
    [
      l.id,
      l.timestamp,
      l.userId,
      l.userName,
      l.userEmail,
      l.userRole,
      l.ipAddress,
      l.action,
      l.result,
      l.entityType,
      l.entityId,
      l.details,
    ]
      .map(escapeCsv)
      .join(","),
  );
  return [headers, ...rows].join("\n");
}
