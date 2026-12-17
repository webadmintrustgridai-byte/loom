import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Save, UserCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Notice } from "../components/feedback";
import { TextField } from "../components/form-field";
import { PasswordForm } from "../components/password-form";
import { isDelivered, useStudentStore } from "../lib/student-store";
import { validateFullName, validatePhone } from "../lib/validation";

export const Route = createFileRoute("/student/profile")({
  head: () => ({
    meta: [{ title: "Student Profile — TRUSTGRID" }],
  }),
  component: StudentProfilePage,
});

function StudentProfilePage() {
  const { user, submissions, assignments, updateProfile } = useStudentStore();

  const [name, setName] = useState(user?.name || "");
  const [phone, setPhone] = useState(user?.phone || "");

  useEffect(() => {
    if (!user) return;
    setName((current) => current || user.name || "");
    setPhone((current) => current || user.phone || "");
  }, [user]);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const completedVideos = assignments.filter((assignment) =>
    isDelivered(submissions.find((s) => s.assignmentId === assignment.id)),
  ).length;
  const completionPercentage = Math.round((completedVideos / assignments.length) * 100);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const errors: Record<string, string> = {};
    const nCheck = validateFullName(name);
    if (!nCheck.valid && nCheck.error) errors["name"] = nCheck.error;
    const pCheck = validatePhone(phone);
    if (!pCheck.valid && pCheck.error) errors["phone"] = pCheck.error;

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError("Please correct the highlighted fields before saving.");
      return;
    }

    setFieldErrors({});
    setSaving(true);
    const res = await updateProfile({
      name: nCheck.normalized,
      phone: pCheck.normalized,
    });
    setSaving(false);

    if (!res.ok) {
      setFormError(res.error || "We could not update your profile.");
      if (res.fieldErrors) setFieldErrors(res.fieldErrors);
      return;
    }

    setName(nCheck.normalized);
    setPhone(pCheck.normalized);
    toast.success("Your profile has been updated.");
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex items-center gap-3.5">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100">
            <UserCircle2 className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Student Profile</h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Your details and your progress with the five videos.
            </p>
          </div>
        </div>
        {user?.applicationNumber && (
          <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-mono text-xs font-semibold text-indigo-700">
            ID #{user.applicationNumber}
          </span>
        )}
      </div>

      <form
        onSubmit={(event) => void handleSave(event)}
        className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs"
        noValidate
      >
        {formError && <Notice>{formError}</Notice>}

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            className="sm:col-span-2"
            label="Email address"
            type="email"
            value={user?.email ?? ""}
            readOnly
            hint="Your email address identifies your account and cannot be changed."
          />

          <div className="sm:col-span-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Assessment Progress</span>
              <span className="text-emerald-700">
                {completedVideos} / {assignments.length} Completed ({completionPercentage}%)
              </span>
            </div>
            <div className="mt-2 flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${completionPercentage}%` }}
                />
              </div>
              <span className="text-xs font-bold text-slate-800">{completionPercentage}%</span>
            </div>
          </div>

          <TextField
            label="Full name"
            required
            maxLength={100}
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={fieldErrors["name"]}
          />
          <TextField
            label="Phone number"
            required
            type="tel"
            maxLength={24}
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            error={fieldErrors["phone"]}
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          <Save className="h-4 w-4" />
          {saving ? "Saving…" : "Save profile"}
        </button>
      </form>

      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6">
        <div>
          <h2 className="text-base font-bold text-slate-900">Change password</h2>
          <p className="mt-1 text-xs text-slate-600">This signs you out on every other device.</p>
        </div>
        <div className="max-w-sm">
          <PasswordForm
            endpoint="/api/student/auth/password"
            askCurrent
            onSuccess={() => toast.success("Your password has been changed.")}
          />
        </div>
      </section>
    </div>
  );
}
