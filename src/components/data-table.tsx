import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Columns3,
  Download,
  Loader2,
  RotateCcw,
  Search,
} from "lucide-react";
import { cn } from "../lib/utils";
import { Notice } from "./feedback";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

export type Column<Row> = {
  id: string;
  header: string;
  cell: (row: Row) => ReactNode;
  /** Plain value used for sorting and CSV export. Columns without one are not exported. */
  value?: (row: Row) => string | number | null | undefined;
  /** Always shown, because the row makes no sense without it. */
  required?: boolean;
  hiddenByDefault?: boolean;
  className?: string;
};

type Sort = { column: string; direction: "asc" | "desc" };

type Props<Row> = {
  /** Names the table for screen readers and the exported file, and remembers hidden columns. */
  name: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyMessage: string;
  searchPlaceholder?: string;
  /** Search text controlled by the page, for lists that are searched on the server. */
  search?: { value: string; onChange: (value: string) => void };
  filters?: ReactNode;
  filtersActive?: boolean;
  onReset?: () => void;
  initialSort?: Sort;
};

const PAGE_SIZES = [10, 25, 50, 100];
const controlClass =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

function compareValues(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
): number {
  const emptyA = a === null || a === undefined || a === "";
  const emptyB = b === null || b === undefined || b === "";
  if (emptyA || emptyB) return Number(emptyA) - Number(emptyB);
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function toCsv(table: (string | number | null | undefined)[][]): string {
  return table
    .map((row) =>
      row
        .map((value) => {
          const text = String(value ?? "");
          // A leading quote stops spreadsheets from running user-supplied text as a formula.
          const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
          return `"${safe.replace(/"/g, '""')}"`;
        })
        .join(","),
    )
    .join("\r\n");
}

function readHiddenColumns<Row>(storageKey: string, columns: Column<Row>[]): string[] {
  const defaults = columns.filter((column) => column.hiddenByDefault).map((column) => column.id);
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as unknown;
    return Array.isArray(saved) ? saved.map(String) : defaults;
  } catch {
    return defaults;
  }
}

/**
 * Table with search, sorting, paging, CSV export and column choice. Where it has little room each
 * row becomes a card, so nothing has to be scrolled sideways.
 */
export function DataTable<Row>({
  name,
  columns,
  rows,
  rowKey,
  loading = false,
  error = null,
  onRetry,
  emptyMessage,
  searchPlaceholder = "Search",
  search,
  filters,
  filtersActive = false,
  onReset,
  initialSort,
}: Props<Row>) {
  const id = useId();
  const storageKey = `trustgrid-columns:${name}`;
  const [localQuery, setLocalQuery] = useState("");
  const [sort, setSort] = useState<Sort | undefined>(initialSort);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [hidden, setHidden] = useState<string[]>(() => readHiddenColumns(storageKey, columns));

  const query = search?.value ?? localQuery;
  const visibleColumns = columns.filter((column) => column.required || !hidden.includes(column.id));

  const matching = useMemo(() => {
    const words = search ? [] : localQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found =
      words.length === 0
        ? [...rows]
        : rows.filter((row) => {
            const haystack = columns
              .map((column) => column.value?.(row) ?? "")
              .join(" ")
              .toLowerCase();
            return words.every((word) => haystack.includes(word));
          });
    const sortValue = columns.find((column) => column.id === sort?.column)?.value;
    if (sort && sortValue) {
      const direction = sort.direction === "asc" ? 1 : -1;
      found.sort((a, b) => {
        const [x, y] = [sortValue(a), sortValue(b)];
        // Rows without a value stay at the end in both directions.
        const missing = Number(x === null || x === undefined || x === "");
        const otherMissing = Number(y === null || y === undefined || y === "");
        return missing || otherMissing ? missing - otherMissing : compareValues(x, y) * direction;
      });
    }
    return found;
  }, [rows, columns, localQuery, search, sort]);

  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = matching.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const firstRow = matching.length === 0 ? 0 : currentPage * pageSize + 1;

  useEffect(() => setPage(0), [query, pageSize, rows]);

  const toggleSort = (column: string) => {
    setSort((current) =>
      current?.column !== column
        ? { column, direction: "asc" }
        : current.direction === "asc"
          ? { column, direction: "desc" }
          : undefined,
    );
  };

  const toggleColumn = (column: string, visible: boolean) => {
    const next = visible ? hidden.filter((item) => item !== column) : [...hidden, column];
    setHidden(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Private browsing can refuse storage; the choice then lasts until the page is closed.
    }
  };

  const exportCsv = () => {
    const exported = visibleColumns.filter((column) => column.value);
    const csv = toCsv([
      exported.map((column) => column.header),
      ...matching.map((row) => exported.map((column) => column.value!(row))),
    ]);
    // The byte-order mark makes Excel read names in other scripts correctly.
    const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const canReset = Boolean(query) || filtersActive;
  const isEmpty = !loading && !error && matching.length === 0;

  return (
    <section aria-label={name} className="space-y-3">
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => (search?.onChange ?? setLocalQuery)(event.target.value)}
              placeholder={searchPlaceholder}
              aria-label={`Search ${name}`}
              aria-controls={`${id}-results`}
              maxLength={200}
              className="h-9 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-600"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {canReset && (
              <button
                type="button"
                onClick={() => {
                  (search?.onChange ?? setLocalQuery)("");
                  onReset?.();
                }}
                className={controlClass}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger className={controlClass}>
                <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                Columns
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
                <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                {columns.map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    checked={column.required || !hidden.includes(column.id)}
                    disabled={column.required ?? false}
                    onCheckedChange={(checked) => toggleColumn(column.id, checked)}
                    onSelect={(event) => event.preventDefault()}
                  >
                    {column.header}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              type="button"
              onClick={exportCsv}
              disabled={matching.length === 0}
              className={controlClass}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV
            </button>
          </div>
        </div>
        {filters}
      </div>

      {error && <Notice onRetry={onRetry}>{error}</Notice>}

      <div
        id={`${id}-results`}
        aria-busy={loading}
        className="@container relative overflow-hidden rounded-2xl border border-slate-200 bg-white"
      >
        {loading && rows.length === 0 ? (
          <p
            role="status"
            className="flex items-center justify-center gap-2 p-10 text-sm text-slate-600"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading…
          </p>
        ) : isEmpty ? (
          <p className="p-10 text-center text-sm text-slate-600">
            {canReset ? "Nothing matches your search and filters." : emptyMessage}
          </p>
        ) : (
          <>
            <div className="hidden overflow-x-auto @4xl:block">
              <table className="w-full text-left text-xs">
                <caption className="sr-only">{name}</caption>
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    {visibleColumns.map((column) => {
                      const direction = sort?.column === column.id ? sort.direction : undefined;
                      const SortIcon = !direction
                        ? ChevronsUpDown
                        : direction === "asc"
                          ? ArrowUp
                          : ArrowDown;
                      return (
                        <th
                          key={column.id}
                          scope="col"
                          aria-sort={
                            direction
                              ? direction === "asc"
                                ? "ascending"
                                : "descending"
                              : undefined
                          }
                          className={cn(
                            "whitespace-nowrap px-4 py-2.5 font-semibold",
                            column.className,
                          )}
                        >
                          {column.value ? (
                            <button
                              type="button"
                              onClick={() => toggleSort(column.id)}
                              className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-1 hover:text-slate-900"
                            >
                              {column.header}
                              <SortIcon
                                aria-hidden="true"
                                className={cn("h-3 w-3", !direction && "opacity-50")}
                              />
                            </button>
                          ) : (
                            column.header
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pageRows.map((row) => (
                    <tr key={rowKey(row)} className="hover:bg-slate-50">
                      {visibleColumns.map((column) => (
                        <td
                          key={column.id}
                          className={cn("px-4 py-3 align-middle", column.className)}
                        >
                          {column.cell(row)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600 @4xl:hidden">
              <label htmlFor={`${id}-sort`}>Sort by</label>
              <select
                id={`${id}-sort`}
                value={sort ? `${sort.direction} ${sort.column}` : ""}
                onChange={(event) => {
                  const [direction, column] = event.target.value.split(" ");
                  setSort(
                    column ? { column, direction: direction as Sort["direction"] } : undefined,
                  );
                }}
                className="h-8 min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-xs"
              >
                <option value="">Default order</option>
                {visibleColumns
                  .filter((column) => column.value)
                  .flatMap((column) => [
                    <option key={`asc ${column.id}`} value={`asc ${column.id}`}>
                      {column.header}, ascending
                    </option>,
                    <option key={`desc ${column.id}`} value={`desc ${column.id}`}>
                      {column.header}, descending
                    </option>,
                  ])}
              </select>
            </div>
            <ul className="divide-y divide-slate-200 @4xl:hidden">
              {pageRows.map((row) => (
                <li key={rowKey(row)} className="p-4">
                  <dl className="grid gap-x-10 gap-y-2 text-xs @xl:grid-cols-2">
                    {visibleColumns.map((column) => (
                      <div key={column.id} className="flex items-start justify-between gap-4">
                        <dt className="shrink-0 pt-0.5 font-semibold text-slate-600">
                          {column.header}
                        </dt>
                        <dd className="min-w-0 break-words text-right">{column.cell(row)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-2.5 text-xs text-slate-600">
          <p role="status">
            {matching.length === 0
              ? "0 results"
              : `${firstRow}–${firstRow + pageRows.length - 1} of ${matching.length}`}
          </p>
          <div className="flex items-center gap-2">
            <label htmlFor={`${id}-size`}>Rows</label>
            <select
              id={`${id}-size`}
              value={pageSize}
              onChange={(event) => setPageSize(Number(event.target.value))}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs"
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setPage(currentPage - 1)}
              disabled={currentPage === 0}
              aria-label="Previous page"
              className={cn(controlClass, "h-8 w-8 px-0")}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="tabular-nums">
              {currentPage + 1} / {pageCount}
            </span>
            <button
              type="button"
              onClick={() => setPage(currentPage + 1)}
              disabled={currentPage >= pageCount - 1}
              aria-label="Next page"
              className={cn(controlClass, "h-8 w-8 px-0")}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
