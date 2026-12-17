import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { Lock, Mail, ShieldCheck } from "lucide-react";
import { Notice } from "./feedback";
import { PasswordField, TextField } from "./form-field";
import { useAdminStore } from "../lib/admin-store";
import { requestJson } from "../lib/csrf-fetch";
import { validateEmail } from "../lib/validation";

/** Shown at /admin/login, and in place of any staff page until someone signs in. */
export function AdminSignIn() {
  const { login, demoLogin, retryAuth } = useAdminStore();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [setupRequired, setSetupRequired] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<{ factorId: string; qrCode: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error || "Enter a valid administrator email.");
      return;
    }
    if (!password) {
      setError("Password is required.");
      return;
    }

    if (mfaSetup) {
      await confirmMfaSetup();
      return;
    }

    setSubmitting(true);
    const res = await login(emailCheck.normalized, password, codeRequested ? mfaCode : undefined);
    setSubmitting(false);
    if (res.ok) return;

    if (res.fieldErrors?.["code"]) {
      setMfaCode("");
      setCodeRequested(true);
      return;
    }
    setSetupRequired(Boolean(res.fieldErrors?.["mfaSetup"]));
    setError(res.error || "Authentication rejected.");
  };

  const beginMfaSetup = async () => {
    setError(null);
    setSubmitting(true);
    const result = await requestJson<{ factorId: string; qrCode: string }>(
      "/api/admin/auth/mfa/enroll",
      {
        method: "POST",
        body: { email: validateEmail(email).normalized, password },
        isSignIn: true,
      },
    );
    setSubmitting(false);
    if (result.ok) {
      setMfaSetup({ factorId: result.data.factorId, qrCode: result.data.qrCode });
      setMfaCode("");
    } else {
      setError(result.error || "Super Admin MFA setup could not be started.");
    }
  };

  const confirmMfaSetup = async () => {
    setSubmitting(true);
    const result = await requestJson("/api/admin/auth/mfa/enroll/verify", {
      method: "POST",
      body: { factorId: mfaSetup?.factorId, code: mfaCode },
      isSignIn: true,
    });
    setSubmitting(false);
    if (result.ok) await retryAuth();
    else setError(result.error || "The authenticator code could not be verified.");
  };

  const handleDemo = async (role: "super_admin" | "reviewer") => {
    setError(null);
    setSubmitting(true);
    const res = await demoLogin(role);
    setSubmitting(false);
    if (!res.ok) setError(res.error || "Workspace quick access is disabled in production.");
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-7 sm:p-8 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-600 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <span className="block text-sm font-bold text-white">TRUSTGRID</span>
              <span className="block text-[11px] font-medium text-indigo-300">
                Super Admin &amp; Review Portal
              </span>
            </div>
          </div>
        </div>

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-white">Staff sign in</h1>
        <p className="mt-1 text-sm text-slate-400">
          For reviewers and administrators.{" "}
          <Link to="/student/login" className="font-semibold text-indigo-300 hover:underline">
            Student sign in
          </Link>
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4" noValidate>
          {error && <Notice tone="dark-error">{error}</Notice>}
          <TextField
            label="Staff email address"
            icon={Mail}
            tone="dark"
            type="email"
            autoComplete="username"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <PasswordField
            label="Password"
            icon={Lock}
            tone="dark"
            autoComplete="current-password"
            required
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {mfaSetup && (
            <img
              src={mfaSetup.qrCode}
              alt="QR code to scan with your authenticator app"
              className="mx-auto max-h-52 rounded bg-white p-2"
            />
          )}
          {(codeRequested || mfaSetup) && (
            <TextField
              label="Authenticator code"
              icon={ShieldCheck}
              tone="dark"
              autoComplete="one-time-code"
              inputMode="numeric"
              required
              maxLength={6}
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
            />
          )}
          {setupRequired && !mfaSetup && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void beginMfaSetup()}
              className="w-full rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-60"
            >
              Set up authenticator
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {submitting ? "Signing in…" : "Sign in"}
          </button>
          <p className="text-center text-sm">
            <Link
              to="/forgot-password"
              className="font-semibold text-indigo-300 hover:text-indigo-200 hover:underline"
            >
              Forgot password?
            </Link>
          </p>
        </form>

        {import.meta.env.DEV && (
          <div className="mt-6 border-t border-slate-800 pt-5 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 text-center">
              Development Environment Access
            </p>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleDemo("super_admin")}
              className="w-full rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              Sign In as Super Admin
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
