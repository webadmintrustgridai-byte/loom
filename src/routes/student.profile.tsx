import { useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, Save } from "lucide-react";
import { toast } from "sonner";
import { useStudentStore } from "../lib/student-store";
import { validateApplicationNumber, validateFullName, validatePhone } from "../lib/validation";

export const Route = createFileRoute("/student/profile")({
  head: () => ({
    meta: [{ title: "Student Profile — TRUSTGRID" }],
  }),
  component: StudentProfilePage,
});

function StudentProfilePage() {
  const { user, updateProfile } = useStudentStore();

  const [name, setName] = useState(user?.name || "");
  const [phone, setPhone] = useState(user?.phone || "");
  const [year, setYear] = useState(user?.year || "1st Year");
  const [semester, setSemester] = useState(user?.semester || "Semester 1");
  const [applicationNumber, setApplicationNumber] = useState(user?.applicationNumber || "");
  const [organization, setOrganization] = useState(user?.organization || "");
  const [designation, setDesignation] = useState(user?.designation || "");
  const [bio, setBio] = useState(user?.bio || "");

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const errors: Record<string, string> = {};
    const nCheck = validateFullName(name);
    if (!nCheck.valid && nCheck.error) errors["name"] = nCheck.error;
    const pCheck = validatePhone(phone);
    if (!pCheck.valid && pCheck.error) errors["phone"] = pCheck.error;
    if (applicationNumber.trim()) {
      const aCheck = validateApplicationNumber(applicationNumber);
      if (!aCheck.valid && aCheck.error) errors["applicationNumber"] = aCheck.error;
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError("Please fix the validation errors before saving.");
      return;
    }

    setFieldErrors({});
    setSaving(true);
    const res = await updateProfile({
      name: name.trim(),
      phone: phone.trim(),
      year: year.trim(),
      semester: semester.trim(),
      ...(applicationNumber.trim()
        ? { applicationNumber: applicationNumber.trim().toUpperCase() }
        : {}),
      organization: organization.trim(),
      designation: designation.trim(),
      bio: bio.trim(),
    });
    setSaving(false);

    if (!res.ok) {
      setFormError(res.error || "Could not update profile.");
      if (res.fieldErrors) setFieldErrors(res.fieldErrors);
      return;
    }

    toast.success("Student profile updated successfully.");
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Student Profile</h1>
        <p className="mt-1 text-sm text-slate-600">
          Your verified details are attached automatically to new video submissions and CMS entries.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-5"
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
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-mono text-slate-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Verified Email</label>
            <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-600">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span className="truncate">{user?.email}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Full Name *</label>
            <input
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
            <label className="block text-xs font-semibold text-slate-700">Phone Number *</label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
            />
            {fieldErrors["phone"] && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors["phone"]}</p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Year *</label>
            <select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
            >
              {["1st Year", "2nd Year", "3rd Year", "4th Year", "Postgraduate"].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Semester *</label>
            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
            >
              {[
                "Semester 1",
                "Semester 2",
                "Semester 3",
                "Semester 4",
                "Semester 5",
                "Semester 6",
                "Semester 7",
                "Semester 8",
              ].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Reference / Roll Number
            </label>
            <input
              type="text"
              value={applicationNumber}
              onChange={(e) => setApplicationNumber(e.target.value.toUpperCase())}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm uppercase outline-none focus:border-indigo-500"
            />
            {fieldErrors["applicationNumber"] && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors["applicationNumber"]}</p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              University / Institution
            </label>
            <input
              type="text"
              value={organization}
              onChange={(e) => setOrganization(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">Program / Track</label>
            <input
              type="text"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="e.g. B.Tech Computer Science / AI Engineering Track"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">Candidate Bio</label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-indigo-500"
            />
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
