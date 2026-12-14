import { useState, type FormEvent } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck } from "lucide-react";
import { useAdminStore } from "../lib/admin-store";
import { validateEmail } from "../lib/validation";

export const Route = createFileRoute("/admin/login")({
  head: () => ({
    meta: [
      { title: "Super Admin & Reviewer Login — TRUSTGRID" },
      { name: "description", content: "Restricted portal for Reviewers and Super Admins." },
    ],
  }),
  component: AdminLoginPage,
});

function AdminLoginPage() {
  const { login, demoLogin } = useAdminStore();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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

    setSubmitting(true);
    const res = await login(email.trim(), password);
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error || "Authentication rejected.");
      return;
    }
    await navigate({ to: "/admin/dashboard" });
  };

  const handleDemo = async (role: "super_admin" | "reviewer") => {
    setError(null);
    setSubmitting(true);
    const res = await demoLogin(role);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error || "Workspace quick access is disabled in production.");
      return;
    }
    await navigate({ to: "/admin/dashboard" });
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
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
          <span className="rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-[11px] font-semibold text-slate-300">
            RBAC Protected
          </span>
        </div>

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-white">Administrator Sign In</h1>
        <p className="mt-1 text-sm text-slate-400">
          Authorized Reviewer and Super Admin credentials only. Student accounts cannot access this
          workspace.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          {error && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-3 text-sm text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label htmlFor="admin-email" className="block text-xs font-semibold text-slate-300">
              Staff Email Address
            </label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@trustgrid.edu"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pl-10 pr-3.5 text-sm text-white outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="admin-pass" className="block text-xs font-semibold text-slate-300">
              Password
            </label>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="admin-pass"
                type={showPassword ? "text" : "password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pl-10 pr-10 text-sm text-white outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60 transition-colors"
          >
            {submitting ? "Verifying..." : "Sign In to Admin Portal"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        {import.meta.env.DEV && (
          <div className="mt-6 border-t border-slate-800 pt-5 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 text-center">
              Development Environment Access
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleDemo("super_admin")}
                className="rounded-xl border border-slate-700 bg-slate-800 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                Super Admin
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleDemo("reviewer")}
                className="rounded-xl border border-slate-700 bg-slate-800 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                Reviewer
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
