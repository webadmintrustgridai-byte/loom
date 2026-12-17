import { useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Loader2, Mail } from "lucide-react";
import { Notice } from "@/components/feedback";
import { TextField } from "@/components/form-field";
import { Logo } from "@/components/logo";
import { requestJson } from "@/lib/csrf-fetch";
import { validateEmail } from "@/lib/validation";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({
    meta: [
      { title: "Reset Password — TRUSTGRID" },
      { name: "description", content: "Reset your TRUSTGRID account password." },
    ],
  }),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    const check = validateEmail(email);
    setFieldError(check.error);
    setFormError(null);
    if (!check.valid) return;
    setSending(true);
    const result = await requestJson<{ message: string }>("/api/auth/password/forgot", {
      method: "POST",
      body: { email: check.normalized },
      isSignIn: true,
    });
    setSending(false);
    if (result.ok) setConfirmation(result.data.message);
    else setFormError(result.error);
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4 py-10">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <Logo asLink={false} />
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Set a new password</h1>
          <p className="mt-2 text-sm text-slate-600">
            Enter the email address you registered with and we will send you a link. Use this too if
            you signed up before passwords were introduced.
          </p>
        </div>

        {confirmation ? (
          <Notice tone="success">
            <p>{confirmation}</p>
            <p className="mt-2">
              Nothing after a few minutes? Check your spam folder, or ask your program administrator
              for a reset link.
            </p>
          </Notice>
        ) : (
          <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
            {formError && <Notice>{formError}</Notice>}
            <TextField
              label="Email address"
              icon={Mail}
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              error={fieldError}
            />
            <button
              type="submit"
              disabled={sending}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Send link
            </button>
          </form>
        )}

        <Link
          to="/student/login"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-700 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to sign in
        </Link>
      </div>
    </main>
  );
}
