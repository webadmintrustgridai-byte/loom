export const CANDIDATE_CSV_FILENAME = "DeepMind_Candidate_Video_Submissions.csv";

export function escapeCsvCell(value: string | number | null | undefined): string {
  const text = String(value ?? "");
  // A leading quote stops spreadsheets from running user-supplied text as a formula.
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(table: (string | number | null | undefined)[][]): string {
  return table
    .map((row) => row.map((value) => escapeCsvCell(value)).join(","))
    .join("\r\n");
}
