import { createFileRoute } from "@tanstack/react-router";
import { StudentPortfolioView } from "../components/student-portfolio-view";

export const Route = createFileRoute("/admin/students/$studentId")({
  head: () => ({
    meta: [{ title: "Candidate 5-Video Page — DeepMind Admin — TRUSTGRID.AI" }],
  }),
  component: AdminStudentPortfolioPage,
});

function AdminStudentPortfolioPage() {
  const { studentId } = Route.useParams();
  return (
    <StudentPortfolioView
      studentId={studentId}
      backTo="/admin/dashboard"
      backLabel="Back to Admin Dashboard"
    />
  );
}
