import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { Eye, EyeOff, type LucideIcon } from "lucide-react";
import { cn } from "../lib/utils";

export const inputClass =
  "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-600 aria-invalid:border-rose-500 disabled:bg-slate-50 disabled:text-slate-600";

type Tone = "light" | "dark";

type FieldProps = Omit<ComponentProps<"input">, "id"> & {
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  trailing?: ReactNode;
};

/** Labelled text input whose error and hint are announced together with the field. */
export function TextField({
  label,
  error,
  hint,
  icon: Icon,
  tone = "light",
  trailing,
  className,
  required,
  ...input
}: FieldProps) {
  const id = useId();
  const dark = tone === "dark";
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ");
  return (
    <div className={className}>
      <label
        htmlFor={id}
        className={cn("block text-xs font-semibold", dark ? "text-slate-200" : "text-slate-700")}
      >
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      <div className="relative mt-1.5">
        {Icon && (
          <Icon
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600"
          />
        )}
        <input
          {...input}
          id={id}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={cn(
            inputClass,
            dark && "border-slate-600 bg-slate-950 text-white placeholder:text-slate-400",
            Icon && "pl-10",
            trailing && "pr-11",
          )}
        />
        {trailing}
      </div>
      {hint && (
        <p
          id={`${id}-hint`}
          className={cn("mt-1 text-xs", dark ? "text-slate-400" : "text-slate-600")}
        >
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          className={cn("mt-1 text-xs font-medium", dark ? "text-rose-300" : "text-rose-700")}
        >
          {error}
        </p>
      )}
    </div>
  );
}

export function PasswordField(props: Omit<FieldProps, "type" | "trailing">) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <TextField
      {...props}
      type={visible ? "text" : "password"}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className={cn(
            "absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg",
            props.tone === "dark"
              ? "text-slate-300 hover:bg-slate-800"
              : "text-slate-600 hover:bg-slate-100",
          )}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </button>
      }
    />
  );
}
