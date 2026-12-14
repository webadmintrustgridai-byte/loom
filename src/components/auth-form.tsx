import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Logo } from "./logo";
import { useVideos } from "@/lib/video-store";
import {
  Sparkles,
  Shield,
  User,
  Video,
  Eye,
  ArrowRight,
  Check,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import type { UserRole } from "@/lib/videos";

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const nav = useNavigate();
  const { registerUser, loginUser, demoLogin } = useVideos();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [organization, setOrganization] = useState("");
  const [designation, setDesignation] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [selectedRole, setSelectedRole] = useState<UserRole>("creator");
  const [accountCategory, setAccountCategory] = useState<"direct_user" | "organization">(
    "direct_user",
  );
  const [loading, setLoading] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isSignup = mode === "signup";

  const handleDemoLogin = async (role: UserRole, demoEmail: string, demoName: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setLoading(true);
    await demoLogin(role, demoEmail, demoName);
    setLoading(false);
    nav({ to: "/dashboard" });
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setErrorMsg("Please enter a valid Email ID.");
      return;
    }

    if (password.length < 6) {
      setErrorMsg("Password must be at least 6 characters long.");
      return;
    }

    if (isSignup) {
      if (
        !name.trim() ||
        !trimmedEmail ||
        !phone.trim() ||
        (accountCategory === "organization" && (!organization.trim() || !designation.trim()))
      ) {
        setErrorMsg("Please fill in all required registration fields.");
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg("Password and Confirm Password do not match.");
        return;
      }

      setLoading(true);
      const res = await registerUser({
        name: name.trim(),
        email: trimmedEmail,
        phone: phone.trim(),
        organization:
          organization.trim() || (accountCategory === "direct_user" ? "Personal Workspace" : ""),
        designation:
          designation.trim() || (accountCategory === "direct_user" ? "Independent Creator" : ""),
        password,
        confirmPassword,
        role: accountCategory === "direct_user" ? "creator" : selectedRole,
        accountCategory,
      });
      setLoading(false);

      if (!res.success) {
        setErrorMsg(res.error || "Registration failed.");
        return;
      }

      setSuccessMsg("Registration successful! Redirecting to your dashboard…");
      setTimeout(() => {
        nav({ to: "/dashboard" });
      }, 650);
      return;
    }

    setLoading(true);
    const res = await loginUser(trimmedEmail, password);
    setLoading(false);

    if (!res.success) {
      setErrorMsg(res.error || "Invalid email or password.");
      return;
    }

    setSuccessMsg("Welcome back! Redirecting to your workspace…");
    setTimeout(() => {
      nav({ to: "/dashboard" });
    }, 500);
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2 bg-background">
      <div className="flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-16">
        <div className="mx-auto w-full max-w-md">
          <div className="flex items-center justify-between">
            <Logo showInternship />
            <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              TRUSTGRID AI
            </span>
          </div>

          <h1 className="mt-8 text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
            {isSignup ? "Create your workspace" : "Welcome back"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {isSignup
              ? "Start recording, publishing and sharing video messages asynchronously."
              : "Access your videos, library, and studio dashboard."}
          </p>

          {import.meta.env.DEV && (
            <div className="mt-6 rounded-2xl border bg-muted/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  1-Click Demo Login
                </span>
                <span className="text-[10px] text-muted-foreground">Switch personas</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoLogin("admin", "admin@loomstudio.io", "Ruba")}
                  className="flex flex-col items-center justify-center rounded-xl border bg-card p-2 text-xs font-semibold shadow-xs hover:border-primary hover:text-primary transition"
                >
                  <Shield className="h-4 w-4 mb-1 text-purple-600" />
                  <span>Ruba (Admin)</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() =>
                    handleDemoLogin("creator", "creator@loomstudio.io", "Elena Rostova")
                  }
                  className="flex flex-col items-center justify-center rounded-xl border bg-card p-2 text-xs font-semibold shadow-xs hover:border-primary hover:text-primary transition"
                >
                  <Video className="h-4 w-4 mb-1 text-blue-600" />
                  <span>Creator</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoLogin("moderator", "mod@loomstudio.io", "Marcus Vance")}
                  className="flex flex-col items-center justify-center rounded-xl border bg-card p-2 text-xs font-semibold shadow-xs hover:border-primary hover:text-primary transition"
                >
                  <Eye className="h-4 w-4 mb-1 text-amber-600" />
                  <span>Moderator</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoLogin("viewer", "viewer@loomstudio.io", "Sarah Connor")}
                  className="flex flex-col items-center justify-center rounded-xl border bg-card p-2 text-xs font-semibold shadow-xs hover:border-primary hover:text-primary transition"
                >
                  <User className="h-4 w-4 mb-1 text-emerald-600" />
                  <span>Viewer</span>
                </button>
              </div>
            </div>
          )}

          <div className="relative my-6 text-center">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <span className="relative bg-background px-3 text-xs uppercase tracking-wider text-muted-foreground">
              Or continue with email
            </span>
          </div>

          {errorMsg && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs font-medium text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          <form className="space-y-4" onSubmit={handleFormSubmit}>
            {isSignup && (
              <>
                <div className="space-y-1.5">
                  <span className="text-sm font-semibold">Registration Category *</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setAccountCategory("direct_user")}
                      className={`rounded-xl border p-2.5 text-left text-xs transition ${
                        accountCategory === "direct_user"
                          ? "border-primary bg-primary/5 font-semibold text-primary"
                          : "border-border hover:bg-muted"
                      }`}
                    >
                      <p className="font-bold flex items-center justify-between">
                        Direct User
                        {accountCategory === "direct_user" && <Check className="h-3.5 w-3.5" />}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Independent creator & personal studio
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccountCategory("organization")}
                      className={`rounded-xl border p-2.5 text-left text-xs transition ${
                        accountCategory === "organization"
                          ? "border-primary bg-primary/5 font-semibold text-primary"
                          : "border-border hover:bg-muted"
                      }`}
                    >
                      <p className="font-bold flex items-center justify-between">
                        Organization
                        {accountCategory === "organization" && <Check className="h-3.5 w-3.5" />}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Company, College, University, or Firm
                      </p>
                    </button>
                  </div>
                </div>

                <label className="block space-y-1.5 text-sm font-semibold">
                  <span>Full Name *</span>
                  <input
                    className="input-field"
                    required
                    placeholder="e.g. Ruba"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1.5 text-sm font-semibold">
                    <span>Phone Number *</span>
                    <input
                      className="input-field"
                      type="tel"
                      required
                      placeholder="+1 555 234 5678"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </label>

                  <label className="block space-y-1.5 text-sm font-semibold">
                    <span>
                      {accountCategory === "direct_user"
                        ? "Workspace Name (Optional)"
                        : "Organization *"}
                    </span>
                    <input
                      className="input-field"
                      required={accountCategory === "organization"}
                      placeholder={
                        accountCategory === "direct_user" ? "Personal Workspace" : "e.g. Acme Corp"
                      }
                      value={organization}
                      onChange={(e) => setOrganization(e.target.value)}
                    />
                  </label>
                </div>

                <label className="block space-y-1.5 text-sm font-semibold">
                  <span>
                    {accountCategory === "direct_user"
                      ? "Role / Title (Optional)"
                      : "Designation *"}
                  </span>
                  <input
                    className="input-field"
                    required={accountCategory === "organization"}
                    placeholder="e.g. Senior Product Manager"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="text-sm font-semibold">Select your account role</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedRole("creator")}
                      className={`rounded-xl border p-2.5 text-left text-xs transition ${
                        selectedRole === "creator"
                          ? "border-primary bg-primary/5 font-semibold text-primary"
                          : "border-border hover:bg-muted"
                      }`}
                    >
                      <p className="font-bold flex items-center justify-between">
                        Creator
                        {selectedRole === "creator" && <Check className="h-3.5 w-3.5" />}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Record, upload & share
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedRole("viewer")}
                      className={`rounded-xl border p-2.5 text-left text-xs transition ${
                        selectedRole === "viewer"
                          ? "border-primary bg-primary/5 font-semibold text-primary"
                          : "border-border hover:bg-muted"
                      }`}
                    >
                      <p className="font-bold flex items-center justify-between">
                        Viewer
                        {selectedRole === "viewer" && <Check className="h-3.5 w-3.5" />}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Watch, comment & review
                      </p>
                    </button>
                  </div>
                </div>
              </>
            )}

            <label className="block space-y-1.5 text-sm font-semibold">
              <span>Email ID *</span>
              <input
                className="input-field"
                type="email"
                required
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-semibold">Password *</span>
                {!isSignup && (
                  <Link
                    to="/forgot-password"
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    Forgot password?
                  </Link>
                )}
              </div>
              <input
                className="input-field"
                type="password"
                required
                minLength={6}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {isSignup && (
              <label className="block space-y-1.5 text-sm font-semibold">
                <span>Confirm Password *</span>
                <input
                  className="input-field"
                  type="password"
                  required
                  minLength={6}
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </label>
            )}

            {isSignup && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="terms"
                  checked={agreeTerms}
                  onChange={(e) => setAgreeTerms(e.target.checked)}
                  className="h-4 w-4 rounded border-input accent-primary"
                  required
                />
                <label htmlFor="terms" className="text-xs text-muted-foreground">
                  I agree to the Terms of Service and Privacy Policy.
                </label>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary w-full py-3 text-sm font-bold shadow-glow"
            >
              {loading ? (
                <span className="inline-flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  Authenticating…
                </span>
              ) : (
                <span className="inline-flex items-center gap-2">
                  {isSignup ? "Create workspace account" : "Log in to workspace"}
                  <ArrowRight className="h-4 w-4" />
                </span>
              )}
            </button>
          </form>

          <p className="mt-8 text-center text-sm text-muted-foreground">
            {isSignup ? "Already have an account? " : "New to TRUSTGRID? "}
            <Link
              to={isSignup ? "/login" : "/signup"}
              className="font-bold text-primary hover:underline"
            >
              {isSignup ? "Log in instead" : "Sign up for free"}
            </Link>
          </p>
        </div>
      </div>

      {/* Hero Visual Column */}
      <div className="hidden bg-brand-gradient p-12 lg:flex lg:flex-col lg:justify-between relative overflow-hidden shadow-2xl">
        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-white/95 p-1.5 shadow-sm">
              <img
                src="/trustgrid-logo.png"
                alt="TrustGrid"
                className="h-10 w-auto object-contain"
              />
            </div>
            <div>
              <span className="block text-[11px] font-semibold text-amber-200">
                AI SDE/FDE Internship 2028 G3
              </span>
            </div>
          </div>
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white/90 backdrop-blur-md">
            Enterprise Ready
          </span>
        </div>

        <div className="relative z-10 my-auto max-w-lg space-y-6">
          <h2 className="text-4xl font-extrabold leading-tight text-white sm:text-5xl">
            Say it with video. Skip the calendar fatigue.
          </h2>
          <p className="text-lg text-white/85 leading-relaxed">
            Record your screen, camera and audio right in your browser. Share async video messages,
            track views, and moderate content with enterprise RBAC controls.
          </p>

          <div className="grid grid-cols-2 gap-4 pt-4">
            <div className="rounded-2xl bg-white/10 p-4 backdrop-blur-md border border-white/20 text-white">
              <p className="text-2xl font-black">4K / 60fps</p>
              <p className="text-xs text-white/80 mt-1">High fidelity screen & webcam capture</p>
            </div>
            <div className="rounded-2xl bg-white/10 p-4 backdrop-blur-md border border-white/20 text-white">
              <p className="text-2xl font-black">Instant Share</p>
              <p className="text-xs text-white/80 mt-1">Time-stamped comments & reactions</p>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-white/75">
          © 2026 TRUSTGRID · AI SDE/FDE Internship 2028 G3.
        </div>
      </div>
    </div>
  );
}
