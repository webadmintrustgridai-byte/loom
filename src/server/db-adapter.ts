import { getDefaultDataFilePath, readJsonFileSync, writeJsonFileSync } from "./json-persistence";
import {
  deleteRecord,
  generateUniqueId,
  insertRecord,
  isSheetsConfigured,
  readRecords,
  searchRecords,
  SHEET_SCHEMA,
  syncEntityToWebhook,
  updateRecord,
  type SheetTabName,
} from "./sheets";

export interface MetadataRepository {
  list<T extends Record<string, string>>(tab: SheetTabName): Promise<T[]>;
  search<T extends Record<string, string>>(tab: SheetTabName, query: string): Promise<T[]>;
  insert<T extends Record<string, unknown>>(
    tab: SheetTabName,
    record: T,
    uniqueKeys?: (keyof T)[],
  ): Promise<{ inserted: boolean; record: Record<string, string> }>;
  update(
    tab: SheetTabName,
    idColumn: string,
    idValue: string,
    updates: Record<string, unknown>,
  ): Promise<Record<string, string> | null>;
  remove(tab: SheetTabName, idColumn: string, idValue: string): Promise<boolean>;
}

function getLocalEntitiesDbPath(): string {
  return process.env["CMS_ENTITIES_DB_FILE"] || getDefaultDataFilePath("cms-entities-db.json");
}

type LocalStore = Record<string, Record<string, string>[]>;

function loadLocalStore(): LocalStore {
  const parsed = readJsonFileSync(getLocalEntitiesDbPath(), "CMS entities");
  return parsed && typeof parsed === "object" ? (parsed as LocalStore) : {};
}

function saveLocalStore(store: LocalStore): void {
  writeJsonFileSync(getLocalEntitiesDbPath(), store, "CMS entities");
}

/**
 * Google Sheets implementation of MetadataRepository with automatic local JSON fallback
 * when Google Sheets credentials are not yet configured.
 * Swap this class for a PostgresMetadataRepository later without touching API routes.
 */
export class GoogleSheetsMetadataRepository implements MetadataRepository {
  async list<T extends Record<string, string>>(tab: SheetTabName): Promise<T[]> {
    if (isSheetsConfigured()) {
      return readRecords<T>(tab);
    }
    const store = loadLocalStore();
    return (store[tab] ?? []) as T[];
  }

  async search<T extends Record<string, string>>(tab: SheetTabName, query: string): Promise<T[]> {
    if (isSheetsConfigured()) {
      return searchRecords<T>(tab, query);
    }
    const rows = await this.list<T>(tab);
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => Object.values(r).some((v) => String(v).toLowerCase().includes(q)));
  }

  async insert<T extends Record<string, unknown>>(
    tab: SheetTabName,
    record: T,
    uniqueKeys?: (keyof T)[],
  ): Promise<{ inserted: boolean; record: Record<string, string> }> {
    if (isSheetsConfigured()) {
      return insertRecord(tab, record, uniqueKeys);
    }
    const store = loadLocalStore();
    const list = store[tab] ?? [];
    const headers = SHEET_SCHEMA[tab];

    if (uniqueKeys && uniqueKeys.length > 0) {
      const dup = list.find((row) =>
        uniqueKeys.every(
          (k) =>
            String(row[String(k)] ?? "")
              .trim()
              .toLowerCase() ===
            String(record[k] ?? "")
              .trim()
              .toLowerCase(),
        ),
      );
      if (dup) return { inserted: false, record: dup };
    }

    const normalized: Record<string, string> = {};
    for (const h of headers) {
      const val = record[h];
      normalized[h] = val === undefined || val === null ? "" : String(val);
    }
    list.unshift(normalized);
    store[tab] = list;
    saveLocalStore(store);
    await syncEntityToWebhook(tab, "insert", normalized);
    return { inserted: true, record: normalized };
  }

  async update(
    tab: SheetTabName,
    idColumn: string,
    idValue: string,
    updates: Record<string, unknown>,
  ): Promise<Record<string, string> | null> {
    if (isSheetsConfigured()) {
      return updateRecord(tab, idColumn, idValue, updates);
    }
    const store = loadLocalStore();
    const list = store[tab] ?? [];
    const idx = list.findIndex((r) => r[idColumn] === idValue);
    if (idx === -1) return null;
    const current = list[idx];
    if (!current) return null;

    const merged: Record<string, string> = { ...current };
    for (const [k, v] of Object.entries(updates)) {
      merged[k] = v === undefined || v === null ? "" : String(v);
    }
    list[idx] = merged;
    store[tab] = list;
    saveLocalStore(store);
    await syncEntityToWebhook(tab, "update", merged);
    return merged;
  }

  async remove(tab: SheetTabName, idColumn: string, idValue: string): Promise<boolean> {
    if (isSheetsConfigured()) {
      return deleteRecord(tab, idColumn, idValue);
    }
    const store = loadLocalStore();
    const list = store[tab] ?? [];
    const next = list.filter((r) => r[idColumn] !== idValue);
    if (next.length === list.length) return false;
    store[tab] = next;
    saveLocalStore(store);
    await syncEntityToWebhook(tab, "delete", { [idColumn]: idValue });
    return true;
  }
}

export const metadataRepository: MetadataRepository = new GoogleSheetsMetadataRepository();
export { generateUniqueId };
