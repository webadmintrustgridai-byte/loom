import { useState, type FormEvent } from "react";
import { Link, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  Mail,
  Phone,
  User,
} from "lucide-react";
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
  Record<"name" | "email" | "phone" | "dateOfBirth" | "password" | "code", string | undefined>
>;

type CreatedCredentials = {
  email: string;
  password: string;
  message: string;
};

const tabClass =
  "rounded-xl px-3 py-2 text-center text-xs font-semibold text-slate-700 hover:text-slate-900 aria-[current=page]:bg-white aria-[current=page]:text-slate-900 aria-[current=page]:shadow-xs";

export function StudentPortalAuth({ initialMode }: Props) {
  const registering = initialMode === "register";
  const { registered } = useSearch({ strict: false });
  const { login, register, verifySignup, resendSignupCode } = useStudentStore();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [codeRequested, setCodeRequested] = useState(false);
  const [code, setCode] = useState("");

  // Multi-step signup state: form -> verify email ownership -> one-time credentials display
  const [signupStep, setSignupStep] = useState<"form" | "verify" | "credentials">("form");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupCode, setSignupCode] = useState("");
  const [createdCredentials, setCreatedCredentials] = useState<CreatedCredentials | null>(null);
  const [showGeneratedPassword, setShowGeneratedPassword] = useState(false);
  const [copiedPassword, setCopiedPassword] = useState(false);

  const emailCheck = validateEmail(email);

  const validate = (): Errors => {
    if (registering && signupStep === "verify") {
      if (!/^\d{6,10}$/.test(signupCode.trim())) {
        return { code: "Enter the verification code sent to your email address." };
      }
      return {};
    }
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

  const handleResendSignupCode = async () => {
    if (submitting) return;
    setFormError(null);
    setInfoMessage(null);
    setSubmitting(true);
    const res = await resendSignupCode();
    setSubmitting(false);
    if (!res.ok) {
      if (res.fieldErrors?.["restart"]) {
        setSignupStep("form");
      }
      setFormError(res.error);
      return;
    }
    setInfoMessage(res.data.message);
  };

  const handleCopyPassword = async () => {
    if (!createdCredentials?.password) return;
    try {
      await navigator.clipboard.writeText(createdCredentials.password);
      setCopiedPassword(true);
      window.setTimeout(() => setCopiedPassword(false), 2000);
    } catch {
      setFormError("Could not copy password automatically. Please copy it manually.");
    }
  };

  const handleProceedToLogin = async () => {
    setCreatedCredentials(null);
    setShowGeneratedPassword(false);
    setCopiedPassword(false);
    setSignupStep("form");
    await navigate({ to: "/student/login" });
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
    setInfoMessage(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstError();
      return;
    }

    if (registering && signupStep === "verify") {
      setSubmitting(true);
      const res = await verifySignup(signupCode.trim());
      setSubmitting(false);
      if (!res.ok) {
        if (res.fieldErrors?.["restart"]) setSignupStep("form");
        setErrors((res.fieldErrors ?? {}) as Errors);
        setFormError(res.error);
        focusFirstError();
        return;
      }
      setCreatedCredentials({
        email: res.data.email,
        password: res.data.generatedPassword,
        message: res.data.message,
      });
      setShowGeneratedPassword(false);
      setCopiedPassword(false);
      setSignupCode("");
      setSignupStep("credentials");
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
    if (registering && result.data?.["step"] === "signup_email_code") {
      setSignupEmail(String(result.data?.["email"] || emailCheck.normalized));
      setSignupCode("");
      setSignupStep("verify");
      setInfoMessage(
        String(
          result.data?.["message"] ||
            "Enter the verification code sent to your registered email address.",
        ),
      );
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
          {registering
            ? signupStep === "verify"
              ? "Verify your email address"
              : signupStep === "credentials"
                ? "Account created"
                : "Create your student account"
            : "Sign in"}
        </h1>

        {registering && signupStep === "credentials" && createdCredentials ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                <span>Email verified and account ready</span>
              </div>
              <p className="mt-1.5 text-xs text-emerald-900">{createdCredentials.message}</p>
            </div>

            {formError && <Notice>{formError}</Notice>}

            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <p className="text-xs font-semibold text-slate-500">Registered Email Address</p>
                <p className="mt-1 break-all font-mono text-sm font-semibold text-slate-900">
                  {createdCredentials.email}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">Generated Password</p>
                <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2">
                  <span className="font-mono text-sm font-bold tracking-wider text-slate-900">
                    {showGeneratedPassword
                      ? createdCredentials.password
                      : "•".repeat(createdCredentials.password.length)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowGeneratedPassword((prev) => !prev)}
                      aria-label={showGeneratedPassword ? "Hide password" : "Show password"}
                      aria-pressed={showGeneratedPassword}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
                    >
                      {showGeneratedPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyPassword()}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      {copiedPassword ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          Copy password
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Save this password now. It is shown only once during account creation.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleProceedToLogin()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Login
            </button>
          </div>
        ) : (
          <form onSubmit={(event) => void handleSubmit(event)} className="mt-5 space-y-4" noValidate>
            {formError && <Notice>{formError}</Notice>}
            {infoMessage && !formError && <Notice tone="success">{infoMessage}</Notice>}
            {registered && !registering && !formError && (
              <Notice tone="success">
                Your account is ready. Sign in below. Your password is {PASSWORD_RULE}
              </Notice>
            )}

            {registering && signupStep === "verify" ? (
              <>
                <p className="text-sm text-slate-600">
                  We sent a verification code to{" "}
                  <span className="font-semibold text-slate-900">{signupEmail}</span>. Enter it
                  below to verify your email ownership.
                </p>
                <TextField
                  label="Verification code"
                  icon={Mail}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  required
                  autoFocus
                  maxLength={10}
                  value={signupCode}
                  onChange={(event) => setSignupCode(event.target.value.replace(/\D/g, ""))}
                  error={errors.code}
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  Verify Email &amp; Continue
                </button>
                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleResendSignupCode()}
                    className="font-semibold text-indigo-700 hover:underline disabled:opacity-50"
                  >
                    Resend code
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setSignupStep("form");
                      setFormError(null);
                      setInfoMessage(null);
                    }}
                    className="font-semibold text-slate-600 hover:underline"
                  >
                    Back to signup
                  </button>
                </div>
              </>
            ) : (
              <>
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
                  label="Registered email address"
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
                    label="Mobile number"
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
                    hint={`Your password is generated automatically on the server: ${PASSWORD_RULE}`}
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
                  {registering ? "Create account" : "Login"}
                </button>
              </>
            )}
          </form>
        )}

        {!registering && (
          <div className="mt-5 flex flex-col items-center gap-2 text-center text-sm text-slate-600">
            <Link to="/forgot-password" className="font-semibold text-indigo-700 hover:underline">
              Forgot Password?
            </Link>
            <p>
              Don&apos;t have an account?{" "}
              <Link to="/student/signup" className="font-semibold text-indigo-700 hover:underline">
                Sign up
              </Link>
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
