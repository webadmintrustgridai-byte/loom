import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Hash,
  Loader2,
  Mail,
  Phone,
  Send,
  Sparkles,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "../lib/csrf-fetch";
import { useStudentStore } from "../lib/student-store";
import {
  MAX_VIDEO_DURATION_SEC,
  MAX_VIDEO_FILE_SIZE_BYTES,
  MIN_VIDEO_DURATION_SEC,
  MIN_VIDEO_FILE_SIZE_BYTES,
  validateEmail,
  validateStudentSubmissionFields,
} from "../lib/validation";

export type SubmittableVideoAsset = {
  file: Blob;
  fileName: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
};

type Props = {
  asset: SubmittableVideoAsset | null;
  defaultAssignmentId?: string | undefined;
  resubmitSubmissionId?: string | undefined;
  defaultTitle?: string | undefined;
  onSuccess?: ((submissionId: string) => void) | undefined;
};

type SubmitStage = "idle" | "validating" | "uploading" | "cms_sync" | "completed";

export function StudentSubmissionForm({
  asset,
  defaultAssignmentId = "",
  resubmitSubmissionId,
  defaultTitle = "",
  onSuccess,
}: Props) {
  const { user, assignments, submissions, refreshSubmissions } = useStudentStore();
  const navigate = useNavigate();

  const existingSubmission = resubmitSubmissionId
    ? submissions.find((s) => s.submissionId === resubmitSubmissionId)
    : undefined;

  const [assignmentId, setAssignmentId] = useState(
    defaultAssignmentId || existingSubmission?.assignmentId || "",
  );
  const [title, setTitle] = useState(defaultTitle || existingSubmission?.title || "");
  const [description, setDescription] = useState(existingSubmission?.description || "");
  const [studentName, setStudentName] = useState(user?.name || "");
  const [studentEmail, setStudentEmail] = useState(user?.email || "");
  const [studentPhone, setStudentPhone] = useState(user?.phone || "");
  const [year, setYear] = useState(user?.year || "1st Year");
  const [semester, setSemester] = useState(user?.semester || "Semester 1");
  const [applicationNumber, setApplicationNumber] = useState(user?.applicationNumber || "");
  const [language, setLanguage] = useState("English");
  const [autoTranscribe, setAutoTranscribe] = useState(true);

  const [typoSuggestion, setTypoSuggestion] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [stage, setStage] = useState<SubmitStage>("idle");
  const [completedResult, setCompletedResult] = useState<{
    submissionId: string;
    cmsUrl?: string | undefined;
    cmsSynced: boolean;
  } | null>(null);

  useEffect(() => {
    if (user) {
      if (!studentName) setStudentName(user.name || "");
      if (!studentEmail) setStudentEmail(user.email || "");
      if (!studentPhone) setStudentPhone(user.phone || "");
      if (!year && user.year) setYear(user.year);
      if (!semester && user.semester) setSemester(user.semester);
      if (!applicationNumber) setApplicationNumber(user.applicationNumber || "");
    }
  }, [user, studentName, studentEmail, studentPhone, year, semester, applicationNumber]);

  useEffect(() => {
    if (defaultAssignmentId && !title) {
      const found = assignments.find((a) => a.id === defaultAssignmentId);
      if (found) {
        setTitle(`${found.number}. ${found.title}`);
      }
    }
  }, [defaultAssignmentId, assignments, title]);

  const handleEmailChange = (value: string) => {
    setStudentEmail(value);
    const check = validateEmail(value);
    setTypoSuggestion(check.suggestion ?? null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setStage("validating");

    const nextErrors: Record<string, string> = {};

    if (!asset) {
      nextErrors["video"] = "Please record or upload a valid video before submitting.";
    } else {
      if (asset.sizeBytes < MIN_VIDEO_FILE_SIZE_BYTES) {
        nextErrors["video"] =
          `Video file size (${asset.sizeBytes} bytes) is below minimum (${MIN_VIDEO_FILE_SIZE_BYTES} bytes).`;
      } else if (asset.sizeBytes > MAX_VIDEO_FILE_SIZE_BYTES) {
        nextErrors["video"] = "Video file exceeds maximum allowed 500 MB limit.";
      }
      if (!Number.isFinite(asset.durationSec) || asset.durationSec < MIN_VIDEO_DURATION_SEC) {
        nextErrors["video"] = `Video duration must be at least ${MIN_VIDEO_DURATION_SEC} second.`;
      } else if (asset.durationSec > MAX_VIDEO_DURATION_SEC) {
        nextErrors["video"] =
          `Video duration exceeds maximum allowed ${Math.round(MAX_VIDEO_DURATION_SEC / 60)} minutes.`;
      }
    }

    if (!title.trim() || title.trim().length < 3) {
      nextErrors["title"] = "Submission title must be at least 3 characters.";
    }

    const fieldValidation = validateStudentSubmissionFields({
      name: studentName,
      email: studentEmail,
      phone: studentPhone,
      year,
      semester,
      ...(applicationNumber.trim() ? { applicationNumber } : {}),
    });
    if (!fieldValidation.valid) {
      Object.assign(nextErrors, fieldValidation.errors);
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setStage("idle");
      setFormError("Please fix the validation issues highlighted below before submitting.");
      return;
    }

    setFieldErrors({});
    setStage("uploading");

    try {
      const formData = new FormData();
      const fileObj =
        asset!.file instanceof File
          ? asset!.file
          : new File([asset!.file], asset!.fileName, {
              type: asset!.mimeType || "video/webm",
            });

      formData.append("file", fileObj);
      formData.append("title", title.trim());
      formData.append("description", description.trim());
      formData.append("studentName", studentName.trim());
      formData.append("studentEmail", studentEmail.trim());
      formData.append("studentPhone", studentPhone.trim());
      formData.append("year", year.trim());
      formData.append("semester", semester.trim());
      if (applicationNumber.trim()) {
        formData.append("applicationNumber", applicationNumber.trim().toUpperCase());
      }
      formData.append("durationSec", String(Math.round(asset!.durationSec)));
      formData.append("language", language);
      formData.append("autoTranscribe", String(autoTranscribe));

      const selectedAssignment = assignments.find((a) => a.id === assignmentId);
      if (selectedAssignment) {
        formData.append("assignmentId", selectedAssignment.id);
        formData.append("assignmentTitle", selectedAssignment.title);
      }

      const endpoint = resubmitSubmissionId
        ? `/api/student/submissions/${encodeURIComponent(resubmitSubmissionId)}/reupload`
        : "/api/student/submissions";

      setStage("cms_sync");
      const res = await apiFetch(endpoint, {
        method: "POST",
        body: formData,
      });

      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        fieldErrors?: Record<string, string>;
        submission?: { submissionId: string; cmsUrl?: string; cmsSyncStatus?: string };
        cmsSynced?: boolean;
        cmsUrl?: string;
      };

      if (!res.ok || !data.success || !data.submission) {
        setStage("idle");
        setFormError(data.error || "Video submission failed.");
        if (data.fieldErrors) setFieldErrors(data.fieldErrors);
        return;
      }

      setStage("completed");
      const finalCmsUrl = data.cmsUrl || data.submission.cmsUrl;
      setCompletedResult({
        submissionId: data.submission.submissionId,
        ...(finalCmsUrl ? { cmsUrl: finalCmsUrl } : {}),
        cmsSynced: Boolean(data.cmsSynced || data.submission.cmsSyncStatus === "synced"),
      });

      toast.success(
        resubmitSubmissionId ? "Re-upload submitted for review!" : "Video submitted successfully!",
        {
          description: data.cmsUrl
            ? `CMS entry created: ${data.cmsUrl}`
            : "Your video has been queued for review.",
        },
      );

      await refreshSubmissions();
      if (onSuccess) {
        onSuccess(data.submission.submissionId);
      }
    } catch {
      setStage("idle");
      setFormError("A network error occurred while submitting your video.");
    }
  };

  if (completedResult) {
    return (
      <div className="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-6 space-y-4">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="h-7 w-7 text-emerald-600 shrink-0" />
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {resubmitSubmissionId ? "Re-upload Received" : "Submission Complete"}
            </h3>
            <p className="mt-1 text-sm text-slate-700">
              Submission ID: <code className="font-semibold">{completedResult.submissionId}</code>
            </p>
            {completedResult.cmsUrl ? (
              <p className="mt-1.5 flex items-center gap-1.5 text-sm text-emerald-800">
                CMS Link Generated:{" "}
                <a
                  href={completedResult.cmsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  {completedResult.cmsUrl}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </p>
            ) : (
              <p className="mt-1 text-xs text-slate-600">
                Reviewers have been notified and your submission is now in the review queue.
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() =>
              navigate({
                to: "/student/submissions/$submissionId",
                params: { submissionId: completedResult.submissionId },
              })
            }
            className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors"
          >
            View Submission Status
          </button>
          <button
            type="button"
            onClick={() => navigate({ to: "/student/dashboard" })}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-5"
      noValidate
    >
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          {resubmitSubmissionId
            ? "Submit Replacement Video"
            : "Student Submission & Verification Form"}
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          All fields are validated before upload, CMS publishing, and reviewer notification.
        </p>
      </div>

      {formError && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      {fieldErrors["video"] && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{fieldErrors["video"]}</span>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-700">
            Assessment Assignment (Optional)
          </label>
          <select
            value={assignmentId}
            onChange={(e) => {
              const id = e.target.value;
              setAssignmentId(id);
              const found = assignments.find((a) => a.id === id);
              if (found && !title.trim()) {
                setTitle(`${found.number}. ${found.title}`);
              }
            }}
            disabled={Boolean(resubmitSubmissionId)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 disabled:bg-slate-50"
          >
            <option value="">General Video Submission</option>
            {assignments.map((a) => (
              <option key={a.id} value={a.id}>
                Assignment {a.number}: {a.title} ({a.shortTitle})
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-700">Submission Title *</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Assignment 1: AI Agents & Architecture Explanation"
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
          />
          {fieldErrors["title"] && (
            <p className="mt-1 text-xs text-rose-600">{fieldErrors["title"]}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">Student Name *</label>
          <div className="relative mt-1.5">
            <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              required
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-500"
            />
          </div>
          {fieldErrors["name"] && (
            <p className="mt-1 text-xs text-rose-600">{fieldErrors["name"]}</p>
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
          {fieldErrors["year"] && (
            <p className="mt-1 text-xs text-rose-600">{fieldErrors["year"]}</p>
          )}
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
          {fieldErrors["semester"] && (
            <p className="mt-1 text-xs text-rose-600">{fieldErrors["semester"]}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Reference / Roll Number (Optional)
          </label>
          <div className="relative mt-1.5">
            <Hash className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={applicationNumber}
              onChange={(e) => setApplicationNumber(e.target.value.toUpperCase())}
              placeholder="Auto-assigned if blank"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm uppercase outline-none focus:border-indigo-500"
            />
          </div>
          {fieldErrors["applicationNumber"] && (
            <p className="mt-1 text-xs text-rose-600">{fieldErrors["applicationNumber"]}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">Student Email *</label>
          <div className="relative mt-1.5">
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="email"
              required
              value={studentEmail}
              onChange={(e) => handleEmailChange(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-500"
            />
          </div>
          {typoSuggestion && (
            <div className="mt-1.5 flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs text-amber-800">
              <span className="flex items-center gap-1">
                <Sparkles className="h-3 w-3" /> Did you mean <strong>{typoSuggestion}</strong>?
              </span>
              <button
                type="button"
                onClick={() => {
                  setStudentEmail(typoSuggestion);
                  setTypoSuggestion(null);
                }}
                className="font-bold text-indigo-700 hover:underline"
              >
                Fix
              </button>
            </div>
          )}
          {fieldErrors["email"] && (
            <p className="mt-1 text-xs text-rose-600">{fieldErrors["email"]}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">Phone Number *</label>
          <div className="relative mt-1.5">
            <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="tel"
              required
              value={studentPhone}
              onChange={(e) => setStudentPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-500"
            />
          </div>
          {fieldErrors["phone"] && (
            <p className="mt-1 text-xs text-rose-600">{fieldErrors["phone"]}</p>
          )}
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-700">
            Submission Notes / Summary (Optional)
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Briefly summarize key points covered in your video..."
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-indigo-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">Spoken Language</label>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
          >
            <option value="English">English</option>
            <option value="Hindi">Hindi</option>
            <option value="Spanish">Spanish</option>
            <option value="French">French</option>
          </select>
        </div>

        <div className="flex items-end pb-2">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoTranscribe}
              onChange={(e) => setAutoTranscribe(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Generate speech transcript and pacing analysis
          </label>
        </div>
      </div>

      <button
        type="submit"
        disabled={stage !== "idle" || !asset}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-55 transition-colors"
      >
        {stage !== "idle" ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            {stage === "cms_sync"
              ? "Syncing with CMS & Queuing Review..."
              : "Validating & Uploading..."}
          </>
        ) : (
          <>
            <Send className="h-4 w-4" />
            {resubmitSubmissionId ? "Submit Replacement Video" : "Submit Video for Review"}
          </>
        )}
      </button>
    </form>
  );
}
