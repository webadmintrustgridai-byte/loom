import { useState, type FormEvent } from "react";
import { Link, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { Loader2, LockKeyhole, Mail } from "lucide-react";
import { useStudentStore } from "../lib/student-store";
import { validateEmail } from "../lib/validation";
import { Notice } from "./feedback";
import { PasswordField, TextField } from "./form-field";
import { Logo } from "./logo";

type Props = {
  initialMode?: "login";
};

type Errors = Partial<Record<"email" | "password" | "code", string | undefined>>;

export function StudentPortalAuth(_props: Props = {}) {
  const { registered } = useSearch({ strict: false });
  const { login } = useStudentStore();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [codeRequested, setCodeRequested] = useState(false);
  const [code, setCode] = useState("");

  const emailCheck = validateEmail(email);

  const validate = (): Errors => {
    const found: Errors = { email: emailCheck.error };
    if (!password) {
      found.password = "Enter your password.";
    }
    return Object.fromEntries(Object.entries(found).filter(([, message]) => message)) as Errors;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const form = event.currentTarget;
    const focusFirstError = () =>
      requestAnimationFrame(() =>
        form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus(),
      );

    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstError();
      return;
    }

    setSubmitting(true);
    const result = await login(emailCheck.normalized, password, codeRequested ? code : undefined);
    setSubmitting(false);

    if (!result.ok && result.fieldErrors?.["code"]) {
      setCode("");
      setCodeRequested(true);
      setFormError(null);
      return;
    }
    if (!result.ok) {
      if (result.fieldErrors?.["restart"]) setCodeRequested(false);
      setErrors((result.fieldErrors ?? {}) as Errors);
      setFormError(result.error ?? "Invalid email ID or password.");
      focusFirstError();
      return;
    }
    if (pathname === "/student/login" || pathname === "/student/signup") {
      await navigate({ to: "/student/dashboard" });
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center justify-between gap-3">
          <Logo asLink={false} />
          <div className="text-right">
            <span className="block text-xs font-extrabold tracking-tight text-slate-900">
              TRUSTGRID.AI
            </span>
            <p className="text-[11px] font-semibold text-indigo-700">DeepMind – Video Assessment</p>
          </div>
        </div>

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-slate-900">Sign in</h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Enter your registered email ID and password to continue.
        </p>

        <form onSubmit={(event) => void handleSubmit(event)} className="mt-5 space-y-4" noValidate>
          {formError && <Notice>{formError}</Notice>}
          {registered && !formError && (
            <Notice tone="success">Sign in below using your registered email and password.</Notice>
          )}

          <TextField
            label="Email ID"
            icon={Mail}
            type="email"
            autoComplete="username"
            inputMode="email"
            required
            maxLength={254}
            placeholder="Enter your registered email ID"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            error={errors.email}
            hint={
              emailCheck.suggestion && (
                <>
                  Did you mean{" "}
                  <button
                    type="button"
                    onClick={() => setEmail(emailCheck.suggestion!)}
                    className="font-semibold text-indigo-700 underline"
                  >
                    {emailCheck.suggestion}
                  </button>
                  ?
                </>
              )
            }
          />

          <PasswordField
            label="Password"
            icon={LockKeyhole}
            autoComplete="current-password"
            required
            maxLength={128}
            placeholder="Enter your password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            error={errors.password}
          />

          {codeRequested && (
            <TextField
              label="Sign-in code"
              icon={Mail}
              autoComplete="one-time-code"
              inputMode="numeric"
              required
              autoFocus
              maxLength={10}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
              hint="Enter the code sent to your registered email address."
            />
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Sign in
          </button>
        </form>

        <div className="mt-5 flex items-center justify-center border-t border-slate-100 pt-4 text-xs text-slate-600">
          <Link to="/admin/login" className="font-semibold text-slate-600 hover:text-slate-900 hover:underline">
            Super Admin Login
          </Link>
        </div>
      </div>
    </main>
  );
}
