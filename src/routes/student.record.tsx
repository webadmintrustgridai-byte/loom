import { createFileRoute } from "@tanstack/react-router";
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
  return <StudentRecorderWorkspace assignmentId={assignmentId} resubmitSubmissionId={resubmit} />;
}
