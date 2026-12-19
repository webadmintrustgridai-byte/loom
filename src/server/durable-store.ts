import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import type postgres from "postgres";
import {
  getDatabaseUrl,
  getDefaultDataFilePath,
  isServerlessRuntime,
  readJsonFileSync,
  replaceCachedJsonFile,
  setPersistListener,
} from "./json-persistence";
import {
  checkSupabaseStateBucket,
  deleteSupabaseStateObjects,
  encodeStateObjectId,
  isSupabaseStorageConfigured,
  listSupabaseStateObjects,
  readSupabaseStateObject,
  writeSupabaseStateObject,
} from "./supabase-storage";

/**
 * Postgres persistence for serverless hosting, where local files disappear between requests
 * and are never shared between instances.
 *
 * Each request pulls the records that changed since its last pull into the local JSON cache,
 * runs unchanged application code against that cache, then writes its own changes back in one
 * transaction. Without DATABASE_URL every function here is a no-op and files are used directly.
 */

type CollectionSpec = {
  envKey: string;
  fileName: string;
  idField: string;
  /** Newest-first ordering, which the JSON stores maintain by inserting at the front. */
  sortField: string;
  /** Rows are never edited, so saves only need to look for new ids. */
  appendOnly?: boolean;
  /** Reject a save when another instance changed the same record first. */
  strict?: boolean;
  /** Loaded only for requests that need it, because the collection can be large. */
  lazy?: boolean;
  /** The file holds one object rather than a list of records. */
  singleDocument?: boolean;
};

const COLLECTIONS: Record<string, CollectionSpec> = {
  users: {
    envKey: "USERS_DATABASE_FILE",
    fileName: "users-db.json",
    idField: "id",
    sortField: "createdAt",
  },
  videos: {
    envKey: "DATABASE_FILE",
    fileName: "videos-db.json",
    idField: "id",
    sortField: "createdAt",
  },
  submissions: {
    envKey: "SUBMISSIONS_DATABASE_FILE",
    fileName: "submissions-db.json",
    idField: "submissionId",
    sortField: "uploadTimestamp",
    strict: true,
  },
  notifications: {
    envKey: "NOTIFICATIONS_DATABASE_FILE",
    fileName: "notifications-db.json",
    idField: "id",
    sortField: "createdAt",
  },
  audit_logs: {
    envKey: "AUDIT_LOGS_DATABASE_FILE",
    fileName: "audit-logs-db.json",
    idField: "id",
    sortField: "timestamp",
    appendOnly: true,
    lazy: true,
  },
  daily_reports: {
    envKey: "DAILY_REPORTS_DATABASE_FILE",
    fileName: "daily-reports-db.json",
    idField: "id",
    sortField: "generatedAt",
    lazy: true,
  },
  analytics_reports: {
    envKey: "ANALYTICS_REPORTS_FILE",
    fileName: "analytics-reports-db.json",
    idField: "id",
    sortField: "createdAt",
    lazy: true,
  },
  avatars: {
    envKey: "AVATARS_DATABASE_FILE",
    fileName: "avatars-db.json",
    idField: "id",
    sortField: "createdAt",
    lazy: true,
  },
  enterprise: {
    envKey: "ENTERPRISE_DATABASE_FILE",
    fileName: "enterprise-db.json",
    idField: "id",
    sortField: "id",
    lazy: true,
    singleDocument: true,
  },
  cms_entities: {
    envKey: "CMS_ENTITIES_DB_FILE",
    fileName: "cms-entities-db.json",
    idField: "id",
    sortField: "id",
    lazy: true,
    singleDocument: true,
  },
};

const DOCUMENT_ID = "document";

export const SCHEMA_SQL = `
CREATE SEQUENCE IF NOT EXISTS app_records_rev;
CREATE TABLE IF NOT EXISTS app_records (
  collection text NOT NULL,
  id text NOT NULL,
  data jsonb NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  rev bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS app_records_rev_idx ON app_records (collection, rev);
CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_key
  ON app_records (lower(data->>'email')) WHERE collection = 'users' AND NOT deleted;
CREATE UNIQUE INDEX IF NOT EXISTS app_student_phone_key
  ON app_records (regexp_replace(data->>'phone', '[^0-9]', '', 'g'))
  WHERE collection = 'users' AND NOT deleted AND data->>'role' = 'student'
    AND regexp_replace(data->>'phone', '[^0-9]', '', 'g') <> '';
CREATE UNIQUE INDEX IF NOT EXISTS app_application_number_key
  ON app_records (upper(data->>'applicationNumber'))
  WHERE collection = 'users' AND NOT deleted AND data->>'applicationNumber' <> '';
CREATE UNIQUE INDEX IF NOT EXISTS app_submission_topic_key
  ON app_records ((data->>'studentId'), (data->>'assignmentId'))
  WHERE collection = 'submissions' AND NOT deleted AND data->>'assignmentId' IS NOT NULL;
CREATE TABLE IF NOT EXISTS app_rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL,
  reset_at timestamptz NOT NULL
);
-- Supabase publishes tables in this schema. Without policies, only the owner (this server) has access.
DO $$
DECLARE item regclass;
BEGIN
  FOREACH item IN ARRAY ARRAY['app_records'::regclass, 'app_rate_limits'::regclass] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = item) THEN
      EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', item);
    END IF;
  END LOOP;
END $$;
`;

// Serialises writers, so revisions always become visible to readers in increasing order.
const WRITE_LOCK_ID = 7_310_042;

export class DurableConflictError extends Error {
  readonly constraint: string | null;
  constructor(constraint: string | null) {
    super("This record was changed or created by another request.");
    this.name = "DurableConflictError";
    this.constraint = constraint;
  }
}

export class DurableUnavailableError extends Error {
  constructor(cause: unknown) {
    super("The database is temporarily unavailable.", { cause });
    this.name = "DurableUnavailableError";
  }
}

type Operation = {
  collection: string;
  id: string;
  /** Serialised record, or null for a deletion. */
  json: string | null;
  settled: Promise<Error | null>;
  settle: (error: Error | null) => void;
};

type CollectionState = {
  /** Serialised form of every record as last saved or pulled. */
  known: Map<string, string>;
  /** Database revision of each record, used to detect concurrent edits. */
  revisions: Map<string, number>;
  lastRev: number;
};

let client: postgres.Sql | null = null;
let clientUrl: string | null = null;
let schemaReady: Promise<void> | null = null;
let queue: Promise<unknown> = Promise.resolve();
const states = new Map<string, CollectionState>();
const loadedDocuments = new Set<string>();
const pulledSupabase = new Set<string>();
const supabaseVersions = new Map<string, Map<string, string>>();
const pending = new Map<string, Operation>();
const requestScope = new AsyncLocalStorage<Set<Operation>>();

function isSupabaseMode(): boolean {
  return getDatabaseUrl() === null && isSupabaseStorageConfigured();
}

export function isDurableStoreEnabled(): boolean {
  return getDatabaseUrl() !== null || isSupabaseStorageConfigured();
}

/** Where records live: survives restarts ("postgres", "supabase", "disk") or is lost with the instance. */
export function getRecordStorageMode(): "postgres" | "supabase" | "disk" | "ephemeral" {
  if (getDatabaseUrl()) return "postgres";
  if (isSupabaseStorageConfigured()) return "supabase";
  return isServerlessRuntime() ? "ephemeral" : "disk";
}

function collectionPath(name: string): string {
  const spec = COLLECTIONS[name]!;
  return process.env[spec.envKey] || getDefaultDataFilePath(spec.fileName);
}

function collectionForPath(filePath: string): string | null {
  const resolved = path.resolve(filePath);
  return (
    Object.keys(COLLECTIONS).find((name) => path.resolve(collectionPath(name)) === resolved) ?? null
  );
}

function stateFor(collection: string): CollectionState {
  let state = states.get(collection);
  if (!state) {
    state = { known: new Map(), revisions: new Map(), lastRev: 0 };
    states.set(collection, state);
  }
  return state;
}

function operationKey(collection: string, id: string): string {
  return `${collection}\u0000${id}`;
}

function enqueueOperation(collection: string, id: string, json: string | null): void {
  const key = operationKey(collection, id);
  const superseded = pending.get(key);
  let settle!: (error: Error | null) => void;
  const settled = new Promise<Error | null>((resolve) => {
    settle = resolve;
  });
  const operation: Operation = { collection, id, json, settled, settle };
  // A newer save of the same record decides the outcome of the one it replaces.
  if (superseded) void settled.then(superseded.settle);
  pending.set(key, operation);
  requestScope.getStore()?.add(operation);
}

function toRecordMap(collection: string, data: unknown): Map<string, string> {
  const spec = COLLECTIONS[collection]!;
  const records = new Map<string, string>();
  if (spec.singleDocument) {
    records.set(DOCUMENT_ID, JSON.stringify(data));
    return records;
  }
  for (const row of Array.isArray(data) ? (data as Record<string, unknown>[]) : []) {
    const id = row?.[spec.idField];
    if (typeof id !== "string" || !id) continue;
    records.set(
      id,
      spec.appendOnly && stateFor(collection).known.has(id) ? "" : JSON.stringify(row),
    );
  }
  return records;
}

function trackLocalSave(filePath: string, data: unknown): void {
  const collection = collectionForPath(filePath);
  if (!collection) return;
  const { known } = stateFor(collection);
  if (COLLECTIONS[collection]!.singleDocument && !loadedDocuments.has(collection)) {
    // Saving a document this process never loaded would replace it with a partial copy.
    console.error(`[database] Skipped saving ${collection}: it was not loaded for this request.`);
    return;
  }
  const appendOnly = COLLECTIONS[collection]!.appendOnly === true;
  const next = toRecordMap(collection, data);
  for (const [id, json] of next) {
    if (appendOnly ? known.has(id) : known.get(id) === json) continue;
    enqueueOperation(collection, id, json);
    known.set(id, appendOnly ? "" : json);
  }
  for (const id of [...known.keys()]) {
    if (next.has(id)) continue;
    enqueueOperation(collection, id, null);
    known.delete(id);
  }
}

async function getClient(): Promise<postgres.Sql> {
  const url = getDatabaseUrl();
  if (!url) throw new Error("DATABASE_URL is not configured.");
  if (!client || clientUrl !== url) {
    const { default: connect } = await import("postgres");
    client = connect(url, {
      max: 3,
      idle_timeout: 20,
      connect_timeout: 10,
      // Hosted Postgres is usually reached through a transaction pooler without prepared statements.
      prepare: false,
      onnotice: () => {},
    });
    clientUrl = url;
    schemaReady = null;
    setPersistListener(trackLocalSave);
  }
  const sql = client;
  schemaReady ??= sql
    .begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${WRITE_LOCK_ID})`;
      await tx.unsafe(SCHEMA_SQL).simple();
    })
    .then(() => undefined);
  try {
    await schemaReady;
  } catch (error) {
    schemaReady = null;
    throw error;
  }
  return sql;
}

/** Runs database work one task at a time, because all of it shares the same local cache. */
function exclusively<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

type Row = { collection: string; id: string; data: unknown; deleted: boolean; rev: string };

function applyRemoteRows(collection: string, rows: Row[]): void {
  const spec = COLLECTIONS[collection]!;
  const state = stateFor(collection);
  const file = collectionPath(collection);

  if (spec.singleDocument) {
    for (const row of rows) {
      state.lastRev = Math.max(state.lastRev, Number(row.rev));
      if (row.deleted || pending.has(operationKey(collection, row.id))) continue;
      state.known.set(DOCUMENT_ID, JSON.stringify(row.data));
      replaceCachedJsonFile(file, row.data, collection);
    }
    return;
  }

  const current = readJsonFileSync(file, collection);
  const records = new Map<string, Record<string, unknown>>();
  for (const row of Array.isArray(current) ? (current as Record<string, unknown>[]) : []) {
    records.set(String(row[spec.idField]), row);
  }
  for (const row of rows) {
    state.lastRev = Math.max(state.lastRev, Number(row.rev));
    // Keep a local edit that has not been written yet; its save decides who wins.
    if (pending.has(operationKey(collection, row.id))) continue;
    if (row.deleted) {
      records.delete(row.id);
      state.known.delete(row.id);
      state.revisions.delete(row.id);
    } else {
      const record = row.data as Record<string, unknown>;
      records.set(row.id, record);
      state.known.set(row.id, spec.appendOnly ? "" : JSON.stringify(record));
      state.revisions.set(row.id, Number(row.rev));
    }
  }
  const sorted = [...records.values()].sort((a, b) =>
    String(b[spec.sortField] ?? "").localeCompare(String(a[spec.sortField] ?? "")),
  );
  replaceCachedJsonFile(file, sorted, collection);
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await fn(items[idx]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, () => worker()),
  );
  return results;
}

async function pullCollectionFromSupabase(collection: string): Promise<void> {
  const spec = COLLECTIONS[collection]!;
  const state = stateFor(collection);
  const file = collectionPath(collection);
  let versions = supabaseVersions.get(collection);
  if (!versions) {
    versions = new Map();
    supabaseVersions.set(collection, versions);
  }

  const remoteItems = await listSupabaseStateObjects(collection);
  const remoteByName = new Map<string, string>();
  for (const item of remoteItems) {
    const version = `${item.updated_at ?? ""}|${item.metadata?.eTag ?? ""}`;
    remoteByName.set(item.name, version);
  }

  const removedNames: string[] = [];
  for (const prevName of versions.keys()) {
    if (!remoteByName.has(prevName)) removedNames.push(prevName);
  }
  const changedNames: string[] = [];
  for (const [name, version] of remoteByName) {
    if (versions.get(name) !== version) changedNames.push(name);
  }

  const firstPull = !pulledSupabase.has(collection);
  if (!firstPull && removedNames.length === 0 && changedNames.length === 0) {
    if (spec.singleDocument) loadedDocuments.add(collection);
    return;
  }

  const downloads = await mapPool(changedNames, 10, async (name) => {
    const raw = await readSupabaseStateObject(`${collection}/${name}`);
    return { name, raw, version: remoteByName.get(name)! };
  });

  if (spec.singleDocument) {
    for (const removed of removedNames) versions.delete(removed);
    const docItem = downloads.find((d) => d.raw !== null);
    if (docItem?.raw && !pending.has(operationKey(collection, DOCUMENT_ID))) {
      const parsed = JSON.parse(docItem.raw) as Record<string, unknown>;
      state.known.set(DOCUMENT_ID, docItem.raw);
      versions.set(docItem.name, docItem.version);
      replaceCachedJsonFile(file, parsed, collection);
    } else if (firstPull && remoteItems.length === 0 && readJsonFileSync(file, collection) === undefined) {
      replaceCachedJsonFile(file, {}, collection);
    }
    pulledSupabase.add(collection);
    loadedDocuments.add(collection);
    return;
  }

  const current = readJsonFileSync(file, collection);
  const records = new Map<string, Record<string, unknown>>();
  for (const row of Array.isArray(current) ? (current as Record<string, unknown>[]) : []) {
    const id = row?.[spec.idField];
    if (typeof id === "string" && id) records.set(id, row);
  }

  for (const removed of removedNames) {
    versions.delete(removed);
    for (const [id] of records) {
      if (encodeStateObjectId(id) === removed && !pending.has(operationKey(collection, id))) {
        records.delete(id);
        state.known.delete(id);
      }
    }
  }

  for (const item of downloads) {
    if (item.raw === null) {
      versions.delete(item.name);
      continue;
    }
    try {
      const record = JSON.parse(item.raw) as Record<string, unknown>;
      const id = String(record[spec.idField] ?? "");
      if (!id) continue;
      versions.set(item.name, item.version);
      if (pending.has(operationKey(collection, id))) continue;
      records.set(id, record);
      state.known.set(id, spec.appendOnly ? "" : JSON.stringify(record));
    } catch {
      // Ignore malformed JSON object
    }
  }

  const sorted = [...records.values()].sort((a, b) =>
    String(b[spec.sortField] ?? "").localeCompare(String(a[spec.sortField] ?? "")),
  );
  replaceCachedJsonFile(file, sorted, collection);
  pulledSupabase.add(collection);
}

async function pullFromSupabase(collections: string[]): Promise<void> {
  setPersistListener(trackLocalSave);
  await mapPool(collections, 6, (c) => pullCollectionFromSupabase(c));
}

function checkSupabaseConstraint(operation: Operation): void {
  if (operation.json === null) return;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(operation.json) as Record<string, unknown>;
  } catch {
    return;
  }
  const existing = readJsonFileSync(collectionPath(operation.collection), operation.collection);
  const rows = Array.isArray(existing) ? (existing as Record<string, unknown>[]) : [];
  const spec = COLLECTIONS[operation.collection]!;
  if (operation.collection === "submissions" && parsed["assignmentId"]) {
    const conflict = rows.find(
      (r) =>
        r[spec.idField] !== operation.id &&
        r["studentId"] === parsed["studentId"] &&
        r["assignmentId"] === parsed["assignmentId"],
    );
    if (conflict) throw new DurableConflictError("app_submission_topic_key");
  }
}

async function flushSupabase(batch: Operation[]): Promise<void> {
  setPersistListener(trackLocalSave);
  const deletesByBucket: string[] = [];
  const writes: Operation[] = [];
  for (const op of batch) {
    try {
      checkSupabaseConstraint(op);
      if (op.json === null) {
        const objName = encodeStateObjectId(op.id);
        supabaseVersions.get(op.collection)?.delete(objName);
        deletesByBucket.push(`${op.collection}/${objName}`);
        op.settle(null);
      } else {
        writes.push(op);
      }
    } catch (error) {
      op.settle(error instanceof DurableConflictError ? error : toStoreError(error));
    }
  }
  if (deletesByBucket.length > 0) {
    await deleteSupabaseStateObjects(deletesByBucket);
  }
  await mapPool(writes, 8, async (op) => {
    try {
      const objName = encodeStateObjectId(op.id);
      await writeSupabaseStateObject(`${op.collection}/${objName}`, op.json!);
      supabaseVersions.get(op.collection)?.delete(objName);
      op.settle(null);
    } catch (error) {
      op.settle(toStoreError(error));
    }
  });
}

async function pull(collections: string[]): Promise<void> {
  if (isSupabaseMode()) {
    await pullFromSupabase(collections);
    return;
  }
  const sql = await getClient();
  const sinceByCollection = collections.map((name) => stateFor(name).lastRev);
  const rows = await sql<Row[]>`
    SELECT r.collection, r.id, r.data, r.deleted, r.rev::text AS rev
    FROM app_records r
    JOIN unnest(${collections}::text[], ${sinceByCollection}::bigint[]) AS s(collection, since)
      ON s.collection = r.collection AND r.rev > s.since
    ORDER BY r.rev`;
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    grouped.set(row.collection, [...(grouped.get(row.collection) ?? []), row]);
  }
  for (const [collection, changed] of grouped) applyRemoteRows(collection, changed);
  for (const name of collections) {
    if (COLLECTIONS[name]!.singleDocument) loadedDocuments.add(name);
  }
}

async function writeOperation(tx: postgres.TransactionSql, operation: Operation): Promise<number> {
  const { collection, id, json } = operation;
  if (json === null) {
    const [row] = await tx<{ rev: string }[]>`
      UPDATE app_records
      SET deleted = true, data = '{}'::jsonb, rev = nextval('app_records_rev'), updated_at = now()
      WHERE collection = ${collection} AND id = ${id}
      RETURNING rev::text AS rev`;
    return Number(row?.rev ?? 0);
  }
  const baseRev = COLLECTIONS[collection]!.strict
    ? (stateFor(collection).revisions.get(id) ?? 0)
    : Number.MAX_SAFE_INTEGER;
  const [row] = await tx<{ rev: string }[]>`
    INSERT INTO app_records (collection, id, data, rev)
    VALUES (${collection}, ${id}, ${json}::text::jsonb, nextval('app_records_rev'))
    ON CONFLICT (collection, id) DO UPDATE
      SET data = excluded.data, deleted = false, rev = excluded.rev, updated_at = now()
      WHERE app_records.rev <= ${baseRev}
    RETURNING rev::text AS rev`;
  if (!row) throw new DurableConflictError(null);
  return Number(row.rev);
}

function toStoreError(error: unknown): Error {
  if (error instanceof DurableConflictError) return error;
  if (error && typeof error === "object" && (error as { code?: unknown }).code === "23505") {
    return new DurableConflictError(
      String((error as { constraint_name?: unknown }).constraint_name ?? "") || null,
    );
  }
  return new DurableUnavailableError(error);
}

function rememberWrites(written: { operation: Operation; rev: number }[]): void {
  for (const { operation, rev } of written) {
    const state = stateFor(operation.collection);
    if (operation.json === null) state.revisions.delete(operation.id);
    else state.revisions.set(operation.id, rev);
  }
}

/** Forgets rejected local edits and reloads those collections from the database. */
async function discardLocalChanges(collections: Set<string>): Promise<void> {
  for (const name of collections) {
    const state = stateFor(name);
    state.known.clear();
    state.revisions.clear();
    state.lastRev = 0;
    if (!COLLECTIONS[name]!.singleDocument) replaceCachedJsonFile(collectionPath(name), [], name);
  }
  await pull([...collections]);
}

async function flush(): Promise<void> {
  if (pending.size === 0) return;
  const batch = [...pending.values()];
  pending.clear();

  if (isSupabaseMode()) {
    try {
      await flushSupabase(batch);
    } catch (error) {
      const failure = toStoreError(error);
      console.error("[supabase-state] Saving changes failed:", error);
      for (const operation of batch) operation.settle(failure);
    }
    return;
  }

  try {
    const sql = await getClient();
    const written = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${WRITE_LOCK_ID})`;
      const results: { operation: Operation; rev: number }[] = [];
      for (const operation of batch) {
        results.push({ operation, rev: await writeOperation(tx, operation) });
      }
      return results;
    });
    rememberWrites(written);
    for (const operation of batch) operation.settle(null);
    return;
  } catch (error) {
    if (!(toStoreError(error) instanceof DurableConflictError)) {
      const failure = toStoreError(error);
      console.error("[database] Saving changes failed:", error);
      for (const operation of batch) operation.settle(failure);
      await discardLocalChanges(new Set(batch.map((o) => o.collection))).catch(() => undefined);
      return;
    }
  }

  // One record conflicted and the transaction rolled back. Save each record on its own, so the
  // conflict only fails the request that caused it.
  const rejected = new Set<string>();
  for (const operation of batch) {
    try {
      const sql = await getClient();
      const rev = await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(${WRITE_LOCK_ID})`;
        return writeOperation(tx, operation);
      });
      rememberWrites([{ operation, rev }]);
      operation.settle(null);
    } catch (error) {
      rejected.add(operation.collection);
      operation.settle(toStoreError(error));
    }
  }
  await discardLocalChanges(rejected).catch((error: unknown) => {
    console.error("[database] Reloading after a conflict failed:", error);
  });
}

/** Writes this request's changes now. Call before side effects that must not outlive a failure. */
export async function commitChanges(): Promise<void> {
  if (!isDurableStoreEnabled()) return;
  const own = requestScope.getStore();
  await exclusively(flush);
  if (!own) return;
  const operations = [...own];
  own.clear();
  for (const operation of operations) {
    const error = await operation.settled;
    if (error) throw error;
  }
}

/** Every route that can write a single-document collection must be listed here to load it first. */
function lazyCollectionsFor(pathname: string): string[] {
  const needed: string[] = [];
  if (/^\/api\/(enterprise|auth|videos|ai|analytics)\b/.test(pathname)) needed.push("enterprise");
  if (
    pathname.startsWith("/api/admin/audit-logs") ||
    pathname === "/api/admin/cms/sheets-export" ||
    pathname === "/api/admin/cms/sheets-sync-all"
  ) {
    needed.push("audit_logs");
  }
  if (pathname.startsWith("/api/admin/reports") || pathname.startsWith("/api/cron")) {
    needed.push("daily_reports");
  }
  if (pathname.startsWith("/api/analytics")) needed.push("analytics_reports");
  if (pathname.startsWith("/api/ai")) needed.push("avatars");
  if (pathname.startsWith("/api/cms")) needed.push("cms_entities");
  return needed;
}

/** Runs one request against up-to-date records and saves its changes before responding. */
export async function withDurableState<T>(pathname: string, handler: () => Promise<T>): Promise<T> {
  if (!isDurableStoreEnabled()) return handler();
  const eager = Object.keys(COLLECTIONS).filter((name) => !COLLECTIONS[name]!.lazy);
  const collections = [...eager, ...lazyCollectionsFor(pathname)];
  try {
    await exclusively(async () => {
      await flush();
      await pull(collections);
    });
  } catch (error) {
    console.error("[database] Loading records failed:", error);
    throw new DurableUnavailableError(error);
  }
  return requestScope.run(new Set(), async () => {
    const result = await handler();
    await commitChanges();
    return result;
  });
}

/**
 * Counts one attempt against a limit shared by all instances. Returns null when no database is
 * configured or it cannot be reached, so the caller can fall back to its in-memory limiter.
 */
export async function countSharedAttempt(
  key: string,
  windowMs: number,
): Promise<{ count: number; retryAfterSec: number } | null> {
  if (!getDatabaseUrl()) return null;
  try {
    const sql = await getClient();
    const [row] = await sql<{ count: number; wait: number }[]>`
      INSERT INTO app_rate_limits AS l (key, count, reset_at)
      VALUES (${key}, 1, now() + ${windowMs} * interval '1 millisecond')
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN l.reset_at <= now() THEN 1 ELSE l.count + 1 END,
        reset_at = CASE WHEN l.reset_at <= now() THEN excluded.reset_at ELSE l.reset_at END
      RETURNING count, ceil(extract(epoch FROM reset_at - now()))::int AS wait`;
    if (Math.random() < 0.01) await sql`DELETE FROM app_rate_limits WHERE reset_at < now()`;
    return row ? { count: row.count, retryAfterSec: Math.max(1, row.wait) } : null;
  } catch (error) {
    console.error("[database] Rate limit check failed:", error);
    return null;
  }
}

export async function checkDatabase(): Promise<boolean> {
  if (isSupabaseMode()) return checkSupabaseStateBucket();
  if (!isDurableStoreEnabled()) return true;
  try {
    const sql = await getClient();
    await sql`SELECT 1`;
    return true;
  } catch (error) {
    console.error("[database] Health check failed:", error);
    return false;
  }
}

/** Test hook: drops all in-process state, as a new serverless instance would start. */
export async function resetDurableStoreForTests(): Promise<void> {
  await queue;
  await client?.end({ timeout: 1 });
  client = null;
  clientUrl = null;
  schemaReady = null;
  states.clear();
  loadedDocuments.clear();
  pulledSupabase.clear();
  supabaseVersions.clear();
  pending.clear();
  setPersistListener(null);
}
