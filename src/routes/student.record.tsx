import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Video } from "lucide-react";
import { StudentRecorderWorkspace } from "../components/student-recorder-workspace";

type RecordSearch = {
  resubmit?: string;
  assignmentId?: string;
};

export const Route = createFileRoute("/student/record")({
  validateSearch: (search: Record<string, unknown>): RecordSearch => {
    const out: RecordSearch = {};
    if (typeof search["resubmit"] === "string") out.resubmit = search["resubmit"];
    if (typeof search["assignmentId"] === "string") out.assignmentId = search["assignmentId"];
    return out;
  },
  head: () => ({
    meta: [{ title: "Record Video — TRUSTGRID Student Portal" }],
  }),
  component: StudentRecordPage,
});

function StudentRecordPage() {
  const { resubmit, assignmentId } = Route.useSearch();
  if (!assignmentId && !resubmit) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xs space-y-4">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-indigo-600">
          <Video className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">Select an Assessment Topic First</h1>
        <p className="text-sm text-slate-600">
          Each recording must be linked to one of the five mandatory 2–3 minute video assessment
          topics on your assessment dashboard.
        </p>
        <Link
          to="/student/dashboard"
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <ArrowLeft className="h-4 w-4" />
          Go to Assessment Dashboard
        </Link>
      </div>
    );
  }
  return <StudentRecorderWorkspace assignmentId={assignmentId} resubmitSubmissionId={resubmit} />;
}
