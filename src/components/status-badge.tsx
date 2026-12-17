import { ExternalLink } from "lucide-react";
import { cn, statusLabel } from "../lib/utils";

const TONES: Record<string, string> = {
  Approved: "border-emerald-200 bg-emerald-50 text-emerald-800",
  Completed: "border-emerald-200 bg-emerald-50 text-emerald-800",
  active: "border-emerald-200 bg-emerald-50 text-emerald-800",
  success: "border-emerald-200 bg-emerald-50 text-emerald-800",
  sent: "border-emerald-200 bg-emerald-50 text-emerald-800",
  Rejected: "border-rose-200 bg-rose-50 text-rose-800",
  Failed: "border-rose-200 bg-rose-50 text-rose-800",
  suspended: "border-rose-200 bg-rose-50 text-rose-800",
  failure: "border-rose-200 bg-rose-50 text-rose-800",
  failed: "border-rose-200 bg-rose-50 text-rose-800",
  "Reupload Required": "border-amber-300 bg-amber-50 text-amber-900",
  denied: "border-amber-300 bg-amber-50 text-amber-900",
  not_configured: "border-amber-300 bg-amber-50 text-amber-900",
  "In Review": "border-blue-200 bg-blue-50 text-blue-800",
  "In Progress": "border-blue-200 bg-blue-50 text-blue-800",
  Processing: "border-blue-200 bg-blue-50 text-blue-800",
  Escalated: "border-purple-200 bg-purple-50 text-purple-800",
};

const LABELS: Record<string, string> = {
  not_configured: "Not configured",
  sent: "Sent",
  failed: "Failed",
  success: "Success",
  failure: "Failure",
  denied: "Denied",
  active: "Active",
  suspended: "Suspended",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
        TONES[status] ?? "border-slate-200 bg-slate-100 text-slate-800",
      )}
    >
      {LABELS[status] ?? statusLabel(status)}
    </span>
  );
}

/** Link to the WordPress page, or the sync state while there is no page yet. */
export function CmsLink({ url, status }: { url?: string | undefined; status: string }) {
  if (!url || !/^https?:\/\//i.test(url)) {
    return (
      <span className="text-slate-600">{status === "pending" ? "Pending" : "Not synced"}</span>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline"
    >
      Open page
      <ExternalLink className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
