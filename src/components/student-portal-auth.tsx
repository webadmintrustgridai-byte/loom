import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, Mail, Phone, ShieldCheck, User, Video } from "lucide-react";
import { Logo } from "./logo";
import { useStudentStore } from "../lib/student-store";
import { validateEmail, validateFullName, validatePhone } from "../lib/validation";

type Props = {
  initialMode: "login" | "register";
};

export function StudentPortalAuth({ initialMode }: Props) {
  const { login, register } = useStudentStore();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setError(null);
  }, [initialMode]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const emailCheck = validateEmail(email);
    const phoneCheck = validatePhone(phone);

    if (initialMode === "register") {
      const nameCheck = validateFullName(name);
      if (!nameCheck.valid) {
        setError(nameCheck.error || "Enter your full name.");
        return;
      }
      if (!emailCheck.valid) {
        setError(emailCheck.error || "Enter a valid email address.");
        return;
      }
      if (!phoneCheck.valid) {
        setError(phoneCheck.error || "Enter a valid mobile number.");
        return;
      }
    } else {
      if (!emailCheck.valid) {
        setError(emailCheck.error || "Enter your registered email address.");
        return;
      }
      if (!phoneCheck.valid) {
        setError(phoneCheck.error || "Enter your registered mobile number.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const result =
        initialMode === "register"
          ? await register({
              name: validateFullName(name).normalized,
              phone: phoneCheck.normalized,
              email: emailCheck.normalized,
            })
          : await login({
              email: emailCheck.normalized,
              phone: phoneCheck.normalized,
            });
      if (!result.ok) {
        setError(result.error || "Unable to continue to your student dashboard.");
        return;
      }
      await navigate({ to: "/student/dashboard" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-white p-4 py-10">
      <div className="w-full max-w-lg rounded-3xl border border-slate-200/80 bg-white p-7 shadow-xl shadow-slate-200/50 sm:p-8">
        <div className="flex items-center justify-between">
          <Logo />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            <Video className="h-3.5 w-3.5" />
            Student Portal
          </span>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1">
          <Link
            to="/student/signup"
            className={`rounded-xl px-3 py-2 text-center text-xs font-semibold transition-colors ${
              initialMode === "register"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Create Account
          </Link>
          <Link
            to="/student/login"
            className={`rounded-xl px-3 py-2 text-center text-xs font-semibold transition-colors ${
              initialMode === "login"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Sign In
          </Link>
        </div>

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-slate-900">
          {initialMode === "register" ? "Create your student account" : "Welcome back"}
        </h1>
        <p className="mt-1 text-sm leading-relaxed text-slate-600">
          {initialMode === "register"
            ? "Enter your student name, email address, and mobile number to create your profile and start your 5-video assessment."
            : "Sign in with your registered email address and mobile number to continue your 5-video assessment."}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          {error && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {initialMode === "register" && (
            <div>
              <label htmlFor="student-name" className="block text-xs font-semibold text-slate-700">
                Student Name *
              </label>
              <div className="relative mt-1.5">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="student-name"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Enter your full name"
                  className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="student-email" className="block text-xs font-semibold text-slate-700">
              Email Address *
            </label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="student-email"
                type="email"
                autoComplete="email"
                placeholder="you@college.edu"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="student-phone" className="block text-xs font-semibold text-slate-700">
              Mobile Number *
            </label>
            <div className="relative mt-1.5">
              <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="student-phone"
                type="tel"
                autoComplete="tel"
                required
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="+91 98765 43210"
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? "Please wait..."
              : initialMode === "register"
                ? "Create Student Account"
                : "Continue to Student Dashboard"}
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-slate-600">
          {initialMode === "register" ? "Already registered?" : "New student?"}{" "}
          <Link
            to={initialMode === "register" ? "/student/login" : "/student/signup"}
            className="font-semibold text-indigo-700 hover:underline"
          >
            {initialMode === "register" ? "Sign in" : "Create an account"}
          </Link>
        </p>

        <p className="mt-4 flex items-start gap-2 border-t border-slate-100 pt-4 text-[11px] leading-relaxed text-slate-500">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Your name, email address, and mobile number identify your 5 assessment videos and status
          notifications without requiring a separate password.
        </p>
      </div>
    </div>
  );
}
