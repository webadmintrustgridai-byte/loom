import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  GraduationCap,
  Mail,
  Phone,
  Sparkles,
  User,
  Video,
} from "lucide-react";
import { Logo } from "./logo";
import { useStudentStore } from "../lib/student-store";
import {
  validateAcademicYear,
  validateEmail,
  validateFullName,
  validatePhone,
  validateSemester,
} from "../lib/validation";

const YEAR_OPTIONS = ["1st Year", "2nd Year", "3rd Year", "4th Year", "Postgraduate"];

const SEMESTER_OPTIONS = [
  "Semester 1",
  "Semester 2",
  "Semester 3",
  "Semester 4",
  "Semester 5",
  "Semester 6",
  "Semester 7",
  "Semester 8",
];

export function StudentCheckIn() {
  const { startSession } = useStudentStore();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [year, setYear] = useState("1st Year");
  const [semester, setSemester] = useState("Semester 1");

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

    const yearCheck = validateAcademicYear(year);
    if (!yearCheck.valid && yearCheck.error) errors["year"] = yearCheck.error;

    const semCheck = validateSemester(semester);
    if (!semCheck.valid && semCheck.error) errors["semester"] = semCheck.error;

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError("Please complete all required student fields before starting.");
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    const res = await startSession({
      name: nameCheck.normalized,
      email: emailCheck.normalized,
      phone: phoneCheck.normalized,
      year: yearCheck.normalized,
      semester: semCheck.normalized,
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(res.error || "Could not start your video recording session.");
      if (res.fieldErrors) setFieldErrors(res.fieldErrors);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-indigo-50/40 to-white flex items-center justify-center p-4 py-10">
      <div className="w-full max-w-lg rounded-3xl border border-slate-200/80 bg-white p-7 sm:p-8 shadow-xl shadow-slate-200/50">
        <div className="flex items-center justify-between">
          <Logo />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            <Video className="h-3.5 w-3.5" />
            Instant Student Access
          </span>
        </div>

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-slate-900">Student Details</h1>
        <p className="mt-1 text-sm text-slate-600">
          No password required. Enter your basic details to open the video recording &amp; upload
          session immediately.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          {formError && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div>
            <label htmlFor="chk-name" className="block text-xs font-semibold text-slate-700">
              Full Name *
            </label>
            <div className="relative mt-1.5">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="chk-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
              />
            </div>
            {fieldErrors["name"] && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors["name"]}</p>
            )}
          </div>

          <div>
            <label htmlFor="chk-email" className="block text-xs font-semibold text-slate-700">
              Email Address *
            </label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="chk-email"
                type="email"
                required
                value={email}
                onChange={(e) => handleEmailChange(e.target.value)}
                placeholder="student@college.edu"
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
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
                  Apply fix
                </button>
              </div>
            )}
            {fieldErrors["email"] && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors["email"]}</p>
            )}
          </div>

          <div>
            <label htmlFor="chk-phone" className="block text-xs font-semibold text-slate-700">
              Mobile Number *
            </label>
            <div className="relative mt-1.5">
              <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="chk-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
              />
            </div>
            {fieldErrors["phone"] && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors["phone"]}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="chk-year" className="block text-xs font-semibold text-slate-700">
                Year *
              </label>
              <div className="relative mt-1.5">
                <GraduationCap className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <select
                  id="chk-year"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                >
                  {YEAR_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              {fieldErrors["year"] && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors["year"]}</p>
              )}
            </div>

            <div>
              <label htmlFor="chk-sem" className="block text-xs font-semibold text-slate-700">
                Semester *
              </label>
              <select
                id="chk-sem"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
              >
                {SEMESTER_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
              {fieldErrors["semester"] && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors["semester"]}</p>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 transition-colors"
          >
            {submitting ? "Starting Studio Session..." : "Start Video Recording Session"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
