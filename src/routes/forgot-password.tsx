import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Logo } from "@/components/logo";
import { ArrowLeft, Mail, CheckCircle2, Send } from "lucide-react";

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
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    setLoading(true);
    setTimeout(() => {
      setLoading(false);
      setSubmitted(true);
    }, 600);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-12">
      <div className="w-full max-w-md space-y-6 rounded-3xl border bg-card p-8 shadow-card">
        <div className="flex justify-center">
          <Logo />
        </div>

        {!submitted ? (
          <>
            <div className="text-center space-y-2">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Forgot your password?
              </h1>
              <p className="text-sm text-muted-foreground">
                Enter your verified email address and we'll send you a secure link to reset your
                password.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 pt-2">
              <label className="block space-y-1.5 text-sm font-semibold">
                <span>Work email address</span>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="email"
                    required
                    placeholder="name@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="input-field pl-9"
                  />
                </div>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="btn btn-primary w-full py-3 font-semibold shadow-glow"
              >
                {loading ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                    Sending link…
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-2">
                    <Send className="h-4 w-4" /> Send reset instructions
                  </span>
                )}
              </button>

              <p className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground text-center">
                If your email is registered, we will dispatch a secure reset link or contact your
                administrator for immediate access restoration.
              </p>
            </form>
          </>
        ) : (
          <div className="text-center space-y-4 py-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-600">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h2 className="text-xl font-bold text-foreground">Check your email</h2>
            <p className="text-sm text-muted-foreground">
              We have sent password reset instructions to{" "}
              <span className="font-semibold text-foreground">{email}</span>.
            </p>
            <div className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">
              Didn't receive an email? Check your spam folder or try again in a few moments.
            </div>
            <button
              onClick={() => setSubmitted(false)}
              className="btn btn-outline w-full text-xs font-semibold"
            >
              Send another link
            </button>
          </div>
        )}

        <div className="pt-2 text-center">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
          >
            <ArrowLeft className="h-4 w-4" /> Back to log in
          </Link>
        </div>
      </div>
    </div>
  );
}
