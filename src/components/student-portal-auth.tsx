import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, LockKeyhole, Mail, Phone, User, Video } from "lucide-react";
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
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (initialMode === "register") {
      const emailCheck = validateEmail(email);
      const nameCheck = validateFullName(name);
      const phoneCheck = validatePhone(phone);
      if (!nameCheck.valid || !phoneCheck.valid) {
        setError(nameCheck.error || phoneCheck.error || "Check your student details.");
        return;
      }
      if (!emailCheck.valid) {
        setError(emailCheck.error || "Enter a valid email address for account security.");
        return;
      }
      if (password.length < 8) {
        setError("Password must be at least 8 characters long.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    } else {
      const trimmedId = email.trim();
      if (!trimmedId) {
        setError("Enter your phone number or email address.");
        return;
      }
      if (trimmedId.includes("@")) {
        const emailCheck = validateEmail(trimmedId);
        if (!emailCheck.valid) {
          setError(emailCheck.error || "Enter a valid phone number or email address.");
          return;
        }
      } else {
        const phoneCheck = validatePhone(trimmedId);
        if (!phoneCheck.valid) {
          setError(phoneCheck.error || "Enter a valid phone number or email address.");
          return;
        }
      }
      if (!password) {
        setError("Enter your password.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const result =
        initialMode === "register"
          ? await register({
              name: validateFullName(name).normalized,
              phone: validatePhone(phone).normalized,
              email: validateEmail(email).normalized,
              password,
              confirmPassword,
            })
          : await login(email.trim(), password);
      if (!result.ok) {
        setError(result.error || "Unable to authenticate your student account.");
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

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-slate-900">
          {initialMode === "register" ? "Create your student account" : "Welcome back"}
        </h1>
        <p className="mt-1 text-sm leading-relaxed text-slate-600">
          Sign in with your password to securely access your assessment videos. New students need
          only their name and phone number as profile details.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          {error && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {initialMode === "register" && (
            <>
              <div>
                <label
                  htmlFor="student-name"
                  className="block text-xs font-semibold text-slate-700"
                >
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
                    className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="student-phone"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Phone Number *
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
            </>
          )}

          <div>
            <label htmlFor="student-email" className="block text-xs font-semibold text-slate-700">
              {initialMode === "register" ? "Email Address *" : "Phone Number or Email *"}
            </label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="student-email"
                type={initialMode === "register" ? "email" : "text"}
                autoComplete={initialMode === "register" ? "email" : "username"}
                placeholder={
                  initialMode === "register"
                    ? "student@college.edu"
                    : "+91 98765 43210 or student@college.edu"
                }
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="student-password"
              className="block text-xs font-semibold text-slate-700"
            >
              Password *
            </label>
            <div className="relative mt-1.5">
              <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="student-password"
                type="password"
                autoComplete={initialMode === "register" ? "new-password" : "current-password"}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-3.5 text-sm outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {initialMode === "register" && (
            <div>
              <label
                htmlFor="student-confirm-password"
                className="block text-xs font-semibold text-slate-700"
              >
                Confirm Password *
              </label>
              <input
                id="student-confirm-password"
                type="password"
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? "Please wait..."
              : initialMode === "register"
                ? "Create Student Account"
                : "Sign In"}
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
          <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Your account password protects your profile and private assessment recordings. Do not
          share your sign-in details.
        </p>
      </div>
    </div>
  );
}
