import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, Mail, Save, UserCircle2 } from "lucide-react";
import { toast } from "sonner";
import { useStudentStore } from "../lib/student-store";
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

  const completedVideos = assignments.filter((assignment) => {
    const match = submissions.find((s) => s.assignmentId === assignment.id);
    return match?.cmsSyncStatus === "synced" && Boolean(match.cmsMediaId);
  }).length;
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
      setFormError("Please fix the validation errors before saving.");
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
      setFormError(res.error || "Could not update profile.");
      if (res.fieldErrors) setFieldErrors(res.fieldErrors);
      return;
    }

    setName(nCheck.normalized);
    setPhone(pCheck.normalized);
    toast.success("Student profile updated successfully.");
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
              Verified candidate identity and five-video assessment completion status.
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
        onSubmit={handleSave}
        className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs"
        noValidate
      >
        {formError && (
          <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Student ID</label>
            <input
              type="text"
              disabled
              value={user?.id || ""}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-sm text-slate-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Email Address</label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="email"
                disabled
                value={user?.email || ""}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3.5 text-sm text-slate-500"
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Assessment Progress</span>
              <span className="text-emerald-700">
                {completedVideos} / {assignments.length} Completed ({completionPercentage}%)
              </span>
            </div>
            <div className="mt-2 flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${completionPercentage}%` }}
                />
              </div>
              <span className="text-xs font-bold text-slate-800">{completionPercentage}%</span>
            </div>
          </div>

          <div>
            <label htmlFor="profile-name" className="block text-xs font-semibold text-slate-700">
              Student Name *
            </label>
            <input
              id="profile-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
            />
            {fieldErrors["name"] && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors["name"]}</p>
            )}
          </div>

          <div>
            <label htmlFor="profile-phone" className="block text-xs font-semibold text-slate-700">
              Phone Number *
            </label>
            <input
              id="profile-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
            />
            {fieldErrors["phone"] && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors["phone"]}</p>
            )}
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          <Save className="h-4 w-4" />
          {saving ? "Saving..." : "Save Profile"}
        </button>
      </form>
    </div>
  );
}
