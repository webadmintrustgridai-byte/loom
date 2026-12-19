import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Text shown for a stored status. The stored value itself must not change. */
export function statusLabel(status: string): string {
  return status === "Reupload Required" ? "Re-upload Required" : status;
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
