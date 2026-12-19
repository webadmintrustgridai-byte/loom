import { useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Loader2, type LucideIcon } from "lucide-react";
import { cn } from "../lib/utils";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";

/** Message box that is announced when it appears. */
export function Notice({
  tone = "error",
  children,
  onRetry,
  className,
}: {
  tone?: "error" | "warning" | "success" | "dark-error";
  children: ReactNode;
  onRetry?: (() => void) | undefined;
  className?: string;
}) {
  const Icon = tone === "success" ? CheckCircle2 : AlertCircle;
  return (
    <div
      role={tone === "success" ? "status" : "alert"}
      className={cn(
        "flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm",
        tone === "error" && "border-rose-200 bg-rose-50 text-rose-800",
        tone === "warning" && "border-amber-200 bg-amber-50 text-amber-900",
        tone === "success" && "border-emerald-200 bg-emerald-50 text-emerald-900",
        tone === "dark-error" && "border-rose-500/40 bg-rose-950/60 text-rose-100",
        className,
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
        >
          Try again
        </button>
      )}
    </div>
  );
}

export function LoadingPanel({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2.5 rounded-3xl border border-slate-200 bg-white p-12 text-sm text-slate-600"
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {label}
    </div>
  );
}

export function EmptyPanel({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center">
      <Icon className="mx-auto h-8 w-8 text-slate-600" aria-hidden="true" />
      <p className="mt-3 text-sm font-bold text-slate-900">{title}</p>
      {children && <div className="mt-1 text-xs text-slate-600">{children}</div>}
    </div>
  );
}

export type Confirmation = {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Return false to keep the dialog open, for example after an error. */
  onConfirm: () => Promise<boolean | void>;
};

/** Asks before something that is hard to undo. Shown while `request` is set. */
export function ConfirmDialog({
  request,
  onClose,
}: {
  request: Confirmation | null;
  onClose: () => void;
}) {
  const [working, setWorking] = useState(false);
  const confirm = async () => {
    if (!request || working) return;
    setWorking(true);
    try {
      if ((await request.onConfirm()) !== false) onClose();
    } finally {
      setWorking(false);
    }
  };
  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && !working && onClose()}>
      <AlertDialogContent className="max-w-md rounded-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="text-sm text-slate-600">{request?.description}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={working}>Cancel</AlertDialogCancel>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={working}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-rose-700 px-4 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
          >
            {working && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {request?.confirmLabel}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
