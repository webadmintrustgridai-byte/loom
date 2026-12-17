import { useState, type FormEvent } from "react";
import { Link, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { CalendarDays, Loader2, LockKeyhole, Mail, Phone, User } from "lucide-react";
import { useStudentStore } from "../lib/student-store";
import {
  PASSWORD_RULE,
  validateBirthDate,
  validateEmail,
  validateFullName,
  validatePhone,
} from "../lib/validation";
import { Notice } from "./feedback";
import { PasswordField, TextField } from "./form-field";
import { Logo } from "./logo";

type Props = {
  initialMode: "login" | "register";
};

type Errors = Partial<
  Record<"name" | "email" | "phone" | "dateOfBirth" | "password", string | undefined>
>;

const tabClass =
  "rounded-xl px-3 py-2 text-center text-xs font-semibold text-slate-700 hover:text-slate-900 aria-[current=page]:bg-white aria-[current=page]:text-slate-900 aria-[current=page]:shadow-xs";

export function StudentPortalAuth({ initialMode }: Props) {
  const registering = initialMode === "register";
  const { registered } = useSearch({ strict: false });
  const { login, register } = useStudentStore();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [codeRequested, setCodeRequested] = useState(false);
  const [code, setCode] = useState("");

  const emailCheck = validateEmail(email);

  const validate = (): Errors => {
    const found: Errors = { email: emailCheck.error };
    if (registering) {
      found.name = validateFullName(name).error;
      found.phone = validatePhone(phone).error;
      found.dateOfBirth = validateBirthDate(dateOfBirth).error;
    } else if (!password) {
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
    const result = registering
      ? await register({
          name: validateFullName(name).normalized,
          email: emailCheck.normalized,
          phone: validatePhone(phone).normalized,
          dateOfBirth,
        })
      : await login(emailCheck.normalized, password, codeRequested ? code : undefined);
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
      setFormError(result.error ?? "Please try again.");
      focusFirstError();
      return;
    }
    if (registering && !result.signedIn) {
      await navigate({ to: "/student/login", search: { registered: true } });
      return;
    }
    // Someone who opened a specific page stays there once they are signed in.
    if (pathname === "/student/login" || pathname === "/student/signup") {
      await navigate({ to: "/student/dashboard" });
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center justify-between gap-3">
          <Logo asLink={false} />
          <p className="text-xs font-semibold text-indigo-700">Student Portal</p>
        </div>

        <nav
          aria-label="Account"
          className="mt-6 grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1"
        >
          <Link
            to="/student/signup"
            aria-current={registering ? "page" : undefined}
            className={tabClass}
          >
            Create account
          </Link>
          <Link
            to="/student/login"
            aria-current={registering ? undefined : "page"}
            className={tabClass}
          >
            Sign in
          </Link>
        </nav>

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-slate-900">
          {registering ? "Create your student account" : "Sign in"}
        </h1>

        <form onSubmit={(event) => void handleSubmit(event)} className="mt-5 space-y-4" noValidate>
          {formError && <Notice>{formError}</Notice>}
          {registered && !registering && !formError && (
            <Notice tone="success">
              Your account is ready. Sign in below. Your password is {PASSWORD_RULE}
            </Notice>
          )}

          {registering && (
            <TextField
              label="Full name"
              icon={User}
              autoComplete="name"
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              error={errors.name}
            />
          )}
          <TextField
            label="Email address"
            icon={Mail}
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            error={errors.email}
            hint={
              registering &&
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
          {registering && (
            <TextField
              label="Phone number"
              icon={Phone}
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              required
              maxLength={24}
              placeholder="+91 98765 43210"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              error={errors.phone}
            />
          )}
          {registering ? (
            <TextField
              label="Date of birth"
              icon={CalendarDays}
              type="date"
              autoComplete="bday"
              required
              value={dateOfBirth}
              onChange={(event) => setDateOfBirth(event.target.value)}
              error={errors.dateOfBirth}
              hint={`Your password is created for you: ${PASSWORD_RULE}`}
            />
          ) : (
            <PasswordField
              label="Password"
              icon={LockKeyhole}
              autoComplete="current-password"
              required
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={errors.password}
            />
          )}
          {!registering && codeRequested && (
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
              hint="Enter the code we sent to your registered email address."
            />
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {registering ? "Create account" : "Sign in"}
          </button>
        </form>

        {!registering && (
          <p className="mt-5 text-center text-sm text-slate-600">
            <Link to="/forgot-password" className="font-semibold text-indigo-700 hover:underline">
              Forgot your password, or never set one?
            </Link>
          </p>
        )}
      </div>
    </main>
  );
}
