import { useState, type FormEvent } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  Hash,
  Lock,
  Mail,
  Phone,
  Sparkles,
  User,
} from "lucide-react";
import { Logo } from "../components/logo";
import { useStudentStore } from "../lib/student-store";
import {
  validateApplicationNumber,
  validateEmail,
  validateFullName,
  validatePhone,
} from "../lib/validation";

export const Route = createFileRoute("/student/signup")({
  head: () => ({
    meta: [
      { title: "Student Registration — TRUSTGRID Portal" },
      { name: "description", content: "Create your TRUSTGRID Student Portal account." },
    ],
  }),
  component: StudentSignupPage,
});

function StudentSignupPage() {
  const { register } = useStudentStore();
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [applicationNumber, setApplicationNumber] = useState("");
  const [organization, setOrganization] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [typoSuggestion, setTypoSuggestion] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleEmailChange = (value: string) => {
    setEmail(value);
    const check = validateEmail(value);
    setTypoSuggestion(check.suggestion ?? null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const errors: Record<string, string> = {};
    const nameCheck = validateFullName(name);
    if (!nameCheck.valid && nameCheck.error) errors["name"] = nameCheck.error;

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid && emailCheck.error) errors["email"] = emailCheck.error;

    const phoneCheck = validatePhone(phone);
    if (!phoneCheck.valid && phoneCheck.error) errors["phone"] = phoneCheck.error;

    const appCheck = validateApplicationNumber(applicationNumber);
    if (!appCheck.valid && appCheck.error) errors["applicationNumber"] = appCheck.error;

    if (!password || password.length < 6) {
      errors["password"] = "Password must be at least 6 characters.";
    }
    if (password !== confirmPassword) {
      errors["confirmPassword"] = "Passwords do not match.";
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError("Please resolve the highlighted validation errors before continuing.");
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    const trimmedOrg = organization.trim();
    const res = await register({
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim(),
      applicationNumber: applicationNumber.trim().toUpperCase(),
      password,
      confirmPassword,
      ...(trimmedOrg ? { organization: trimmedOrg } : {}),
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(res.error || "Registration could not be completed.");
      if (res.fieldErrors) setFieldErrors(res.fieldErrors);
      return;
    }

    await navigate({ to: "/student/dashboard" });
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-indigo-50/40 to-white flex items-center justify-center p-4 py-10">
      <div className="w-full max-w-lg rounded-3xl border border-slate-200/80 bg-white p-7 sm:p-8 shadow-xl shadow-slate-200/50">
        <div className="flex items-center justify-between">
          <Logo />
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            Student Registration
          </span>
        </div>

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-slate-900">
          Create your Student Account
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Complete your candidate details to record and submit your assessment videos.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          {formError && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="reg-name" className="block text-xs font-semibold text-slate-700">
                Full Name *
              </label>
              <div className="relative mt-1.5">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reg-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                />
              </div>
              {fieldErrors["name"] && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors["name"]}</p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="reg-email" className="block text-xs font-semibold text-slate-700">
                Email Address *
              </label>
              <div className="relative mt-1.5">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => handleEmailChange(e.target.value)}
                  placeholder="student@gmail.com"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                />
              </div>
              {typoSuggestion && (
                <div className="mt-1.5 flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    Did you mean <strong>{typoSuggestion}</strong>?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(typoSuggestion);
                      setTypoSuggestion(null);
                    }}
                    className="font-bold text-indigo-700 hover:underline"
                  >
                    Use suggestion
                  </button>
                </div>
              )}
              {fieldErrors["email"] && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors["email"]}</p>
              )}
            </div>

            <div>
              <label htmlFor="reg-phone" className="block text-xs font-semibold text-slate-700">
                Phone Number *
              </label>
              <div className="relative mt-1.5">
                <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reg-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                />
              </div>
              {fieldErrors["phone"] && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors["phone"]}</p>
              )}
            </div>

            <div>
              <label htmlFor="reg-appnum" className="block text-xs font-semibold text-slate-700">
                Application Number *
              </label>
              <div className="relative mt-1.5">
                <Hash className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reg-appnum"
                  type="text"
                  required
                  value={applicationNumber}
                  onChange={(e) => setApplicationNumber(e.target.value.toUpperCase())}
                  placeholder="APP-2026-104"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm uppercase outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                />
              </div>
              {fieldErrors["applicationNumber"] && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors["applicationNumber"]}</p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="reg-org" className="block text-xs font-semibold text-slate-700">
                College / University (Optional)
              </label>
              <div className="relative mt-1.5">
                <Building2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reg-org"
                  type="text"
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  placeholder="National Institute of Technology"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                />
              </div>
            </div>

            <div>
              <label htmlFor="reg-pass" className="block text-xs font-semibold text-slate-700">
                Password *
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reg-pass"
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-10 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {fieldErrors["password"] && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors["password"]}</p>
              )}
            </div>

            <div>
              <label htmlFor="reg-confirm" className="block text-xs font-semibold text-slate-700">
                Confirm Password *
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reg-confirm"
                  type={showPassword ? "text" : "password"}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                />
              </div>
              {fieldErrors["confirmPassword"] && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors["confirmPassword"]}</p>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 transition-colors"
          >
            {submitting ? "Creating account..." : "Create Student Account"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          Already registered?{" "}
          <Link to="/student/login" className="font-semibold text-indigo-600 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
