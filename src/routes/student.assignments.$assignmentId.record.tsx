import { createFileRoute } from "@tanstack/react-router";
import { StudentRecorderWorkspace } from "../components/student-recorder-workspace";

export const Route = createFileRoute("/student/assignments/$assignmentId/record")({
  head: () => ({
    meta: [{ title: "Record Assignment — TRUSTGRID Student Portal" }],
  }),
  component: AssignmentRecordPage,
});

function AssignmentRecordPage() {
  const { assignmentId } = Route.useParams();
  return <StudentRecorderWorkspace assignmentId={assignmentId} />;
}
